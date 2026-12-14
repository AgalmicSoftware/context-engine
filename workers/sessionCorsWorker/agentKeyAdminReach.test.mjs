import test from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { fixture, origin, sessionId, wallet } from './agentTestFixture.mjs';
import { signToken } from './tokenSigning.js';
import { persistAuthTokenRecord } from './authTokenClaims.js';
import { buildAdminActionBodyHash, buildAdminActionTypedData } from './adminTypedData.mjs';
import { loadAgentCredential } from './agent/agentCredentials.mjs';
import { createAgentEnvironment } from './agent/authority.mjs';
import { createAgentServices } from './agent/services.mjs';

// A key made from a person's sign-in acts as that person, never as their admin role. The creator's key and a
// co-admin's key get what a member's key gets, and nothing the admin list gives. The fixture's wallet is the creator.
const coAdmin = Wallet.createRandom();
const admins = { creator: wallet.address, coAdmin: coAdmin.address };

const jsonOk = async (response, status = 200) => {
  assert.equal(response.status, status, await response.clone().text());
  return response.json();
};
async function signIn(f, address) {
  const payload = { sub: address, slug: 'fixture', sessionId, authzEpoch: 1, scopes: { storage: true },
    exp: Math.floor(Date.now() / 1000) + 3600, jti: crypto.randomUUID() };
  await persistAuthTokenRecord({ env: f.env, ...payload, ttlSeconds: 3600 });
  return signToken(payload, f.env.TOKEN_HMAC_SECRET);
}
const makeKey = async (f, address) => f.request('/api/agent/credentials/delegate', { method: 'POST', token: await signIn(f, address), body: {} });
const keyFor = async (f, address) => (await jsonOk(await makeKey(f, address))).token;
// An admin's signed request, as the session's operator sends one.
async function signed(f, path, body) {
  const input = { ...body, httpMethod: 'POST', action: path.slice('/api/agent/'.length), slug: 'fixture', sessionSlug: 'fixture',
    address: wallet.address, nonce: crypto.randomUUID(), audience: origin, expiration: Math.floor(Date.now() / 1000) + 120 };
  input.bodyHash = buildAdminActionBodyHash(input);
  const typed = buildAdminActionTypedData(input);
  input.signature = await wallet.signTypedData(typed.domain, { AdminAction: typed.types.AdminAction }, typed.message);
  return f.request(path, { method: 'POST', body: input });
}
// A hosted session with a co-admin and one question its creator stored. `operator` is a credential the Worker
// issued for the creator's account, not a key made from a sign-in, so it keeps the creator's reach: each test
// shows it still gets what the keys don't.
async function session({ storage = {}, signInRule } = {}) {
  const f = fixture(); f.withCoordinator(); f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.adminAddresses = [coAdmin.address];
  f.config.agentHttp.managedAccountSubmitAllowed = true;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none', ...storage } };
  if (signInRule) f.config.workerAuthority.loginGate = { conditions: signInRule };
  const data = { id: `0x${'1'.padStart(64, '0')}`, type: 'binary', prompt: 'Should the square get trees?', sessionSlug: 'fixture' };
  await jsonOk(await f.request('/storage/upload', { method: 'POST', token: await signIn(f, wallet.address),
    headers: { origin: 'https://client.example', 'x-session-slug': 'fixture', 'content-type': 'application/json' },
    body: { data, contentType: 'application/json', resource: 'questions' } }));
  const operator = await f.credential();
  const sees = async token => (await f.request('/api/agent/questions', { token }).then(response => response.text())).includes('the square get trees');
  return { f, operator, sees };
}

test("an admin's key still reads questions, drafts and submits answers as its person", async () => {
  const { f } = await session();
  for (const [who, address] of Object.entries(admins)) {
    const key = await jsonOk(await makeKey(f, address));
    assert.equal(key.submitAnswers, true, who);
    const [question] = (await jsonOk(await f.request('/api/agent/questions', { token: key.token }))).questions;
    const sent = await jsonOk(await f.request('/api/agent/preferences', { method: 'POST', token: key.token,
      body: { preferences: [{ questionId: question.questionId, value: 'Agree' }], submit: true, humanApproved: true } }));
    assert.equal(sent.submittedCount, 1, who);
    // It mints no website sign-in, and opens none of the agent API's admin routes.
    assert.equal((await f.request('/api/agent/client-login/exchange', { method: 'POST', body: { token: key.token, sessionSlug: 'fixture' } })).status, 403, who);
    for (const path of ['/api/agent/admin/metrics', '/api/agent/admin/agent-only/config', '/api/agent/admin/agent-only/export?view=answers&format=jsonl']) {
      assert.equal((await f.request(path, { token: key.token })).status, 403, `${who} ${path}`);
    }
  }
  const answers = [...f.records].filter(([name]) => name.startsWith('ce-storage-payload:'))
    .map(([, value]) => JSON.parse(Buffer.from(JSON.parse(value).payloadBase64url, 'base64url').toString())).filter(payload => payload.questionID);
  assert.deepEqual(answers.map(answer => answer.responder).sort(), Object.values(admins).sort());
});

// What each person's key gets, by who holds it: another member's key first, then the admins'.
async function byPerson(outcome) {
  const outcomes = {};
  for (const [who, address] of Object.entries({ member: Wallet.createRandom().address, ...admins })) outcomes[who] = await outcome(address);
  return outcomes;
}
const asMember = value => ({ member: value, creator: value, coAdmin: value });

test("an admin's key reads no one else's answers, even through the results cache an operator built", async () => {
  const { f, operator } = await session();
  f.config.sessionModeProfile.results = { visibility: 'participant_aggregate' };
  const answerer = await keyFor(f, Wallet.createRandom().address);
  const [question] = (await jsonOk(await f.request('/api/agent/questions', { token: answerer }))).questions;
  await jsonOk(await f.request('/api/agent/preferences', { method: 'POST', token: answerer,
    body: { preferences: [{ questionId: question.questionId, value: 'Agree' }], submit: true, humanApproved: true } }));
  // Prose built from every answer, shared only with readers who can read every answer themselves.
  await jsonOk(await signed(f, '/api/agent/result-view-cache', { viewType: 'consensus', dataVersionKey: 'v1', value: { label: 'Built from every answer' } }));
  const path = '/api/agent/result-view-cache?viewType=consensus&dataVersionKey=v1';
  const cached = async token => (await jsonOk(await f.request(path, { token }))).cached;
  assert.equal(await cached(operator.token), true);
  assert.deepEqual(await byPerson(async address => cached(await keyFor(f, address))), asMember(false));
});

test("an admin's key reads nothing the session keeps for its admins", async () => {
  const { f, operator, sees } = await session({ storage: { gate: 'role_gate' } });
  assert.equal(await sees(operator.token), true);
  assert.deepEqual(await byPerson(async address => sees(await keyFor(f, address))), asMember(false));
});

// Whether a person can make a key, and if so whether it reads the session's question.
const keyOutcome = (f, sees) => async address => {
  const response = await makeKey(f, address);
  const body = await response.json();
  return response.ok ? `key; ${await sees(body.token) ? 'reads' : 'cannot read'} the question` : `${response.status} ${body.reason}`;
};

test('the admin role alone lets no key into a private session', async () => {
  const { f, operator, sees } = await session({ storage: {
    accessConditions: { match: 'any', conditions: [{ kind: 'worker_role', role: 'admin' }, { kind: 'worker_group', groupIds: ['circle'] }] } } });
  assert.equal(await sees(operator.token), true);
  // Group membership can't be read on this fixture, so a member is refused as unavailable; an admin is refused alike.
  assert.deepEqual(await byPerson(keyOutcome(f, sees)), asMember('503 private_session_unavailable'));
});

test("an admin's key passes the session's sign-in rule only as a member would", async () => {
  const { f, operator, sees } = await session({ signInRule: [{ kind: 'worker_group', groupId: 'circle' }] });
  assert.equal(await sees(operator.token), true);
  assert.deepEqual(await byPerson(keyOutcome(f, sees)), asMember('403 agent_membership_denied'));
  // Nor does the Wrapped member key, the other key a person's sign-in makes.
  assert.deepEqual(await byPerson(async address => {
    const response = await f.request('/api/agent/wrapped/member-exchange', { method: 'POST', token: await signIn(f, address), body: {} });
    return `${response.status} ${(await response.json()).reason}`;
  }), asMember('403 agent_membership_denied'));
});

test("services set up outside the request boundary still treat a person's key as its account", async () => {
  const { f } = await session();
  const { record } = await loadAgentCredential({ env: f.agentEnv, token: await keyFor(f, wallet.address), now: new Date().toISOString() });
  // As the submit queue does: the context names the key, and no route has marked it.
  const agentEnv = createAgentEnvironment({ env: f.env, config: f.config, revision: 1, slug: 'fixture', origin });
  const ctx = agentEnv.AGENT_CONTEXT;
  Object.assign(ctx, { auth: { ok: true, authMode: 'agent_credential', delegation: record, address: record.accountAddress }, address: record.accountAddress });
  const services = createAgentServices({ env: f.env, agentEnv, deps: {
    readCurrentSessionConfig: async () => ({ config: f.config, revision: 1 }), validateAdmin: async () => true,
    computeScopesForLogin: async ({ agentKey }) => (agentKey ? { storage: true } : { storage: true, admin: true }) } });
  assert.equal((await services.admin()).ok, false);
  assert.deepEqual(ctx.scopes, { storage: true });
});
