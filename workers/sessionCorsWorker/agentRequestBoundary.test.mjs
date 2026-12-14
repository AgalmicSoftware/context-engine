import { sha256Hex } from './agent/runtimePrimitives.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { signToken } from './tokenSigning.js';
import { persistAuthTokenRecord } from './authTokenClaims.js';
import { buildAdminActionBodyHash, buildAdminActionTypedData } from './adminTypedData.mjs';
import { revokeAgentCredentialHash } from './agent/agentCredentials.mjs';
import { AGENT_ROUTES } from './agent/routes.mjs';

import { fixture, origin, sessionId, wallet } from './agentTestFixture.mjs';

test('removed/unknown routes and unsupported methods reject before config, credentials or state access', async () => {
  const f = fixture();
  for (const path of ['/api/agent/admin/default-session', '/session-wrapped', '/telegram/agent/api/questions', '/api/agent/unknown']) {
    for (const method of ['GET', 'POST', 'DELETE', 'OPTIONS']) assert.equal((await f.request(path, { method })).status, 404, `${method} ${path}`);
  }
  for (const path of Object.keys(AGENT_ROUTES).filter(path => !path.includes(':id'))) assert.equal((await f.request(path, { method: 'PATCH' })).status, 405, path);
  assert.equal(f.reads(), 0); assert.equal(f.writes.length, 0);
});

test('all documented preflights are free of agent state writes and reject an untrusted browser origin', async () => {
  const f = fixture();
  for (const [path, route] of Object.entries(AGENT_ROUTES).filter(([, value]) => value.cors)) {
    const response = await f.request(path, { method: 'OPTIONS', headers: { Origin: 'https://client.example', 'Access-Control-Request-Method': route.methods[0] } });
    assert.equal(response.status, 204, path);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://client.example');
    assert.equal((await f.request(path, { method: 'OPTIONS', headers: { Origin: 'https://foreign.example' } })).status, 403);
  }
  assert.deepEqual(f.writes, []);
});

test('a preflight is answered without reading its body: WebKit sends one with Content-Length: 0, an empty body', async () => {
  const f = fixture();
  for (const [path, route] of Object.entries(AGENT_ROUTES).filter(([, value]) => value.cors)) {
    const headers = { Origin: 'https://client.example', 'Access-Control-Request-Method': route.methods[0], 'Access-Control-Request-Headers': 'authorization,content-type' };
    const plain = await f.request(path, { method: 'OPTIONS', headers });
    const empty = await f.request(path, { method: 'OPTIONS', headers: { ...headers, 'Content-Length': '0' }, rawBody: new Uint8Array() });
    assert.equal(empty.status, 204, path);
    assert.deepEqual([...empty.headers], [...plain.headers], path);
    // Whatever a preflight's body holds, it is not read, so it cannot refuse the preflight.
    assert.equal((await f.request(path, { method: 'OPTIONS', headers, rawBody: 'not json' })).status, 204, path);
    // An origin the session does not allow is still refused.
    assert.equal((await f.request(path, { method: 'OPTIONS', headers: { ...headers, Origin: 'https://foreign.example' }, rawBody: new Uint8Array() })).status, 403, path);
  }
  assert.deepEqual(f.writes, []);
});

test('an empty body on a request is no body; a body that is not a JSON object is still refused', async () => {
  const f = fixture();
  const signedIn = async () => {
    const payload = { sub: wallet.address, slug: 'fixture', sessionId, authzEpoch: 1, scopes: { storage: true }, exp: Math.floor(Date.now() / 1000) + 3600, jti: crypto.randomUUID() };
    await persistAuthTokenRecord({ env: f.env, ...payload, ttlSeconds: 3600 });
    return signToken(payload, f.env.TOKEN_HMAC_SECRET);
  };
  const path = '/api/agent/credentials/delegate?sessionSlug=fixture';
  // Judged as the same request with `{}` is: a key for a signed-in person, a refusal for nobody.
  for (const rawBody of [new Uint8Array(), '{}']) {
    const made = await f.request(path, { method: 'POST', token: await signedIn(), rawBody, headers: { 'Content-Type': 'application/json' } });
    assert.equal(made.status, 200, await made.clone().text());
    assert.match((await made.json()).token, /^ceagt_/);
    const nobody = await f.request(path, { method: 'POST', rawBody, headers: { 'Content-Type': 'application/json' } });
    assert.equal(nobody.status, 401);
  }
  for (const rawBody of ['{"sessionSlug":', 'not json', '[]', 'null', '"text"', ' ']) {
    const refused = await f.request(path, { method: 'POST', token: await signedIn(), rawBody, headers: { 'Content-Type': 'application/json' } });
    assert.deepEqual([refused.status, (await refused.json()).reason], [400, 'invalid_json'], JSON.stringify(rawBody));
  }
});

test('scoped activity uses the credential principal and rejects cross-session, wrong-purpose and rotated tokens', async () => {
  const f = fixture(); const first = await f.credential();
  const ok = await f.request('/api/agent/actions?sessionSlug=fixture&telegramUserId=foreign', { token: first.token });
  assert.equal(ok.status, 200, await ok.clone().text());
  assert.equal((await f.request('/api/agent/actions?sessionSlug=foreign', { token: first.token })).status, 400);
  assert.equal((await f.request('/api/agent/question-queue', { token: first.token })).status, 403);
  assert.equal((await f.request('/api/agent/agent-only/statements', { token: first.token })).status, 403);
  const second = await f.credential();
  assert.equal((await f.request('/api/agent/actions', { token: first.token })).status, 401);
  assert.equal((await f.request('/api/agent/actions', { token: second.token })).status, 200);
  f.config.sessionModeProfile.surfaces.agentHttp = false;
  assert.equal((await f.request('/api/agent/actions', { token: second.token })).status, 403);
});

test('operator issuance verifies signed action and creates a fresh session-bound service credential', async () => {
  const f = fixture();
  const body = { httpMethod: 'POST', action: 'credentials/service', slug: 'fixture', sessionSlug: 'fixture', address: wallet.address,
    label: 'Fixture service', scopes: ['read_questions', 'session_login'], nonce: 'fixture-nonce', audience: origin,
    expiration: Math.floor(Date.now() / 1000) + 120 };
  body.bodyHash = buildAdminActionBodyHash(body);
  const typed = buildAdminActionTypedData(body);
  body.signature = await wallet.signTypedData(typed.domain, { AdminAction: typed.types.AdminAction }, typed.message);
  const response = await f.request('/api/agent/credentials/service', { method: 'POST', body });
  assert.equal(response.status, 200, await response.clone().text());
  const result = await response.json(); assert.match(result.token, /^ceagt_/);
  const credential = [...f.records.values()].map(value => { try { return JSON.parse(value); } catch { return null; } }).find(value => value?.type === 'agent_credential');
  assert.equal(credential.sessionId, sessionId); assert.equal(credential.sessionWorkerOrigin, origin);
  assert.equal(credential.authzEpoch, 1); assert.equal(credential.credentialKind, 'service');
  assert.ok([...f.records.keys()].every(key => key.startsWith(`ce-agent:${sessionId}:`)));
  assert.ok(![...f.records.values()].some(value => value.includes(result.token)));
  const tampered = await f.request('/api/agent/credentials/service', { method: 'POST', body: { ...body, scopes: ['agent_autofill'] } });
  assert.equal(tampered.status, 400);
});

test('ordinary health remains private and independent of optional agent state', async () => {
  const f = fixture(); delete f.env.AGENT_MANAGED_ROOT_SECRET;
  assert.equal((await f.request('/health')).status, 401);
  const payload = { sub: wallet.address, slug: 'fixture', sessionId, authzEpoch: 1, scopes: { storage: true }, exp: Math.floor(Date.now() / 1000) + 300, jti: 'fixture-participant-jti' };
  await persistAuthTokenRecord({ env: f.env, ...payload, ttlSeconds: 300 });
  const token = await signToken(payload, f.env.TOKEN_HMAC_SECRET);
  f.config.sessionModeProfile.surfaces.agentHttp = false;
  assert.equal((await f.request('/health', { token })).status, 200);
});

test('short-lived source exchanges internally, and source revocation invalidates the browser token and participant health', async () => {
  const f = fixture(); const source = await f.credential();
  const key = `ce-agent:${sessionId}:agent:credential:v2:${source.tokenHash}`;
  const record = JSON.parse(f.records.get(key)); record.expiresAt = new Date(Date.now() + 120_000).toISOString(); f.records.set(key, JSON.stringify(record));
  const response = await f.request('/api/agent/client-login/exchange', { method: 'POST', body: { token: source.token, sessionSlug: 'fixture' } });
  assert.equal(response.status, 200, await response.clone().text());
  const exchange = await response.json();
  assert.ok(Date.parse(exchange.workerCredential.expiresAt) <= Date.parse(record.expiresAt));
  assert.ok(Date.parse(exchange.agentCredential.expiresAt) <= Date.parse(record.expiresAt));
  assert.equal((await f.request('/health', { token: exchange.workerCredential.token })).status, 200);
  assert.equal((await f.request('/api/agent/actions', { token: exchange.agentCredential.token })).status, 200);
  await revokeAgentCredentialHash({ env: f.agentEnv, tokenHash: source.tokenHash });
  assert.equal((await f.request('/health', { token: exchange.workerCredential.token })).status, 401);
  assert.equal((await f.request('/api/agent/actions', { token: exchange.agentCredential.token })).status, 401);
});

test('member exchange binds to current participant JTI, prevents replay and denies ordinary agent routes', async () => {
  const f = fixture();
  const payload = { sub: wallet.address, slug: 'fixture', sessionId, authzEpoch: 1, scopes: { storage: true }, exp: Math.floor(Date.now() / 1000) + 300, jti: 'fixture-member-jti' };
  await persistAuthTokenRecord({ env: f.env, ...payload, ttlSeconds: 300 });
  const token = await signToken(payload, f.env.TOKEN_HMAC_SECRET);
  const response = await f.request('/api/agent/wrapped/member-exchange', { method: 'POST', token, body: { sessionSlug: 'fixture' } });
  assert.equal(response.status, 200, await response.clone().text());
  const member = await response.json();
  assert.deepEqual(member.scopes, ['agent_autofill']);
  assert.equal((await f.request('/api/agent/actions', { token: member.token })).status, 403);
  assert.equal((await f.request('/api/agent/client-login/exchange', { method: 'POST', token: member.token, body: { sessionSlug: 'fixture' } })).status, 403);
  assert.equal((await f.request('/api/agent/wrapped/member-exchange', { method: 'POST', token, body: { sessionSlug: 'fixture' } })).status, 409);
  f.records.delete(`authToken:fixture:${wallet.address.toLowerCase()}:${payload.jti}`);
  assert.equal((await f.request('/api/agent/agent-only/statements', { token: member.token })).status, 401);
});

test('invite onboarding has one concurrent winner and independent journals for two invites in one session', async () => {
  const f = fixture(); const journal = f.withCoordinator();
  const inviteToken = 'fixture-invite-one-opaque-value';
  const secondToken = 'fixture-invite-two-opaque-value';
  f.config.agentHttp.invites = [{ tokenHash: await sha256Hex(inviteToken) }, { tokenHash: await sha256Hex(secondToken) }];
  const body = { sessionSlug: 'fixture', inviteToken };
  const responses = await Promise.all(Array.from({ length: 5 }, () => f.request('/api/agent/invite/onboard', { method: 'POST', body })));
  assert.equal(responses.filter(response => response.status === 200).length, 1, await Promise.all(responses.map(response => response.clone().text())));
  assert.ok(responses.filter(response => response.status !== 200).every(response => response.status === 409));
  const second = await f.request('/api/agent/invite/onboard', { method: 'POST', body: { ...body, inviteToken: secondToken } });
  assert.equal(second.status, 200, await second.clone().text());
  const keys = [...journal.durable.keys()].filter(key => key.startsWith(`ce-agent-invite:${sessionId}:`));
  assert.equal(keys.length, 2); assert.ok(keys.every(key => journal.durable.get(key).phase === 'redeemed'));
  assert.ok(!JSON.stringify([...journal.durable]).includes(inviteToken));
  assert.ok(![...f.records.keys()].some(key => key.includes('agent:invite-redemption:v1:')));
});

test('missing invite coordinator fails closed and finalization uncertainty retains the reservation', async () => {
  const f = fixture(); const inviteToken = 'fixture-invite-three-opaque-value';
  f.config.agentHttp.invites = [{ tokenHash: await sha256Hex(inviteToken) }];
  const body = { sessionSlug: 'fixture', inviteToken };
  assert.equal((await f.request('/api/agent/invite/onboard', { method: 'POST', body })).status, 503);
  assert.equal(f.writes.length, 0);
  const journal = f.withCoordinator(); const binding = f.env.CE_SESSION_COORDINATOR;
  f.env.CE_SESSION_COORDINATOR = { ...binding, get: value => {
    const stub = binding.get(value);
    return { fetch: (url, init) => url.endsWith('/finalize') ? Promise.reject(new Error('Fixture lost acknowledgement')) : stub.fetch(url, init) };
  } };
  assert.equal((await f.request('/api/agent/invite/onboard', { method: 'POST', body })).status, 503);
  const records = [...journal.durable].filter(([key]) => key.startsWith('ce-agent-invite:'));
  assert.equal(records.length, 1); assert.equal(records[0][1].phase, 'pending');
  assert.equal((await f.request('/api/agent/invite/onboard', { method: 'POST', body })).status, 409);
});

test('hosted proposals, reads, drafts and explicit submission stay inside the Session Worker', async () => {
  const f = fixture(); f.withCoordinator();
  f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none' } };
  f.config.agentHttp.managedAccountSubmitAllowed = true;
  f.config.agentHttp.asyncSubmitEnabled = true;
  f.env.AGENT_RESPONSE_QUEUE = { send: async () => { assert.fail('Hosted submissions must use receipts directly'); } };
  const agent = await f.credential({ scopes: ['read_questions', 'draft_answers', 'pose_questions'] });
  const created = await f.request('/api/agent/questions/create', { method: 'POST', token: agent.token,
    body: { questions: [{ prompt: 'Should the fixture use a shared garden?', questionType: 'binary' }] } });
  assert.equal(created.status, 200, await created.clone().text());
  const createBody = await created.json();
  const read = await f.request('/api/agent/questions', { token: agent.token });
  assert.equal(read.status, 200, await read.clone().text());
  const questions = (await read.json()).questions;
  assert.equal(questions.length, 1, JSON.stringify(createBody));
  const questionId = questions[0].questionId;
  const body = { preferences: [{ questionId, value: 'Agree' }] };
  const draft = await f.request('/api/agent/preferences', { method: 'POST', token: agent.token, body });
  assert.equal(draft.status, 200, await draft.clone().text());
  assert.equal([...f.records.keys()].filter(key => key.startsWith('ce-storage:fixture:responses:')).length, 0);
  const submitBody = { ...body, submit: true, humanApproved: true };
  const submitted = await f.request('/api/agent/preferences', { method: 'POST', token: agent.token, body: submitBody });
  assert.equal(submitted.status, 200, await submitted.clone().text());
  const result = await submitted.json(); assert.equal(result.submitted.length, 1);
  const repeat = await f.request('/api/agent/preferences', { method: 'POST', token: agent.token, body: submitBody });
  assert.equal(repeat.status, 200, await repeat.clone().text());
  assert.equal([...f.records.keys()].filter(key => key.startsWith('ce-storage:fixture:responses:')).length, 1);
});

test('retired Telegram fields in a request cannot change whose draft is saved', async () => {
  const f = fixture(); f.withCoordinator(); f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none' } };
  const agent = await f.credential({ scopes: ['read_questions', 'draft_answers', 'pose_questions'] });
  const created = await f.request('/api/agent/questions/create', { method: 'POST', token: agent.token,
    body: { questions: [{ prompt: 'Should the fixture keep a shared garden?', questionType: 'binary' }] } });
  assert.equal(created.status, 200, await created.clone().text());
  const [{ questionId }] = (await created.json()).created;
  const draft = await f.request('/api/agent/preferences?telegramUserId=foreign&chatId=foreign&groupChatId=foreign', { method: 'POST', token: agent.token, body: {
    telegramUserId: 'foreign', userId: 'foreign', chatId: 'foreign', groupChatId: 'foreign', telegram: { id: 'foreign' }, adapterMetadata: { id: 'foreign' },
    preferences: [{ questionId, value: 'Agree' }] } });
  assert.equal(draft.status, 200, await draft.clone().text());
  assert.equal((await draft.json()).drafts.length, 1);
  const draftKeys = [...f.records.keys()].filter(key => key.includes(questionId) && key.includes('fixture-agent'));
  assert.ok(draftKeys.length > 0, 'the draft belongs to the credential principal');
  assert.equal([...f.records].flat().join('\n').includes('foreign'), false);
});

test('a question on the session hidden list leaves the Agent list, and no answer to it goes through', async () => {
  const f = fixture(); f.withCoordinator(); f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none' } };
  const agent = await f.credential({ scopes: ['read_questions', 'draft_answers', 'pose_questions'] });
  const created = await f.request('/api/agent/questions/create', { method: 'POST', token: agent.token,
    body: { questions: [{ prompt: 'Should the fixture keep this one?', questionType: 'binary' }, { prompt: 'Should the fixture hide that one?', questionType: 'binary' }] } });
  assert.equal(created.status, 200, await created.clone().text());
  const list = async () => (await (await f.request('/api/agent/questions', { token: agent.token })).json()).questions.map(({ questionId }) => questionId);
  const [kept, hidden] = (await created.json()).created.map(({ questionId }) => questionId);
  assert.deepEqual((await list()).sort(), [kept, hidden].sort());
  f.config.BLOCKED_QUESTION_IDS = [` ${hidden.toUpperCase()} `];
  assert.deepEqual(await list(), [kept]);
  const answered = await f.request('/api/agent/preferences', { method: 'POST', token: agent.token, body: { preferences: [{ questionId: hidden, value: 'Agree' }] } });
  assert.equal(answered.status, 200, await answered.clone().text());
  const body = await answered.json();
  assert.equal((body.drafts || []).length, 0, JSON.stringify(body));
});

test('question pages are bounded, complete and bound to the current caller and question snapshot', async () => {
  const f = fixture(); f.withCoordinator(); f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none' } };
  const agent = await f.credential({ scopes: ['read_questions', 'pose_questions'] });
  const create = await f.request('/api/agent/questions/create', { method: 'POST', token: agent.token, body: {
    questions: ['one', 'two', 'three'].map(label => ({ prompt: `Fixture ${label}?`, questionType: 'binary' })) } });
  assert.equal(create.status, 200, await create.clone().text());
  const seen = new Set(); let cursor = '';
  for (let i = 0; i < 3; i++) {
    const response = await f.request(`/api/agent/questions?limit=1&cursor=${encodeURIComponent(cursor)}`, { token: agent.token });
    assert.equal(response.status, 200, await response.clone().text());
    const page = await response.json(); assert.equal(page.questions.length, 1); assert.equal(page.total, 3);
    seen.add(page.questions[0].questionId); cursor = page.nextCursor;
    if (i === 0) {
      const other = await f.credential({ principal: 'other-agent' });
      assert.equal((await f.request(`/api/agent/questions?cursor=${encodeURIComponent(cursor)}`, { token: other.token })).status, 400);
      assert.equal((await f.request(`/api/agent/questions?cursor=${encodeURIComponent(cursor)}x`, { token: agent.token })).status, 400);
    }
  }
  assert.equal(seen.size, 3); assert.equal(cursor, '');
});

test('shared operator result caches recheck exposure for every authorized principal', async () => {
  const f = fixture(); f.withCoordinator(); f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } };
  const agent = await f.credential();
  const body = { httpMethod: 'POST', action: 'result-view-cache', slug: 'fixture', sessionSlug: 'fixture', address: wallet.address,
    nonce: crypto.randomUUID(), audience: origin, expiration: Math.floor(Date.now() / 1000) + 120,
    viewType: 'summary', dataVersionKey: 'fixture-version', value: { text: 'Fixture summary' } };
  body.bodyHash = buildAdminActionBodyHash(body);
  const typed = buildAdminActionTypedData(body);
  body.signature = await wallet.signTypedData(typed.domain, { AdminAction: typed.types.AdminAction }, typed.message);
  const saved = await f.request('/api/agent/result-view-cache', { method: 'POST', body });
  assert.equal(saved.status, 200, await saved.clone().text());
  const path = '/api/agent/result-view-cache?viewType=summary&dataVersionKey=fixture-version';
  const warm = await f.request(path, { token: agent.token });
  assert.equal(warm.status, 200, await warm.clone().text()); assert.equal((await warm.json()).cached, true);
  const other = await f.credential({ principal: 'other-agent' });
  assert.equal((await (await f.request(path, { token: other.token })).json()).cached, true);
  f.config.resultsExposure = { aggregateResultsEnabled: false };
  assert.equal((await f.request(path, { token: agent.token })).status, 403);
  assert.equal((await f.request('/api/agent/results?demo=true', { token: agent.token })).status, 403);
});

test('a private session serves an agent only if its rule admits the account behind it', async () => {
  const f = fixture(); const { token } = await f.credential();
  const rule = (conditions) => {
    f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'role_gate', encryption: 'none', accessConditions: { match: 'any', conditions } } };
  };
  const actions = async () => { const response = await f.request('/api/agent/actions', { token }); return [response.status, (await response.json()).reason]; };
  rule([{ kind: 'worker_role', role: 'admin' }, { kind: 'worker_group', groupIds: ['salon'] }]);
  assert.equal((await actions())[0], 200); // the account is the session's admin
  f.config.adminAddress = `0x${'cc'.repeat(20)}`;
  // Membership can't be read on this Worker, so the agent is refused, not let in.
  assert.deepEqual(await actions(), [503, 'private_session_unavailable']);
  // Session meta carries no content, so it answers anyone.
  assert.equal((await f.request('/api/agent/session-meta?sessionSlug=fixture')).status, 200);
});

test('a private session mints no sign-in from an agent key whose account its rule does not admit', async () => {
  const f = fixture(); const { token } = await f.credential();
  const exchange = async () => {
    const response = await f.request('/api/agent/client-login/exchange', { method: 'POST', body: { token, sessionSlug: 'fixture' } });
    return [response.status, (await response.json()).reason];
  };
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'role_gate', encryption: 'none',
    accessConditions: { match: 'any', conditions: [{ kind: 'worker_role', role: 'admin' }, { kind: 'worker_group', groupIds: ['salon'] }] } } };
  assert.equal((await exchange())[0], 200); // the account is the session's admin
  f.config.adminAddress = `0x${'cc'.repeat(20)}`;
  assert.deepEqual(await exchange(), [503, 'private_session_unavailable']);
});
