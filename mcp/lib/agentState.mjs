import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ethers } from 'ethers';

// The agent's own signing key lives in its state directory, readable only by
// its owner. Nothing here ever returns, logs, or echoes the private key, even
// in errors about a damaged key file.
const KEY_FILE = 'agent-key.json';
const STATE_FILE = 'state.json';
const OWNER_ONLY_FILE = 0o600;
const OWNER_ONLY_DIR = 0o700;
const POSIX = process.platform !== 'win32';

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);

const ensureStateDir = async (stateDir) => {
  await fs.mkdir(stateDir, { recursive: true, mode: OWNER_ONLY_DIR });
  if (!POSIX) return;
  const uid = typeof process.getuid === 'function' ? process.getuid() : null;
  // A linked state directory is fine, but only through a link the user owns.
  const link = await fs.lstat(stateDir);
  if (link.isSymbolicLink() && uid !== null && link.uid !== uid) {
    throw new Error(`${stateDir} is a link owned by another user. Choose a state directory you own.`);
  }
  const info = await fs.stat(stateDir);
  if (!info.isDirectory()) throw new Error(`${stateDir} is not a directory.`);
  if (uid !== null && info.uid !== uid) {
    throw new Error(`${stateDir} belongs to another user. Choose a state directory you own.`);
  }
  if (info.mode & 0o022) throw new Error(`${stateDir} is writable by other users. Run: chmod 700 "${stateDir}"`);
};

const writeOwnerOnlyJson = async (filePath, value, { exclusive = false } = {}) => {
  const body = `${JSON.stringify(value, null, 2)}\n`;
  // A fresh, exclusively created temp file cannot follow a planted symlink.
  const temporary = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.writeFile(temporary, body, { mode: OWNER_ONLY_FILE, flag: 'wx' });
  try {
    if (exclusive) {
      // Publish a complete file without replacing another launch's key.
      try {
        await fs.link(temporary, filePath);
      } catch (error) {
        if (!['EPERM', 'ENOTSUP', 'EXDEV'].includes(error?.code)) throw error;
        await fs.writeFile(filePath, body, { mode: OWNER_ONLY_FILE, flag: 'wx' });
      }
    } else {
      await fs.rename(temporary, filePath);
    }
  } finally {
    await fs.rm(temporary, { force: true });
  }
};

const readKeyFile = async (keyPath) => {
  const info = await fs.lstat(keyPath);
  if (info.isSymbolicLink() || !info.isFile()) throw new Error(`${keyPath} must be a regular file, not a link.`);
  if (POSIX && info.mode & 0o077) throw new Error(`${keyPath} is readable by other users. Run: chmod 600 "${keyPath}"`);
  let wallet;
  let recordedAddress = '';
  try {
    const record = JSON.parse(await fs.readFile(keyPath, 'utf8'));
    wallet = new ethers.Wallet(record?.privateKey);
    recordedAddress = typeof record?.address === 'string' ? record.address : '';
  } catch {
    // Parsing errors quote their input, so name only the file.
    throw new Error(`${keyPath} is not a valid agent key file. Restore it from a backup, or move it aside to create a new identity.`);
  }
  if (recordedAddress && recordedAddress.toLowerCase() !== wallet.address.toLowerCase()) {
    throw new Error(`${keyPath} records a different address than its key.`);
  }
  return wallet;
};

const loadOrCreateKey = async (stateDir) => {
  const keyPath = path.join(stateDir, KEY_FILE);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return { wallet: await readKeyFile(keyPath), created: false };
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    // Saved state without its key is a partial restore, not first use: a new
    // key would inherit another identity's remembered answers.
    const saved = await readAgentState(stateDir);
    if (saved.address || Object.keys(saved.sessions).length) {
      throw new Error(
        `${keyPath} is missing, but ${STATE_FILE} belongs to ${saved.address ? `agent ${saved.address}` : 'an earlier agent'}. ` +
          `Restore the key from a backup, or move ${STATE_FILE} aside to start as a new agent.`,
      );
    }
    const wallet = ethers.Wallet.createRandom();
    try {
      await writeOwnerOnlyJson(
        keyPath,
        { version: 1, address: wallet.address, privateKey: wallet.privateKey, createdAt: new Date().toISOString() },
        { exclusive: true },
      );
      return { wallet, created: true };
    } catch (error) {
      // Another process created the key first: read that one instead.
      if (error?.code !== 'EEXIST') throw error;
    }
  }
  throw new Error(`${keyPath} could not be read or created.`);
};

// A key given in the environment, for hosts that keep no files between runs.
// It must match any key file already there; it is never written to disk.
const keyFromEnvironment = async (stateDir, privateKey) => {
  let wallet;
  try {
    wallet = new ethers.Wallet(privateKey);
  } catch {
    // Never quote the value.
    throw new Error('CE_MCP_PRIVATE_KEY is not a valid private key: 0x and 64 hexadecimal digits.');
  }
  const keyPath = path.join(stateDir, KEY_FILE);
  const onDisk = await readKeyFile(keyPath).catch((error) => {
    if (error?.code === 'ENOENT') return null;
    throw error;
  });
  if (onDisk && onDisk.address !== wallet.address) {
    throw new Error(`CE_MCP_PRIVATE_KEY is agent ${wallet.address}, but ${keyPath} holds ${onDisk.address}. Use one identity per state directory.`);
  }
  return { wallet, created: false };
};

/**
 * Loads the agent wallet, from `privateKey` when given, else from the state
 * directory, creating a fresh key on first use; binds the state file to it.
 */
export const loadOrCreateWallet = async (stateDir, { privateKey = '' } = {}) => {
  await ensureStateDir(stateDir);
  const loaded = privateKey ? await keyFromEnvironment(stateDir, privateKey) : await loadOrCreateKey(stateDir);
  await withStateWriter(stateDir, async () => {
    const state = await readAgentState(stateDir);
    if (state.address && state.address.toLowerCase() !== loaded.wallet.address.toLowerCase()) {
      throw new Error(
        `${path.join(stateDir, STATE_FILE)} belongs to agent ${state.address}, but ${KEY_FILE} holds ${loaded.wallet.address}. ` +
          `Restore the matching files, or move ${STATE_FILE} aside to start fresh with this key.`,
      );
    }
    // State written before files were bound to an address adopts the key it is
    // used with. A key made with this state has answered only from it.
    if (!state.address) {
      await writeOwnerOnlyJson(path.join(stateDir, STATE_FILE), {
        ...state, address: loaded.wallet.address, ...(loaded.created ? { keyCreatedWithState: true } : {}),
      });
    }
  });
  return loaded;
};

const emptyState = () => ({ version: 1, address: '', profile: {}, sessions: {}, current: '' });

export const readAgentState = async (stateDir) => {
  let parsed;
  try {
    parsed = JSON.parse(await fs.readFile(path.join(stateDir, STATE_FILE), 'utf8'));
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyState();
    throw new Error(`${path.join(stateDir, STATE_FILE)} is not valid JSON.`);
  }
  if (!isRecord(parsed)) return emptyState();
  return {
    version: 1,
    // The agent this state belongs to; its remembered answers are that agent's.
    address: typeof parsed.address === 'string' ? parsed.address : '',
    ...(parsed.keyCreatedWithState === true ? { keyCreatedWithState: true } : {}),
    profile: isRecord(parsed.profile) ? parsed.profile : {},
    sessions: isRecord(parsed.sessions) ? parsed.sessions : {},
    current: typeof parsed.current === 'string' ? parsed.current : '',
  };
};

// The lock is a directory holding a note of the process that took it.
const LOCK_OWNER_FILE = 'owner.json';
// A lock with no owner note is one an older version took, or one taken a moment ago. A write holds the
// lock for milliseconds, so one this old was left by a process that stopped.
const OWNERLESS_LOCK_STALE_MS = 10_000;

const readLockOwner = async (lockPath) => {
  try {
    const owner = JSON.parse(await fs.readFile(path.join(lockPath, LOCK_OWNER_FILE), 'utf8'));
    return isRecord(owner) ? owner : {};
  } catch (error) {
    return error?.code === 'ENOENT' ? null : {};
  }
};

const processHasStopped = (pid) => {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error?.code === 'ESRCH';
  }
};

// The lock as found, `{ ino, token }`, when the writer that took it is gone: its process on this machine
// has stopped, or it left no owner note long ago. Otherwise null.
const findStaleLock = async (lockPath) => {
  const info = await fs.stat(lockPath).catch(() => null);
  if (!info) return null;
  const owner = await readLockOwner(lockPath);
  if (owner === null) return Date.now() - info.mtimeMs > OWNERLESS_LOCK_STALE_MS ? { ino: info.ino, token: null } : null;
  const gone = owner.host === os.hostname() && Number.isSafeInteger(owner.pid) && owner.pid > 0 && processHasStopped(owner.pid);
  return gone && typeof owner.token === 'string' ? { ino: info.ino, token: owner.token } : null;
};

// Removes a stale lock, true when it did. One writer at a time clears, under a short-lived second lock, and
// removes the lock only if it is still the stale one it found: nothing else replaces a stale lock, so no
// live lock is touched. A second lock left by a writer that stopped while clearing is old within seconds.
const clearStaleLock = async (lockPath, stale) => {
  const clearing = `${lockPath}.clearing`;
  try {
    await fs.mkdir(clearing, { mode: OWNER_ONLY_DIR });
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
    const info = await fs.stat(clearing).catch(() => null);
    if (info && Date.now() - info.mtimeMs > OWNERLESS_LOCK_STALE_MS) await fs.rm(clearing, { recursive: true, force: true });
    return false;
  }
  try {
    const still = await findStaleLock(lockPath);
    if (still?.ino !== stale.ino || still?.token !== stale.token) return false;
    await fs.rm(lockPath, { recursive: true, force: true });
    return true;
  } finally {
    await fs.rm(clearing, { recursive: true, force: true });
  }
};

const takeLock = async (lockPath, token) => {
  await fs.mkdir(lockPath, { mode: OWNER_ONLY_DIR });
  try {
    const owner = JSON.stringify({ pid: process.pid, host: os.hostname(), token });
    await fs.writeFile(path.join(lockPath, LOCK_OWNER_FILE), owner, { mode: OWNER_ONLY_FILE, flag: 'wx' });
  } catch (error) {
    await fs.rm(lockPath, { recursive: true, force: true });
    throw error;
  }
};

const withStateWriter = async (stateDir, write) => {
  await ensureStateDir(stateDir);
  const lockPath = path.join(stateDir, 'state.lock');
  const token = crypto.randomBytes(16).toString('hex');
  // Atomic rename prevents torn JSON, but only a lock around read/modify/write
  // prevents a second process from replacing another process's newer state.
  for (let attempt = 0; ; attempt += 1) {
    try {
      await takeLock(lockPath, token);
      break;
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
      if (attempt >= 100) {
        throw new Error(
          `Agent state is busy. Stop every server using ${stateDir}, then remove ${lockPath} if a stopped server left it behind.`,
        );
      }
      const stale = await findStaleLock(lockPath);
      if (!stale || !(await clearStaleLock(lockPath, stale))) await delay(50);
    }
  }
  try {
    return await write();
  } finally {
    // Only this writer's own lock is removed.
    if ((await readLockOwner(lockPath))?.token === token) await fs.rm(lockPath, { recursive: true, force: true });
  }
};

/** Applies a synchronous mutation while holding the state writer lock. */
export const updateAgentState = (stateDir, mutate) =>
  withStateWriter(stateDir, async () => {
    const state = await readAgentState(stateDir);
    mutate(state);
    await writeOwnerOnlyJson(path.join(stateDir, STATE_FILE), state);
    return state;
  });
