// Manual input through the Worker's real entry: the session's switch, the grant an admin asks for, and what an
// upload marked as an admin's manual input must carry to be stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';

import {
  MANUAL_INPUT_FEATURE, MANUAL_INPUT_GRANT_HEADER, MANUAL_INPUT_GRANT_PATH, MANUAL_INPUT_GRANT_TTL_SECONDS, readManualInputMark,
  readManualInputSource,
} from '../../shared/manualInput.mjs';
import { checkManualInputUpload, grantManualInput } from './manualInput.js';
import {
  APP_ORIGIN, SESSION_ID, SLUG, WORKER_ORIGIN, createSessionEnv, fetchWorker, readJson, signedAdminRequest, withoutNonceLimit,
} from './sessionWorkerRuntimeFixture.mjs';

const SOURCE = 'https://delve.town/profile/did:plc:simulated0000000000000a001/post/3simulatedpost';
const OTHER_SOURCE = 'https://delve.town/profile/did:plc:simulated0000000000000a001/post/3anotherpost';
const QUESTION = `0x${'a1'.repeat(32)}`;
const session = { sessionSlug: SLUG, sessionId: SESSION_ID };

const send = (env, path, { method = 'POST', token, body, headers = {} } = {}) => {
  const all = new Headers(headers);
  all.set('Origin', APP_ORIGIN);
  if (token) { all.set('Authorization', `Bearer ${token}`); all.set('X-Group-Slug', SLUG); }
  if (body !== undefined) all.set('Content-Type', 'application/json');
  return fetchWorker(new Request(`${WORKER_ORIGIN}${path}`, { method, headers: all, body: body === undefined ? undefined : JSON.stringify(body) }), env)
    .then(async (response) => ({ ...(await readJson(response)), cacheControl: response.headers.get('Cache-Control') }));
};
const tokenOf = async (env, wallet) => {
  const nonce = await send(env, '/auth/nonce', { body: { address: wallet.address, ...session } });
  assert.equal(nonce.status, 200, JSON.stringify(nonce.body));
  const issuedAt = new Date(Date.now() - 5_000).toISOString();
  const expirationTime = new Date(Date.now() + 600_000).toISOString();
  const message = `${new URL(APP_ORIGIN).host} wants you to sign in with your Ethereum account:\n${wallet.address}\n\nSign in to Context Engine.\n\nURI: ${APP_ORIGIN}\nVersion: 1\nChain ID: 1\nNonce: ${nonce.body.nonce}\nIssued At: ${issuedAt}\nExpiration Time: ${expirationTime}\nResources:\n- ${WORKER_ORIGIN}\n- urn:context-engine:session:id:${SESSION_ID}`;
  const result = await send(env, '/auth/login', { body: { address: wallet.address, message, signature: await wallet.signMessage(message), ...session } });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body.token;
};
const config = {
  workerGroupsBootstrap: { version: 2, state: 'fresh_empty', bootstrapId: 'b0'.repeat(32) },
  workerAuthority: { version: 1, participantScopes: ['storage', 'groups'], anonymousScopes: [] },
  sessionModeProfile: {
    profileVersion: 1,
    preset: 'custom',
    authority: { mode: 'worker_canonical' },
    evm: { registryChainId: null },
    storage: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } },
    identity: { default: 'passkey', enabled: ['passkey'] },
    authorization: { mechanisms: ['worker_roles'] },
    encryption: { mode: 'none' },
    surfaces: { web: true, telegram: false, miniApp: false, agentHttp: false, mcp: false, ceCc: false },
    results: { visibility: 'public_full_if_storage_public', exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } },
    export: { scope: 'all_session' },
  },
};
const setup = async (overrides = {}) => {
  const made = createSessionEnv({ configOverrides: { ...config, ...overrides } });
  withoutNonceLimit(made.env);
  made.adminToken = await tokenOf(made.env, made.admin);
  const stored = await send(made.env, '/storage/upload', {
    token: made.adminToken,
    body: { contentType: 'application/json', resource: 'questions', data: JSON.stringify({ id: QUESTION, type: 'binary', prompt: 'A statement', ...session, options: ['Agree', 'Unsure', 'Disagree'] }) },
  });
  assert.equal(stored.status, 200, JSON.stringify(stored.body));
  return made;
};
const entered = (wallet, manualInput = { source: SOURCE }, value = 'Agree') => ({
  questionId: QUESTION, ...session, answer: { value }, additional: { value: '' }, responder: wallet.address,
  participant: { kind: 'agent', platform: 'Delvetown reply', platformSetBy: 'host', verification: 'self_reported', ...(manualInput === false ? {} : { manualInput }) },
});
const upload = (env, token, data, grant) => send(env, '/storage/upload', {
  token, headers: grant ? { [MANUAL_INPUT_GRANT_HEADER]: grant } : {}, body: { data: JSON.stringify(data), contentType: 'application/json', resource: 'responses' },
});
const askGrant = (env, token, source = SOURCE) => send(env, MANUAL_INPUT_GRANT_PATH, { token, body: { ...session, source } });
const setConfig = (made, values) => signedAdminRequest({ env: made.env, wallet: made.admin, action: 'set-config', body: { config: values } });
const reasonOf = (result) => [result.status, result.body.reason];
const storedText = (env) => JSON.stringify([env.GROUP_KV, env.CE_STORAGE_INDEX_KV].map((kv) => [...kv.values.entries()]));

test('a source is one https link, written one way', () => {
  assert.equal(readManualInputSource(SOURCE), SOURCE);
  for (const bad of ['', 'http://delve.town/post/1', 'https://user:[redacted-email]/post/1', 'https://delve.town/a b', 'https://DELVE.town/post/1',
    'at://did:plc:abc/town.delve.feed.post/1', `https://delve.town/${'a'.repeat(300)}`, 'https://delve.town/post/1\n', null, 7, { source: SOURCE }]) {
    assert.equal(readManualInputSource(bad), '', String(bad));
  }
  assert.deepEqual(readManualInputMark({ kind: 'agent' }), { marked: false, source: '' });
  assert.deepEqual(readManualInputMark({ manualInput: { source: SOURCE } }), { marked: true, source: SOURCE });
  for (const mark of [null, true, SOURCE, [], {}, { source: SOURCE, by: 'someone' }, { source: 'not a link' }]) {
    assert.deepEqual(readManualInputMark({ manualInput: mark }), { marked: true, source: '' }, JSON.stringify(mark));
  }
});

test('manual input is off unless a session’s admin turns it on', async () => {
  const off = await setup();
  const features = await send(off.env, '/capabilities', { method: 'GET' });
  assert.equal(features.body.features.includes(MANUAL_INPUT_FEATURE), true);
  const account = Wallet.createRandom();
  const token = await tokenOf(off.env, account);
  // Off, the Worker gives no grant, even to an admin, and stores no record that carries the mark.
  assert.deepEqual(reasonOf(await askGrant(off.env, off.adminToken)), [403, 'manual_input_off']);
  assert.deepEqual(reasonOf(await upload(off.env, token, entered(account))), [403, 'manual_input_off']);
  assert.equal(storedText(off.env).includes('/post/3'), false);
  // An answer without the mark is stored as it always was.
  const plainAnswer = await upload(off.env, token, entered(account, false));
  assert.equal(plainAnswer.status, 200, JSON.stringify(plainAnswer.body));

  // The setting takes true or false only, and shows in the session's public settings.
  assert.equal((await setConfig(off, { manualInputEnabled: 'yes' })).status, 400);
  assert.equal((await setConfig(off, { manualInputEnabled: true })).status, 200);
  const shown = await send(off.env, `/session-config?slug=${SLUG}`, { method: 'GET' });
  assert.equal(shown.body.config.manualInputEnabled, true, JSON.stringify(shown.body).slice(0, 300));
  // Turning it on signs no one out: the same sign-ins go on.
  assert.equal((await askGrant(off.env, off.adminToken)).status, 200);
  assert.deepEqual(reasonOf(await upload(off.env, token, entered(account))), [403, 'manual_input_grant_invalid']);
});

test('a marked record is stored only with an admin’s grant for its source', async () => {
  const made = await setup({ manualInputEnabled: true });
  const { env } = made;
  const account = Wallet.createRandom();
  const token = await tokenOf(env, account);

  // Only an admin is given a grant, and only for a source written as one https link.
  assert.deepEqual(reasonOf(await askGrant(env, token)), [403, 'manual_input_admin_required']);
  assert.deepEqual(reasonOf(await askGrant(env, made.adminToken, 'delve.town/post/1')), [400, 'manual_input_source_invalid']);
  const before = Math.floor(Date.now() / 1000);
  const granted = await askGrant(env, made.adminToken);
  assert.equal(granted.status, 200, JSON.stringify(granted.body));
  assert.equal(granted.cacheControl, 'no-store');
  assert.match(granted.body.grant, /^mi1\.0x[0-9a-f]{40}\.[0-9]+\.[A-Za-z0-9_-]{43}$/);
  assert.equal(granted.body.grant.includes(made.admin.address.toLowerCase()), true);
  assert.equal(granted.body.expiresAt >= before + MANUAL_INPUT_GRANT_TTL_SECONDS, true);
  const { grant } = granted.body;

  // Without a grant, with a made-up one, with one for another source, or with a mark that isn't one: refused.
  assert.deepEqual(reasonOf(await upload(env, token, entered(account))), [403, 'manual_input_grant_invalid']);
  assert.deepEqual(reasonOf(await upload(env, token, entered(account), 'mi1.nonsense')), [403, 'manual_input_grant_invalid']);
  const [version, admin, exp, mac] = grant.split('.');
  for (const forged of [
    [version, admin, Number(exp) + 60, mac].join('.'),
    [version, account.address.toLowerCase(), exp, mac].join('.'),
    [version, admin, exp, `${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`].join('.'),
  ]) {
    assert.deepEqual(reasonOf(await upload(env, token, entered(account), forged)), [403, 'manual_input_grant_invalid'], forged);
  }
  assert.deepEqual(reasonOf(await upload(env, token, entered(account, { source: OTHER_SOURCE }), grant)), [403, 'manual_input_grant_invalid']);
  assert.deepEqual(reasonOf(await upload(env, token, entered(account, { source: SOURCE, by: admin }), grant)), [400, 'manual_input_source_invalid']);
  assert.deepEqual(reasonOf(await upload(env, token, entered(account, 'by hand'), grant)), [400, 'manual_input_source_invalid']);
  // A grant stores nothing that doesn't say where it came from.
  const unmarked = await upload(env, token, entered(account, false), grant);
  assert.deepEqual(reasonOf(unmarked), [400, 'manual_input_unmarked'], JSON.stringify(unmarked.body));
  assert.equal(storedText(env).includes('/post/3'), false);

  // A bundle is held to the same rule, answer by answer: one unmarked answer, or two sources, and none is stored.
  const bundle = (...items) => ({ ...session, responder: account.address, responses: items.map(({ sessionSlug, sessionId, responder, ...item }) => item) });
  assert.deepEqual(reasonOf(await upload(env, token, bundle(entered(account), entered(account, false)), grant)), [400, 'manual_input_unmarked']);
  assert.deepEqual(reasonOf(await upload(env, token, bundle(entered(account), entered(account, false)))), [400, 'manual_input_unmarked']);
  assert.deepEqual(reasonOf(await upload(env, token, bundle(entered(account), entered(account, { source: OTHER_SOURCE })), grant)), [400, 'manual_input_source_invalid']);
  assert.deepEqual(reasonOf(await upload(env, token, bundle(entered(account)))), [403, 'manual_input_grant_invalid']);
  // A mark on the bundle itself covers its answers, and is held to the same grant and the same one source.
  const marked = (...items) => ({ ...bundle(...items), participant: { kind: 'agent', manualInput: { source: SOURCE } } });
  assert.deepEqual(reasonOf(await upload(env, token, marked(entered(account, false)))), [403, 'manual_input_grant_invalid']);
  assert.deepEqual(reasonOf(await upload(env, token, marked(entered(account, { source: OTHER_SOURCE })), grant)), [400, 'manual_input_source_invalid']);
  assert.equal(storedText(env).includes('/post/3'), false);

  // With the grant for its source it is stored, mark and all, as the account's own answer.
  const stored = await upload(env, token, entered(account), grant);
  assert.equal(stored.status, 200, JSON.stringify(stored.body));
  const read = await send(env, stored.body.storageRef.uri, { method: 'GET', token });
  assert.deepEqual((read.body.participant ?? JSON.parse(read.body.text ?? read.body.data ?? '{}').participant)?.manualInput, { source: SOURCE }, JSON.stringify(read.body).slice(0, 400));
  // The same grant enters another account's answers from the same post.
  const second = Wallet.createRandom();
  assert.equal((await upload(env, await tokenOf(env, second), entered(second, { source: SOURCE }, 'Disagree'), grant)).status, 200);
});

test('a grant ends with the setting and with the admin who asked for it', async () => {
  const coAdmin = Wallet.createRandom();
  const made = await setup({ manualInputEnabled: true });
  const { env } = made;
  assert.equal((await setConfig(made, { adminAddresses: [coAdmin.address] })).status, 200);
  const account = Wallet.createRandom();
  const token = await tokenOf(env, account);
  const coToken = await tokenOf(env, coAdmin);
  const fromCoAdmin = (await askGrant(env, coToken)).body.grant;
  assert.equal(typeof fromCoAdmin, 'string');
  assert.equal((await upload(env, token, entered(account), fromCoAdmin)).status, 200);

  // Taking the admin off the session ends what they granted, for whoever holds it.
  const fresh = (await askGrant(env, coToken)).body.grant;
  assert.equal((await setConfig(made, { adminAddresses: [] })).status, 200);
  const again = await tokenOf(env, account);
  assert.deepEqual(reasonOf(await upload(env, again, entered(account, { source: SOURCE }, 'Unsure'), fresh)), [403, 'manual_input_grant_invalid']);

  // Turning the setting off ends every grant at once.
  const adminToken = await tokenOf(env, made.admin);
  const last = (await askGrant(env, adminToken)).body.grant;
  assert.equal((await upload(env, again, entered(account, { source: SOURCE }, 'Unsure'), last)).status, 200);
  assert.equal((await setConfig(made, { manualInputEnabled: false })).status, 200);
  assert.deepEqual(reasonOf(await upload(env, again, entered(account, { source: SOURCE }, 'Disagree'), last)), [403, 'manual_input_off']);
});

test('a grant lasts fifteen minutes and is for one session', async () => {
  const env = { TOKEN_HMAC_SECRET: 'a secret for tests only' };
  const settings = { manualInputEnabled: true, sessionId: SESSION_ID, sessionModeProfile: config.sessionModeProfile };
  const admin = `0x${'ad'.repeat(20)}`;
  let now = 1_800_000_000_000;
  const deps = { now: () => now };
  const granted = await grantManualInput({ env, config: settings, slug: 'one', address: admin, isAdmin: true, body: { source: SOURCE }, deps });
  assert.equal(granted.status, 200, JSON.stringify(granted.body));
  assert.equal(granted.body.expiresAt, now / 1000 + MANUAL_INPUT_GRANT_TTL_SECONDS);
  const check = (overrides = {}) => checkManualInputUpload({
    env, config: settings, slug: 'one', deps, isAdmin: (address) => address === admin, payload: entered({ address: admin }),
    request: new Request('https://worker.example/storage/upload', { method: 'POST', headers: { [MANUAL_INPUT_GRANT_HEADER]: granted.body.grant } }),
    ...overrides,
  });
  assert.deepEqual(await check(), { ok: true, source: SOURCE, admin });
  now += (MANUAL_INPUT_GRANT_TTL_SECONDS - 1) * 1000;
  assert.equal((await check()).ok, true);
  // Another session, the same session after its ID or its access version changed, or another secret: refused.
  for (const overrides of [
    { slug: 'two' },
    { config: { ...settings, sessionId: `0x${'5f'.repeat(32)}` } },
    { config: { ...settings, authzEpoch: 1 } },
    { env: { TOKEN_HMAC_SECRET: 'another secret' } },
    { isAdmin: () => false },
  ]) {
    assert.equal((await check(overrides)).body?.reason, 'manual_input_grant_invalid', JSON.stringify(overrides));
  }
  assert.equal((await check({ env: {} })).body.reason, 'manual_input_unavailable');
  now += 1000;
  assert.equal((await check()).body.reason, 'manual_input_grant_invalid');
});
