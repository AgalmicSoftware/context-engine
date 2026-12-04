// The names people give themselves in a session: the rules for a name, who
// may set, read and clear one, the setting that turns names off, backups,
// and that nothing outside the names routes reads the store.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { Wallet } from 'ethers';
import { classifySessionConfigEdits } from '../../shared/sessionConfigEdits.mjs';
import { formatWorkerGroupReadInvite, workerGroupReadStatement } from '../../shared/workerGroupJoin.mjs';
import { projectPublicWorkerSessionConfig } from '../shared/workerSessionConfig.mjs';
import { dispatchAdminRequest } from './adminRequestDispatch.js';
import { dispatchAuthenticatedSecretActionRoute } from './authenticatedSecretActionRouteDispatch.js';
import { applySessionConfigMutation } from './sessionConfigMutation.js';
import {
  dispatchSessionNamesStore, isSessionNamesBackup, normalizeSessionName, readSessionNames, restoreSessionNames, ROLE_WORDS, setOwnSessionName,
} from './sessionNames.js';
import { resolveTopLevelRouteSelection } from './topLevelRouteSelection.js';
import { FEATURES } from './workerCapabilities.js';
import { createWorkerRouteShellWithWorkerDeps } from './workerRouteShellBinding.js';

const SESSION_ID = `0x${'ab'.repeat(16)}`;
const SAM = `0x${'1'.repeat(40)}`;
const ALEX = `0x${'2'.repeat(40)}`;
const config = (extra = {}) => ({ slug: 's', sessionId: SESSION_ID, sessionModeProfile: { authority: { mode: 'worker_canonical' } }, ...extra });

// A coordinator's storage as the names store uses it.
const createStorage = () => {
  const map = new Map();
  return {
    map,
    get: async (key) => map.get(key),
    put: async (key, value) => { map.set(key, value); },
    delete: async (key) => { map.delete(key); },
    list: async ({ prefix, startAfter = '', limit }) => new Map([...map].filter(([key]) => key.startsWith(prefix) && key > startAfter)
      .sort(([a], [b]) => a.localeCompare(b)).slice(0, limit)),
  };
};
// The store reached as callSessionNamesStore reaches it.
const storeOn = (storage) => async (_env, _slug, operation, payload = {}) => {
  const response = await dispatchSessionNamesStore({ state: { storage } }, operation, payload);
  const body = await response.json();
  return { ok: response.ok && body.ok === true, status: response.status, body };
};

test('a name is stored as typed, tidied, and refused with a reason when it could mislead', () => {
  for (const [typed, stored] of [
    ['  Sam   Rivera ', 'Sam Rivera'], ['José', 'José'], ['José', 'José'], ['李雷', '李雷'], ["O'Brien-Smith", "O'Brien-Smith"],
    ['J.R. Hall', 'J.R. Hall'], ['Hostetler', 'Hostetler'], ["Sam's agent", "Sam's agent"], ['', ''], ['   ', ''],
    ['Ελένη', 'Ελένη'], ['Олена', 'Олена'], ['ﬁona', 'fiona'], ['ΕΛΕΝΗ', 'ΕΛΕΝΗ'], ['ОЛЕНА', 'ОЛЕНА'], ['Мира Smith', 'Мира Smith'],
    ['Ἀλέξανδρος', 'Ἀλέξανδρος'], ['Արամ', 'Արամ'], ['Oxford', 'Oxford'], ['ΧΡΗΣΤΟΣ', 'ΧΡΗΣΤΟΣ'], ['ᏣᎳᎩ', 'ᏣᎳᎩ'],
    ['Søren', 'Søren'], ['Łukasz', 'Łukasz'], ['Ħamrun', 'Ħamrun'], ['Đorđe', 'Đorđe'], ['Şebnem', 'Şebnem'], ['Ŋozi', 'Ŋozi'],
    ['Kɔfi', 'Kɔfi'], ['Keʻala', 'Keʻala'], ['ᐃᓄᒃ', 'ᐃᓄᒃ'], ['Sam 山田', 'Sam 山田'], ['Hosts', 'Hosts'],
  ]) assert.deepEqual(normalizeSessionName(typed), { ok: true, name: stored }, typed);
  for (const [typed, reason] of [
    [undefined, 'empty'], ['x'.repeat(33), 'too_long'], ['Sam (agent)', 'agent_mark'], ['Sam 🙂', 'characters'], ['Sam!', 'characters'],
    ['...', 'characters'], ['0xabc', 'address'], ['me 0x1f', 'address'], ['deadbeefdeadbeef00', 'address'], ['vitalik.eth', 'ens'],
    ['sam.com', 'url_or_email'], ['www.sam', 'url_or_email'], ['sk-abcdefghijklmnopqr', 'secret'], ['Admin', 'role'],
    ['the host', 'role'], ['Session Agent', 'role'], ['session_agent', 'role'], ['RxC', 'role'], ['Context-Engine', 'role'],
    // Drawn like a role or an address, but spelled otherwise: invisible marks, styled, fullwidth or look-alike letters.
    ['Ad\u034fmin', 'characters'], ['Ad\ufe0fmin', 'characters'], ['\u3164', 'characters'], ['deadbeef\u034fdeadbeef', 'characters'],
    ['\uff21\uff44\uff4d\uff49\uff4e', 'role'], ['\u{1D400}\u{1D41D}\u{1D426}\u{1D422}\u{1D427}', 'role'], ['\u0410dmin', 'mixed_scripts'],
    ['0\u04451234...abcd', 'address'], ['vitalik.\u0435th', 'mixed_scripts'], ['vitalik.\u0435\u0442\u04bb', 'ens'], ['A\u{16FE4}dmin', 'characters'],
    // Each case read by its own shape, and one word in one alphabet.
    ['\u0397ost', 'mixed_scripts'], ['Ad\u039cin', 'mixed_scripts'], ['H\u0585st', 'mixed_scripts'], ['\u041d\u041e\u0405\u0422', 'role'],
    ['\ua4ee\ua4d3\ua4df\ua4f2\ua4e0', 'role'], ['\u0251dmin', 'role'], ['Adm\u0131n', 'role'], ['\u0966x1234abcd', 'address'],
    ['ᎻᎾᏚᎢ', 'role'], ['ᏚᎽᏚᎢᎬᎷ', 'role'], ['ꮋꮎꮪꭲ', 'role'], ['1234ᎪᏴᏟᎠ5678ᎬᎪᏴ1', 'address'], ['ʜᴏꜱᴛ', 'role'], ['ʀxᴄ', 'role'],
    ['Admɩn', 'role'], ['Admǀn', 'role'], ['ҺОЅТ', 'role'], ['ᔕTᗩᖴᖴ', 'mixed_scripts'], ['Hⵔst', 'mixed_scripts'],
    ['HOST\u0f8c', 'mixed_scripts'], ['Ádmin', 'role'], ['ᕼᎾᔕᎢ', 'mixed_scripts'],
    ['ĦØŞŦ', 'role'], ['Høst', 'role'], ['ȺĐMƗN', 'role'], ['ąɗɱįɲ', 'role'], ['ɱoderator', 'role'], ['ꞨŦÆFF', 'role'],
    ['ŞɎŞŦɆM', 'role'], ['ɌXȻ', 'role'], ['ɧơʂɬ', 'role'], ['ѕуѕтєм', 'role'], ['ᏗᎴᎷᎥᏁ', 'role'],
    ['ᗩᗪᗰᓰᑎ', 'role'], ['ᕼᗝᔕᖶ', 'role'], ['ᏂᎧᏕᏖ', 'role'], ['ᎪᎠᎷᎥᏁ', 'role'],
  ]) assert.equal(normalizeSessionName(typed).reason, reason, String(typed));
  assert.equal(normalizeSessionName('x'.repeat(32)).ok, true);
  assert.match(normalizeSessionName('Admin').error, /role/);
});

test('a name may say it is an AI or an agent, and a refused role is named with a name that works', () => {
  for (const name of ['Agent', 'AI agent', "Sam's agent", "Sam's AI", 'Agent - MCP', 'Kestrel - Opus 5.5 - North Lab', 'DeepSeek V4.1 Flash - CE', 'Agentic Sam']) {
    assert.deepEqual(normalizeSessionName(name), { ok: true, name }, name);
  }
  // The word comes from the list, in its own spelling, never from what was typed.
  for (const [typed, word] of [
    ['Agent - Context Engine MCP', 'Context Engine'], ['context_engine bot', 'Context Engine'], ['The HOST', 'host'], ['AI system', 'system'],
    ['Official AI', 'official'], ['Session agent', 'session agent'], ['Group Agent 2', 'group agent'], ['ʀxᴄ', 'RxC'], ['Ádmin', 'admin'], ['Results admin', 'admin'],
  ]) {
    const refused = normalizeSessionName(typed);
    assert.equal(refused.reason, 'role', typed);
    assert.ok(refused.error.startsWith(`A name can’t include “${word}”: `), refused.error);
  }
  for (const word of ROLE_WORDS) assert.ok(normalizeSessionName(word).error.includes(`“${word}”`), word);
  // The names the refusal offers are taken as written.
  const offered = [...normalizeSessionName('Admin').error.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(offered, ['Sam', "Sam's agent"]);
  for (const name of offered) assert.deepEqual(normalizeSessionName(name), { ok: true, name });
});

test('a signed-in person sets and removes only their own name, within the daily limit', async () => {
  const storage = createStorage();
  const store = storeOn(storage);
  const limits = [];
  const checkRateLimit = async (args) => { limits.push(args); return true; };
  const set = (body, extra = {}) => setOwnSessionName({ env: {}, slug: 's', config: config(), body, address: SAM, checkRateLimit, store, now: () => 0, ...extra });
  // An address in the body is never whose name changes.
  assert.deepEqual(await set({ name: '  Sam ', address: ALEX }), { status: 200, body: { name: 'Sam', setAt: '1970-01-01T00:00:00.000Z' } });
  assert.deepEqual([...storage.map.keys()], [`session-name-v1:${SAM}`]);
  assert.deepEqual(limits, [{ env: {}, slug: 's', address: SAM, limit: 10, route: 'names-set' }]);
  assert.deepEqual(await set({ name: 'Admin' }), { status: 400, body: { error: normalizeSessionName('Admin').error, reason: 'role' } });
  assert.deepEqual(await set({ name: '' }), { status: 200, body: { name: null, setAt: null } });
  assert.equal(storage.map.size, 0);
  assert.equal((await set({ name: 'Sam' }, { address: '' })).status, 401);
  assert.deepEqual((await set({ name: 'Sam' }, { config: config({ namesEnabled: false }) })).body, { error: 'Names are off in this session', reason: 'names_off' });
  // An on-chain session has no Worker of its own to keep names.
  assert.equal((await set({ name: 'Sam' }, { config: { sessionModeProfile: { authority: { mode: 'onchain_registry' } } } })).status, 403);
  assert.equal((await set({ name: 'Sam' }, { checkRateLimit: async () => false })).status, 429);
  assert.equal((await set({ name: 'Sam' }, { checkRateLimit: async () => null })).status, 503);
  assert.equal((await set({ name: 'Sam' }, { store: async () => ({ ok: false, status: 503 }) })).status, 503);
  assert.equal(storage.map.size, 0);
});

test('names show to people signed in whom the session admits, and signed out only where they are public', async () => {
  const storage = createStorage();
  const store = storeOn(storage);
  await store({}, 's', 'set', { address: SAM, name: 'Sam', now: 0 });
  await store({}, 's', 'set', { address: ALEX, name: 'Alex', now: 0 });
  const admitted = async () => ({ ok: true });
  const read = (extra = {}) => readSessionNames({ env: {}, slug: 's', config: config(), path: '/names', address: SAM, sessionGate: admitted, store, ...extra });
  assert.deepEqual(await read(), { status: 200, body: { names: { [SAM]: 'Sam', [ALEX]: 'Alex' } } });
  const empty = { status: 200, body: { names: {} } };
  const ungated = () => assert.fail('signed out reaches the gate only where names are public');
  assert.deepEqual(await read({ sessionGate: async () => ({ ok: false }) }), empty);
  assert.deepEqual(await read({ config: config({ namesEnabled: false }) }), empty);
  assert.equal((await read({ sessionGate: async () => ({ ok: false, unavailable: true }) })).status, 503);
  // Signed out: none unless the session shows names to everyone, and then only to someone its gate admits.
  const signedOut = (extra) => read({ address: '', ...extra });
  assert.deepEqual(await signedOut({ sessionGate: ungated }), empty);
  assert.deepEqual(await signedOut({ config: config({ namesPublic: false }), sessionGate: ungated }), empty);
  assert.deepEqual(await signedOut({ config: config({ namesPublic: 'true' }), sessionGate: ungated }), empty);
  assert.deepEqual(await signedOut({ config: config({ namesPublic: true }) }), { status: 200, body: { names: { [SAM]: 'Sam', [ALEX]: 'Alex' } } });
  assert.deepEqual(await signedOut({ config: config({ namesPublic: true }), sessionGate: async () => ({ ok: false }) }), empty);
  assert.equal((await signedOut({ config: config({ namesPublic: true }), sessionGate: async () => ({ ok: false, unavailable: true }) })).status, 503);
  // Names turned off hide them from everyone, public or not.
  assert.deepEqual(await signedOut({ config: config({ namesPublic: true, namesEnabled: false }), sessionGate: ungated }), empty);
  assert.deepEqual(await read({ config: config({ namesPublic: true, namesEnabled: false }) }), empty);
  // Your own name is yours to see, as the field shows it.
  assert.deepEqual(await read({ path: '/names/me' }), { status: 200, body: { name: 'Sam', setAt: '1970-01-01T00:00:00.000Z' } });
  assert.deepEqual(await read({ path: '/names/me', address: `0x${'3'.repeat(40)}` }), { status: 200, body: { name: null, setAt: null } });
  assert.equal((await read({ path: '/names/me', address: '' })).status, 401);
  assert.equal((await read({ path: '/names/me', address: '', config: config({ namesPublic: true }) })).status, 401);
});

test('the routes reach the names store: reads signed in or out, set signed in, clear for admins', async () => {
  assert.deepEqual(resolveTopLevelRouteSelection({ path: '/names', method: 'GET', request: new Request('https://w.test/names') }),
    { kind: 'names', path: '/names' });
  assert.deepEqual(resolveTopLevelRouteSelection({ path: '/names/me', method: 'GET', request: new Request('https://w.test/names/me') }),
    { kind: 'names', path: '/names/me' });
  assert.ok(FEATURES.includes('session_names_v1'));

  const set = await dispatchAuthenticatedSecretActionRoute({
    path: '/names/set', body: { name: 'Sam' }, config: config(), slug: 's', address: SAM, env: {}, headers: {},
    deps: { json: (body, status = 200) => Response.json(body, { status }), checkRateLimit: async () => null },
  });
  assert.equal(set.handled, true);
  assert.equal((await set.response.json()).reason, 'rate_limit_unavailable');

  const cleared = [];
  const clear = (body) => dispatchAdminRequest({
    request: new Request('https://w.test/admin/names/clear', { method: 'POST', body: JSON.stringify(body) }), env: {}, baseHeaders: {}, slug: 's', action: 'names/clear',
    deps: {
      json: (payload, status = 200, headers) => Response.json(payload, { status, headers }),
      resolveAdminRequestAuthority: async () => ({ ok: true, existingConfig: config(), headers: {}, targetSlug: 's', address: ALEX }),
      callSessionNamesStore: async (_env, slug, operation, payload) => { cleared.push([slug, operation, payload]); return { ok: true }; },
    },
  });
  // `address` names the signing admin; `member` is whose name goes.
  const done = await clear({ address: ALEX, member: SAM });
  assert.deepEqual([done.status, await done.json(), done.headers.get('Cache-Control')], [200, { cleared: true }, 'private, no-store']);
  assert.equal((await clear({ address: ALEX })).status, 400);
  assert.deepEqual(cleared, [['s', 'clear', { address: SAM }]]);
});

test('GET /names through the Worker: the session’s gate decides, signed in or, where names are public, out', async () => {
  const storage = createStorage();
  await storeOn(storage)({}, 's', 'set', { address: SAM, name: 'Sam', now: 0 });
  const sessionConfig = config({ authzEpoch: 2, storageProfile: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } } });
  const coordinator = { fetch: async (url, init) => {
    const response = await dispatchSessionNamesStore({ state: { storage } }, new URL(url).pathname.split('/').pop(), JSON.parse(init.body));
    return new Response(await response.text(), { status: response.status });
  } };
  const shellDeps = {
      toStr: (value) => String(value ?? ''), corsHeaders: () => ({}),
      json: (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers }),
      resolveRequestSlugWithoutToken: () => ({ ok: true, slug: 's', explicitSlugProvided: true }),
      getSessionConfig: async () => sessionConfig,
      readCurrentSessionConfig: async () => ({ revision: 1, config: sessionConfig }),
      getCorsContext: async () => ({ ok: true, headers: {} }),
      requireAuth: async () => ({ ok: true, slug: 's', payload: { sub: SAM, sessionId: SESSION_ID, authzEpoch: 2, scopes: { storage: true } } }),
      computeScopesForLogin: async () => ({ storage: true }), checkRateLimit: async () => true,
  };
  const shell = createWorkerRouteShellWithWorkerDeps({
    constants: { missingSlugError: 'Missing sessionSlug.', sessionConfigNotFoundError: 'Session config not found.' }, deps: shellDeps,
  });
  const env = { CE_SESSION_COORDINATOR: { idFromName: (name) => name, get: () => coordinator } };
  const get = (path, signedIn) => shell.fetch(new Request(`https://w.test${path}?slug=s`, signedIn ? { headers: { authorization: 'Bearer t' } } : {}), env);
  const signedIn = await get('/names', true);
  assert.deepEqual([signedIn.status, await signedIn.json()], [200, { names: { [SAM]: 'Sam' } }]);
  assert.deepEqual([signedIn.headers.get('Cache-Control'), signedIn.headers.get('Vary')], ['private, max-age=30', 'Authorization']);
  const signedOut = await get('/names', false);
  assert.deepEqual([signedOut.status, await signedOut.json()], [200, { names: {} }]);
  // Names shown to everyone: an open session admits someone signed out, whose browser alone keeps the answer.
  sessionConfig.namesPublic = true;
  const open = await get('/names', false);
  assert.deepEqual([open.status, await open.json()], [200, { names: { [SAM]: 'Sam' } }]);
  assert.deepEqual([open.headers.get('Cache-Control'), open.headers.get('Vary')], ['private, max-age=30', 'Authorization']);
  const own = await get('/names/me', true);
  assert.deepEqual([await own.json(), own.headers.get('Cache-Control')], [{ name: 'Sam', setAt: '1970-01-01T00:00:00.000Z' }, 'private, no-store']);
  assert.equal((await get('/names/me', false)).status, 401);
  // An SBT rule is checked on chain, with the lookups the Worker gives its reads.
  const sbtChecks = [];
  sessionConfig.storageProfile.payloadAccessControl.accessConditions = {
    match: 'any', conditions: [{ kind: 'sbt_onchain', chainId: 11155420, contract: `0x${'5'.repeat(40)}` }],
  };
  const sbtShell = createWorkerRouteShellWithWorkerDeps({ constants: { missingSlugError: 'Missing sessionSlug.', sessionConfigNotFoundError: 'Session config not found.' }, deps: {
    ...shellDeps, resolveRpcUrlListForGate: () => ['https://rpc.example'], getSessionSecrets: async () => ({}),
    checkSbtGate: async (args) => { sbtChecks.push(args.address || args.requesterAddress || 'checked'); return true; },
  } });
  const holder = await sbtShell.fetch(new Request('https://w.test/names?slug=s', { headers: { authorization: 'Bearer t' } }), env);
  assert.deepEqual([holder.status, await holder.json(), sbtChecks.length > 0], [200, { names: { [SAM]: 'Sam' } }, true]);
  // Someone signed out holds no token, so the rule refuses them before any chain is asked.
  const checked = sbtChecks.length;
  const noHolder = await sbtShell.fetch(new Request('https://w.test/names?slug=s'), env);
  assert.deepEqual([noHolder.status, await noHolder.json(), sbtChecks.length], [200, { names: {} }, checked]);
  delete sessionConfig.storageProfile.payloadAccessControl.accessConditions;
  // A session whose gate admits only its admins shows a signed-in non-admin no names, and someone signed out none.
  sessionConfig.storageProfile.payloadAccessControl.gate = 'role_gate';
  const refused = await get('/names', true);
  assert.deepEqual([refused.status, await refused.json()], [200, { names: {} }]);
  const refusedOut = await get('/names', false);
  assert.deepEqual([refusedOut.status, await refusedOut.json()], [200, { names: {} }]);
  // Every rule that names a group, a role, a scope or an SBT refuses someone signed out, asking no chain and no
  // group: a private session's, even with a group read invite the group would take, and the default session's.
  const invite = formatWorkerGroupReadInvite({ groupId: 'members', proof: await new Wallet(`0x${'7'.repeat(64)}`)
    .signMessage(workerGroupReadStatement({ sessionId: SESSION_ID, groupId: 'members' })) });
  const groupsAsked = [];
  const groupEnv = { ...env, CE_WORKER_GROUP_COORDINATOR: { idFromName: (name) => name, get: () => ({ fetch: async (url) => {
    groupsAsked.push(new URL(url).pathname);
    return Response.json({ ok: true });
  } }) } };
  const ruled = (conditions, extra = {}) => ({ gate: 'none', encryption: 'none', accessConditions: { match: 'any', conditions }, ...extra });
  const members = { kind: 'worker_group', groupIds: ['members'] };
  for (const rule of [
    ruled([members]),
    ruled([members], { encryption: 'lit' }),
    ruled([{ kind: 'worker_role', role: 'admin' }, { kind: 'agent_grant_scope', scope: 'storage' }], { gate: 'role_gate', encryption: 'worker_envelope' }),
    ruled([{ kind: 'agent_grant_scope', scope: 'storage' }]),
    { gate: 'group_gate', encryption: 'none', groupIds: ['members'] },
    { gate: 'sbt_gate', encryption: 'none' },
  ]) {
    sessionConfig.storageProfile.payloadAccessControl = rule;
    for (const headers of [{}, { 'X-CE-Group-Invite': invite }]) {
      const closed = await sbtShell.fetch(new Request('https://w.test/names?slug=s', { headers }), groupEnv);
      assert.deepEqual([closed.status, await closed.json()], [200, { names: {} }], JSON.stringify(rule));
    }
  }
  assert.deepEqual([groupsAsked, sbtChecks.length], [[], checked]);
  // Lit encryption with no rule reads as open, as the session's own gate takes it.
  sessionConfig.storageProfile.payloadAccessControl = { gate: 'none', encryption: 'lit' };
  const lit = await get('/names', false);
  assert.deepEqual([lit.status, await lit.json()], [200, { names: { [SAM]: 'Sam' } }]);
});

test('namesEnabled and namesPublic are true or false, sign no one out, and the site can read them', () => {
  const base = { slug: 's', sessionId: SESSION_ID, adminAddress: ALEX };
  for (const [key, value] of [['namesEnabled', false], ['namesPublic', true]]) {
    const save = (sent) =>
      applySessionConfigMutation({ existingConfig: base, slug: 's', mutation: { kind: 'set-config', incomingConfig: { ...base, [key]: sent } } });
    assert.deepEqual([save('no').ok, save('no').status, save('no').error], [false, 400, `${key} must be true or false.`]);
    assert.equal(save(value).ok, true);
    assert.deepEqual(classifySessionConfigEdits(base, { ...base, [key]: value }), { content: [key], authority: [], signsParticipantsOut: false });
    assert.equal(projectPublicWorkerSessionConfig({ ...base, [key]: value })[key], value);
  }
});

test('a backup carries names as stored, and a restore keeps a name the person has set since', async () => {
  const rows = [{ address: SAM, name: 'Sam', setAt: '2026-11-17T00:00:00.000Z' }, { address: ALEX, name: 'Alex', setAt: '2026-11-17T00:00:00.000Z' }];
  assert.equal(isSessionNamesBackup(rows), true);
  for (const bad of [
    [{ ...rows[0], name: 'Admin' }], [{ ...rows[0], name: ' Sam' }], [{ ...rows[0], name: '' }], [{ ...rows[0], address: SAM.toUpperCase() }],
    [{ ...rows[0], setAt: 'later' }], [{ ...rows[0], extra: 1 }], [rows[0], rows[0]], {},
  ]) assert.equal(isSessionNamesBackup(bad), false, JSON.stringify(bad));
  const storage = createStorage();
  await storage.put(`session-name-v1:${ALEX}`, { name: 'Alex R', setAt: '2026-11-18T00:00:00.000Z' });
  const journal = [];
  assert.deepEqual(await restoreSessionNames(storage, rows, async (key) => journal.push(key)), { written: 1, skipped: 1 });
  assert.deepEqual(journal, [`session-name-v1:${SAM}`]);
  assert.deepEqual(Object.fromEntries(storage.map), {
    [`session-name-v1:${SAM}`]: { name: 'Sam', setAt: rows[0].setAt },
    [`session-name-v1:${ALEX}`]: { name: 'Alex R', setAt: '2026-11-18T00:00:00.000Z' },
  });
});

test('only the names routes and backups read the store, so a name never reaches AI, exports or agent results', async () => {
  const importers = [];
  for (const file of await readdir(new URL('.', import.meta.url), { recursive: true })) {
    if (!/\.(m?js)$/.test(file) || /\.test\.|node_modules/.test(file) || file === 'sessionNames.js') continue;
    if (/from '\.\.?\/(?:\.\.\/)*(?:sessionCorsWorker\/)?sessionNames\.js'/.test(await readFile(new URL(file, import.meta.url), 'utf8'))) importers.push(file);
  }
  assert.deepEqual(importers.sort(), [
    'adminRequestDispatch.js', 'authenticatedRouteDispatch.js', 'authenticatedSecretActionRouteDispatch.js', 'sessionBackupCoordinator.js',
    'sessionBackupImport.js', 'sessionWriteCoordinator.js', 'workerRouteShellBinding.js',
  ]);
});
