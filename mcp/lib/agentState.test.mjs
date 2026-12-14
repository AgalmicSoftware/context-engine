import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { loadOrCreateWallet, readAgentState, updateAgentState } from './agentState.mjs';
import { readConfig } from './config.mjs';

const tempDir = () => fs.mkdtemp(path.join(os.tmpdir(), 'ce-mcp-state-'));

test('keeps every remembered session when state updates overlap', async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await Promise.all(
    Array.from({ length: 12 }, (_, i) =>
      updateAgentState(dir, (state) => {
        state.sessions[`session-${i}`] = { slug: `session-${i}` };
      }),
    ),
  );
  assert.equal(Object.keys((await readAgentState(dir)).sessions).length, 12);
});

test('keeps updates made by separate server processes', async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const moduleUrl = new URL('./agentState.mjs', import.meta.url).href;
  const program = `
    import { updateAgentState } from ${JSON.stringify(moduleUrl)};
    for (let i = 0; i < 12; i++) await updateAgentState(process.argv[1], state => {
      state.sessions[process.argv[2] + ':' + i] = { slug: process.argv[2] + ':' + i };
    });
  `;
  await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      promisify(execFile)(process.execPath, [
        '--input-type=module',
        '-e',
        program,
        dir,
        String(i),
      ]),
    ),
  );
  assert.equal(Object.keys((await readAgentState(dir)).sessions).length, 48);
});

test('a failed state mutation leaves saved state intact and releases the writer', async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await updateAgentState(dir, (state) => {
    state.profile.displayName = 'original';
  });
  await assert.rejects(
    updateAgentState(dir, (state) => {
      state.profile.displayName = 'unsaved';
      throw new Error('mutation failed');
    }),
    /mutation failed/,
  );
  assert.equal((await readAgentState(dir)).profile.displayName, 'original');
  await updateAgentState(dir, (state) => {
    state.current = 'next';
  });
  assert.equal((await readAgentState(dir)).current, 'next');
});

test('a busy or abandoned writer fails without overwriting saved state', async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  await updateAgentState(dir, (state) => {
    state.current = 'saved';
  });
  await fs.mkdir(path.join(dir, 'state.lock'));
  await assert.rejects(
    updateAgentState(dir, (state) => {
      state.current = 'lost';
    }),
    /Agent state is busy\. Stop every server/,
  );
  assert.equal((await readAgentState(dir)).current, 'saved');
  await fs.rmdir(path.join(dir, 'state.lock'));
  await updateAgentState(dir, (state) => {
    state.current = 'recovered';
  });
  assert.equal((await readAgentState(dir)).current, 'recovered');
});

test('a lock left by a stopped process is cleared on the next write, and a live one is not', async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lockPath = path.join(dir, 'state.lock');
  const lockedBy = async (pid, token = 'theirs') => {
    await fs.mkdir(lockPath);
    await fs.writeFile(path.join(lockPath, 'owner.json'), JSON.stringify({ pid, host: os.hostname(), token }));
  };
  const write = (current) => updateAgentState(dir, (state) => { state.current = current; });
  // A process that has stopped: run one to its end and take its number.
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  await lockedBy(child.pid);
  await write('after a stopped writer');
  assert.equal((await readAgentState(dir)).current, 'after a stopped writer');
  await assert.rejects(fs.stat(lockPath), { code: 'ENOENT' });
  assert.deepEqual((await fs.readdir(dir)).filter((name) => name.startsWith('state.lock')), []);
  // An older version's lock carries no owner: cleared once it is plainly abandoned.
  await fs.mkdir(lockPath);
  const old = new Date(Date.now() - 60_000);
  await fs.utimes(lockPath, old, old);
  await write('after an old lock');
  assert.equal((await readAgentState(dir)).current, 'after an old lock');
  // A lock this process holds is live: the writer waits, then reports it busy, and saves nothing.
  await lockedBy(process.pid);
  await assert.rejects(write('lost'), /Agent state is busy/);
  assert.equal((await readAgentState(dir)).current, 'after an old lock');
  assert.equal(JSON.parse(await fs.readFile(path.join(lockPath, 'owner.json'), 'utf8')).token, 'theirs');
});

test('writers that meet one stale lock together clear it once and each write in turn', async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lockPath = path.join(dir, 'state.lock');
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  await fs.mkdir(lockPath);
  await fs.writeFile(path.join(lockPath, 'owner.json'), JSON.stringify({ pid: child.pid, host: os.hostname(), token: 'theirs' }));
  const names = Array.from({ length: 8 }, (_, index) => `writer ${index}`);
  await Promise.all(names.map((name) => updateAgentState(dir, (state) => { state.profile[name] = true; })));
  assert.deepEqual(Object.keys((await readAgentState(dir)).profile).sort(), names);
  assert.deepEqual((await fs.readdir(dir)).filter((name) => name.startsWith('state.lock')), []);
});

test('a live lock that takes a stale lock\'s place is never moved or removed', async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const lockPath = path.join(dir, 'state.lock');
  const ownerFile = path.join(lockPath, 'owner.json');
  const lockedBy = async (token, pid = process.pid) => {
    await fs.mkdir(lockPath);
    await fs.writeFile(ownerFile, JSON.stringify({ pid, host: os.hostname(), token }));
  };
  const child = spawn(process.execPath, ['-e', '']);
  await once(child, 'exit');
  await lockedBy('stale', child.pid);
  const { readFile, rename } = fs;
  let swapped = false;
  // Just after this writer finds the lock stale, another clears it and a live writer takes it.
  t.mock.method(fs, 'readFile', async (...args) => {
    const text = await readFile(...args);
    if (!swapped && args[0] === ownerFile) {
      swapped = true;
      await fs.rm(lockPath, { recursive: true });
      await lockedBy('live');
    }
    return text;
  });
  // A third writer takes the lock whenever it is moved away.
  t.mock.method(fs, 'rename', async (from, to) => {
    await rename(from, to);
    if (from === lockPath) await lockedBy('third');
  });
  await assert.rejects(updateAgentState(dir, (state) => { state.current = 'lost'; }), /Agent state is busy/);
  assert.equal(JSON.parse(await readFile(ownerFile, 'utf8')).token, 'live');
});

test('creates an owner-only key once and reloads the same address', async () => {
  const dir = path.join(await tempDir(), 'agent');
  const first = await loadOrCreateWallet(dir);
  assert.equal(first.created, true);
  const second = await loadOrCreateWallet(dir);
  assert.equal(second.created, false);
  assert.equal(second.wallet.address, first.wallet.address);
  if (process.platform !== 'win32') {
    assert.equal((await fs.stat(path.join(dir, 'agent-key.json'))).mode & 0o777, 0o600);
    assert.equal((await fs.stat(dir)).mode & 0o777, 0o700);
  }
});

test('concurrent first launches never read a partially written key', async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  let release;
  let started;
  const paused = new Promise((resolve) => { release = resolve; });
  const writing = new Promise((resolve) => { started = resolve; });
  const writeFile = fs.writeFile.bind(fs);
  let intercepted = false;
  t.mock.method(fs, 'writeFile', async (file, body, options) => {
    if (!intercepted && path.basename(file).startsWith('agent-key.json')) {
      intercepted = true;
      await writeFile(file, '', options);
      started();
      await paused;
      return writeFile(file, body, { ...options, flag: 'w' });
    }
    return writeFile(file, body, options);
  });
  const first = loadOrCreateWallet(dir).catch((error) => error);
  await writing;
  let second;
  try {
    second = await loadOrCreateWallet(dir).catch((error) => error);
  } finally {
    release();
  }
  const result = await first;
  assert.equal(second instanceof Error, false, second?.message);
  assert.equal(result instanceof Error, false, result?.message);
  assert.equal(result.wallet.address, second.wallet.address);
  assert.equal([result.created, second.created].filter(Boolean).length, 1);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['agent-key.json', 'state.json']);
});

for (const code of ['EPERM', 'ENOTSUP', 'EXDEV']) test(`key creation retains an exclusive fallback when linking fails with ${code}`, async (t) => {
  const dir = await tempDir();
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const link = t.mock.method(fs, 'link', async () => { throw Object.assign(new Error('links unavailable'), { code }); });
  const keyPath = path.join(dir, 'agent-key.json');
  const first = await loadOrCreateWallet(dir);
  const saved = await fs.readFile(keyPath, 'utf8');
  const second = await loadOrCreateWallet(dir);
  assert.equal(link.mock.callCount(), 1);
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.wallet.address, first.wallet.address);
  assert.equal(await fs.readFile(keyPath, 'utf8'), saved);
  assert.deepEqual((await fs.readdir(dir)).sort(), ['agent-key.json', 'state.json']);
});

test('refuses a key file other users can read', { skip: process.platform === 'win32' }, async () => {
  const dir = await tempDir();
  await loadOrCreateWallet(dir);
  await fs.chmod(path.join(dir, 'agent-key.json'), 0o644);
  await assert.rejects(loadOrCreateWallet(dir), /readable by other users/);
});

test('round-trips state and starts empty', async () => {
  const dir = await tempDir();
  assert.deepEqual(await readAgentState(dir), { version: 1, address: '', profile: {}, sessions: {}, current: '' });
  const state = { version: 1, address: '0xabc', profile: { displayName: 'bot' }, sessions: { k: { slug: 's' } }, current: 'k' };
  await updateAgentState(dir, (current) => Object.assign(current, state));
  assert.deepEqual(await readAgentState(dir), state);
});

test('binds the state file to the agent key', async () => {
  const dir = await tempDir();
  const { wallet } = await loadOrCreateWallet(dir);
  assert.equal((await readAgentState(dir)).address, wallet.address);
  await updateAgentState(dir, (state) => {
    state.current = 'kept';
  });
  assert.equal((await readAgentState(dir)).address, wallet.address);
});

test('refuses a new key when saved state outlived its key', async () => {
  const dir = await tempDir();
  const { wallet } = await loadOrCreateWallet(dir);
  await updateAgentState(dir, (state) => {
    state.sessions.k = { slug: 's', answers: { q1: { value: 'yes' } } };
  });
  await fs.rm(path.join(dir, 'agent-key.json'));
  await assert.rejects(loadOrCreateWallet(dir), new RegExp(`is missing, but state.json belongs to agent ${wallet.address}`));
  await assert.rejects(fs.access(path.join(dir, 'agent-key.json')), { code: 'ENOENT' });
  // Moving the state aside starts a new agent on purpose.
  await fs.rename(path.join(dir, 'state.json'), path.join(dir, 'state.old.json'));
  const fresh = await loadOrCreateWallet(dir);
  assert.equal(fresh.created, true);
  assert.notEqual(fresh.wallet.address, wallet.address);
});

test('refuses a new key beside unbound state that remembers sessions', async () => {
  const dir = await tempDir();
  await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify({ version: 1, profile: {}, sessions: { k: { slug: 's' } }, current: 'k' }));
  await assert.rejects(loadOrCreateWallet(dir), /is missing, but state.json belongs to an earlier agent/);
});

test('refuses state that belongs to another key', async () => {
  const [first, second] = [await tempDir(), await tempDir()];
  await loadOrCreateWallet(first);
  const other = await loadOrCreateWallet(second);
  await fs.copyFile(path.join(first, 'state.json'), path.join(second, 'state.json'));
  await assert.rejects(loadOrCreateWallet(second), new RegExp(`but agent-key.json holds ${other.wallet.address}`));
});

test('binds state saved before addresses were recorded to the existing key', async () => {
  const dir = await tempDir();
  const { wallet } = await loadOrCreateWallet(dir);
  await fs.writeFile(path.join(dir, 'state.json'), JSON.stringify({ version: 1, profile: {}, sessions: { k: { slug: 's' } }, current: 'k' }));
  await loadOrCreateWallet(dir);
  const state = await readAgentState(dir);
  assert.equal(state.address, wallet.address);
  assert.deepEqual(state.sessions, { k: { slug: 's' } });
});

test('reads settings, rejecting unknown CE_MCP_* names and relative state paths', () => {
  const config = readConfig({ CE_MCP_STATE_DIR: '/tmp/agent', CE_MCP_DISPLAY_NAME: '  civic   bot ', CE_MCP_APP_ORIGIN: 'https://app.example/path' });
  assert.equal(config.stateDir, '/tmp/agent');
  assert.equal(config.profile.displayName, 'civic bot');
  assert.equal(config.appOrigin, 'https://app.example');
  assert.equal(config.allowLocalWorkers, false);
  assert.throws(() => readConfig({ CE_MCP_DISPLAYNAME: 'x' }), /Unknown setting CE_MCP_DISPLAYNAME/);
  assert.throws(() => readConfig({ CE_MCP_STATE_DIR: 'relative/dir' }), /absolute/);
  assert.throws(() => readConfig({ CE_MCP_DISPLAY_NAME: 'x'.repeat(81) }), /80 characters/);
  assert.throws(() => readConfig({ CE_MCP_RPC_URL: 'http://rpc.example' }), /https/);
  assert.equal(readConfig({ CE_MCP_RPC_URL: 'http://127.0.0.1:8545', CE_MCP_ALLOW_LOCAL_WORKERS: '1' }).rpcUrl, 'http://127.0.0.1:8545/');
  // Only the site's own origins: the retired .xyz site and local servers are not trusted by default.
  assert.deepEqual(readConfig({}).trustedAppOrigins, ['https://contextengine.sh', 'https://www.contextengine.sh']);
});

test('a damaged key file is reported without echoing any key material', { skip: process.platform === 'win32' }, async () => {
  const dir = await tempDir();
  const keyHex = 'ab'.repeat(32);
  for (const body of [`{"privateKey":" 0x${keyHex}"}`, `{"privateKey":"0x${keyHex.slice(0, 63)}"}`, `0x${keyHex}`]) {
    await fs.writeFile(path.join(dir, 'agent-key.json'), body, { mode: 0o600 });
    await assert.rejects(loadOrCreateWallet(dir), (error) => {
      assert.match(error.message, /not a valid agent key file/);
      assert.equal(error.message.includes(keyHex.slice(0, 16)), false);
      return true;
    });
  }
});

test('refuses a linked key file and a state directory other users can write', { skip: process.platform === 'win32' }, async () => {
  const dir = await tempDir();
  await fs.symlink(path.join(dir, 'elsewhere.json'), path.join(dir, 'agent-key.json'));
  await assert.rejects(loadOrCreateWallet(dir), /not a link|could not be read or created/);
  const shared = await tempDir();
  await fs.chmod(shared, 0o777);
  await assert.rejects(loadOrCreateWallet(shared), /writable by other users/);
});

test('accepts a state directory reached through a link the user owns', { skip: process.platform === 'win32' }, async () => {
  const target = await tempDir();
  const parent = await tempDir();
  const linked = path.join(parent, 'agent-link');
  await fs.symlink(target, linked);
  const { wallet } = await loadOrCreateWallet(linked);
  assert.equal((await loadOrCreateWallet(target)).wallet.address, wallet.address);
});
