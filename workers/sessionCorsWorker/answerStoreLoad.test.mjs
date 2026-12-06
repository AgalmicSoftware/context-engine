import assert from 'node:assert/strict';
import test from 'node:test';

import { Wallet } from 'ethers';
import { fixture as agentFixture, wallet as hostWallet, sessionId as agentSessionId } from './agentTestFixture.mjs';
import { signToken } from './tokenSigning.js';
import { persistAuthTokenRecord } from './authTokenClaims.js';
import { issueAgentCredential } from './agent/agentCredentials.mjs';
import {
  APP_ORIGIN, WORKER_ORIGIN, SESSION_ID, SLUG, createSessionEnv, fetchWorker, login, makeRequest, readJson, uploadJson, withoutNonceLimit,
} from './sessionWorkerRuntimeFixture.mjs';
import { sha256Hex } from '../shared/deployHelperCore.mjs';

// What a session's answers cost in each format, counted in this process: calls
// on the session's one coordinator object, the storage rows Cloudflare bills
// it for, and KV operations. The default size runs with every test run and
// holds the budgets below. The sizes the format was built for:
//   CE_LOAD_PEOPLE=3000 CE_LOAD_READERS=200 CE_LOAD_KV_PEOPLE=300 \
//     node --test workers/sessionCorsWorker/answerStoreLoad.test.mjs
// This counts work; it cannot show Cloudflare's own latency, queueing or limits.
const PEOPLE = Number(process.env.CE_LOAD_PEOPLE) || 30;
const KV_PEOPLE = Number(process.env.CE_LOAD_KV_PEOPLE) || PEOPLE;
const READERS = Number(process.env.CE_LOAD_READERS) || 10;
const QUESTIONS = 40;
const WAVE = 100;
// The groups an event sorts people into; each person joins two to four before answering.
const GROUPS = ['Agents', 'People', 'Region', 'Age'];
const groupsConfig = {
  groupCreationPolicy: 'participants',
  workerGroupsBootstrap: { version: 2, state: 'fresh_empty', bootstrapId: 'b0'.repeat(32) },
  workerAuthority: { version: 1, participantScopes: ['storage', 'groups'], anonymousScopes: ['ai'] },
};
const session = { sessionId: SESSION_ID, sessionSlug: SLUG };

const run = async ({ answerStore, people, readers }) => {
  const sessionObject = `memory:${await sha256Hex(`session-config:${SLUG}`)}`;
  const created = createSessionEnv({ configOverrides: { answerStore, ...groupsConfig } });
  const { env } = created;
  const count = { sessionCalls: 0, answerCalls: 0, groupCalls: 0, sessionMs: 0, kvReads: 0, kvWrites: 0, kvLists: 0, groupKvOps: 0, groupKvWrites: 0, groupKvLists: 0, requests: 0 };
  const groupObjects = new Set();
  const get = env.CE_SESSION_COORDINATOR.get;
  env.CE_SESSION_COORDINATOR.get = (id) => {
    const stub = get(id);
    if (id !== sessionObject) {
      return { fetch: (input, init) => {
        if (new URL(input instanceof Request ? input.url : input).pathname.startsWith('/worker-groups/')) {
          count.groupCalls += 1;
          groupObjects.add(id);
        }
        return stub.fetch(input, init);
      } };
    }
    return { fetch: async (input, init) => {
      count.sessionCalls += 1;
      if (new URL(input instanceof Request ? input.url : input).pathname.startsWith('/worker-groups/')) count.groupCalls += 1;
      // The rest are the session's settings and backup marks, which follow the clock, not the answers.
      if (new URL(input instanceof Request ? input.url : input).pathname.startsWith('/session-config/answers/')) count.answerCalls += 1;
      const started = performance.now();
      try { return await stub.fetch(input, init); } finally { count.sessionMs += performance.now() - started; }
    } };
  };
  // Everyone here signs in from one place within minutes, which the sign-in limit is there to stop.
  withoutNonceLimit(env);
  const kv = env.CE_STORAGE_INDEX_KV;
  for (const [method, field] of [['get', 'kvReads'], ['put', 'kvWrites'], ['delete', 'kvWrites'], ['list', 'kvLists']]) {
    const original = kv[method].bind(kv);
    kv[method] = (...args) => {
      count[field] += method === 'get' && Array.isArray(args[0]) ? args[0].length : 1;
      return original(...args);
    };
  }
  // KV takes one write a second to one key, so a key every join rewrites would cap the join rate.
  const groupKeyWrites = new Map();
  for (const method of ['get', 'put', 'delete', 'list']) {
    const original = env.GROUP_KV[method].bind(env.GROUP_KV);
    env.GROUP_KV[method] = (...args) => {
      count.groupKvOps += 1;
      if (method === 'list') count.groupKvLists += 1;
      if (method === 'put' || method === 'delete') {
        count.groupKvWrites += 1;
        groupKeyWrites.set(args[0], (groupKeyWrites.get(args[0]) || 0) + 1);
      }
      return original(...args);
    };
  }
  const groupRows = () => [...groupObjects].reduce((sum, id) => {
    const rows = created.storages.get(id)?.rows;
    return { read: sum.read + (rows?.read || 0), written: sum.written + (rows?.written || 0) };
  }, { read: 0, written: 0 });
  const groups = (path, { token, body, method = 'POST' } = {}) => {
    const headers = new Headers({ Origin: APP_ORIGIN });
    if (token) { headers.set('Authorization', `Bearer ${token}`); headers.set('X-Group-Slug', SLUG); }
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    return fetchWorker(new Request(`${WORKER_ORIGIN}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env).then(readJson);
  };
  const call = async (path, options) => {
    count.requests += 1;
    return readJson(await fetchWorker(makeRequest(path, options), env));
  };
  const adminToken = await login({ env, wallet: created.admin });
  const questionIds = Array.from({ length: QUESTIONS }, (_, index) => `q-${index}`);
  for (const id of questionIds) {
    assert.equal((await uploadJson({ env, token: adminToken, resource: 'questions', data: { id, type: 'binary', prompt: `Statement ${id}`, ...session } })).status, 200);
  }
  const groupIds = [];
  for (const label of GROUPS) {
    const made = await groups('/groups/create', { token: adminToken, body: { sessionId: SESSION_ID, group: { label } } });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    groupIds.push(made.body.group.groupId);
  }
  const storage = () => created.storages.get(sessionObject);
  const measure = async (work) => {
    const before = { ...count, read: storage().rows.read, written: storage().rows.written, group: groupRows() };
    const started = performance.now();
    await work();
    const spent = { ms: performance.now() - started, rowsRead: storage().rows.read - before.read, rowsWritten: storage().rows.written - before.written,
      groupRowsRead: groupRows().read - before.group.read, groupRowsWritten: groupRows().written - before.group.written };
    for (const key of Object.keys(count)) spent[key] = count[key] - before[key];
    return spent;
  };

  // Each reader keeps up with the answers: a first whole list, then only what is newer where the format can say.
  const following = Array.from({ length: readers }, () => ({ cursor: '', seen: 0 }));
  const follow = async (reader) => {
    for (;;) {
      const page = await call(`/storage/list?resource=responses&limit=500${reader.cursor ? `&cursor=${encodeURIComponent(reader.cursor)}` : ''}`);
      assert.equal(page.status, 200, JSON.stringify(page.body));
      reader.seen += page.body.items.length;
      if (!page.body.listComplete) { reader.cursor = page.body.cursor; continue; }
      // KV has no position to resume from: its reader lists everything again.
      if (page.body.resumeCursor) reader.cursor = page.body.resumeCursor;
      else { reader.cursor = ''; reader.total = reader.seen; reader.seen = 0; }
      return;
    }
  };
  const total = (reader) => (reader.cursor ? reader.seen : reader.total);

  let failed = 0;
  let joinsFailed = 0;
  let joinCount = 0;
  const writes = { ms: 0, rowsRead: 0, rowsWritten: 0, groupRowsRead: 0, groupRowsWritten: 0, sessionCalls: 0, answerCalls: 0, groupCalls: 0, sessionMs: 0,
    kvReads: 0, kvWrites: 0, kvLists: 0, groupKvOps: 0, groupKvWrites: 0, groupKvLists: 0, requests: 0 };
  const follows = { ...writes };
  const joins = { ...writes };
  let lastToken = '';
  const add = (sum, spent) => { for (const key of Object.keys(sum)) sum[key] += spent[key]; };
  // The first person answers alone, as a Worker that has already served the session's questions would find them.
  for (let first = 0; first < people; first += first ? WAVE : 1) {
    const tokens = [];
    for (let person = first; person < Math.min(people, first + (first ? WAVE : 1)); person += 1) {
      tokens.push(await login({ env, wallet: new Wallet(`0x${(person + 1).toString(16).padStart(64, '0')}`) }));
    }
    // Each person joins two to four groups, then answers.
    add(joins, await measure(() => Promise.all(tokens.flatMap((token, at) => groupIds.slice(0, 2 + ((first + at) % 3)).map(async (groupId) => {
      joinCount += 1;
      const joined = await groups('/groups/join', { token, body: { sessionId: SESSION_ID, groupId } });
      if (joined.status !== 200) joinsFailed += 1;
    })))));
    lastToken = tokens.at(-1);
    add(writes, await measure(() => Promise.all(tokens.flatMap((token) => questionIds.map(async (questionID) => {
      const stored = await uploadJson({ env, token, resource: 'responses', data: { questionID, answer: { value: 'Agree', encrypted: false }, ...session } });
      if (stored.status !== 200) failed += 1;
    })))));
    add(follows, await measure(() => Promise.all(following.map(follow))));
  }
  const answers = people * QUESTIONS;
  assert.equal(failed, 0);
  for (const reader of following) assert.equal(total(reader), answers);

  // Nothing new: what one more look costs every reader.
  const idle = await measure(() => Promise.all(following.map(follow)));
  // One reader new to the session reads every answer whole.
  let read = 0;
  const whole = await measure(async () => {
    let cursor = '';
    for (;;) {
      const page = await call(`/storage/list?resource=responses&limit=500${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
      const ids = page.body.items.map((item) => item.storageRef.id);
      for (let at = 0; at < ids.length; at += 100) {
        const batch = await call('/storage/read-batch', { method: 'POST', body: { ids: ids.slice(at, at + 100) } });
        read += batch.body.items.filter((item) => item.status === 200).length;
      }
      if (page.body.listComplete) break;
      cursor = page.body.cursor;
    }
  });
  assert.equal(read, answers);
  assert.equal(joinsFailed, 0);
  // A results page filtered by a group reads that group's members: the largest one, whole.
  // The list carries a version once the last join is two minutes old.
  const realNow = Date.now;
  Date.now = () => realNow() + 120_000;
  let members = 0;
  let version = '';
  const membersRead = await measure(async () => {
    let cursor = '';
    do {
      const page = await groups(`/groups/members?sessionId=${SESSION_ID}&groupId=${groupIds[0]}&limit=250${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { token: lastToken, method: 'GET' });
      assert.equal(page.status, 200, JSON.stringify(page.body).slice(0, 300));
      members += page.body.members.length;
      version = page.body.version;
      count.requests += 1;
      cursor = page.body.nextCursor || '';
    } while (cursor);
  });
  // The page's next refresh, with no one having joined or left since.
  const membersUnchanged = await measure(async () => {
    const page = await groups(`/groups/members?sessionId=${SESSION_ID}&groupId=${groupIds[0]}&limit=250&known=${encodeURIComponent(version)}`, { token: lastToken, method: 'GET' });
    assert.deepEqual([page.status, page.body.unchanged, page.body.members], [200, true, []], JSON.stringify(page.body).slice(0, 300));
    count.requests += 1;
  });
  Date.now = realNow;
  const per = (spent, by) => Object.fromEntries(Object.entries(spent).map(([key, value]) => [key, Math.round((value / by) * 1000) / 1000]));
  return { format: answerStore || 'kv', people, readers, answers,
    answersPerSecondHere: Math.round(answers / (writes.ms / 1000)),
    perAnswerStored: per(writes, answers),
    followingPerReader: per(follows, readers),
    idleLookPerReader: per(idle, readers),
    wholeReadPerAnswer: per(whole, answers),
    joins: joinCount,
    perGroupJoin: per(joins, joinCount),
    groupMembersRead: { members, ...per(membersRead, 1) },
    groupMembersUnchanged: per(membersUnchanged, 1),
    mostWritesToOneGroupKvKey: Math.max(0, ...groupKeyWrites.values()),
    wholeRead: { requests: whole.requests, answerCalls: whole.answerCalls } };
};

test('a coordinator-format session stores and serves answers within its budget', { timeout: 3_600_000 }, async () => {
  const report = await run({ answerStore: 'coordinator-v1', people: PEOPLE, readers: READERS });
  console.info(`answer-store-load ${JSON.stringify(report)}`);
  const stored = report.perAnswerStored;
  // One call on the session's object and three rows an answer; nothing of an answer in KV.
  assert.ok(stored.answerCalls <= 1.1, JSON.stringify(stored));
  assert.ok(stored.rowsWritten >= 3 && stored.rowsWritten <= 3 + stored.sessionCalls - stored.answerCalls, JSON.stringify(stored));
  assert.ok(stored.rowsRead <= 2.1 + 2 * (stored.sessionCalls - stored.answerCalls), JSON.stringify(stored));
  assert.equal(stored.kvWrites, 0);
  // A look that finds nothing new: one request, one call, no answer row.
  assert.deepEqual([report.idleLookPerReader.requests, report.idleLookPerReader.answerCalls], [1, 1]);
  assert.ok(report.idleLookPerReader.rowsRead <= 4 * (report.idleLookPerReader.sessionCalls - 1), JSON.stringify(report.idleLookPerReader));
  // Following every answer reads each row about once per reader.
  assert.ok(report.followingPerReader.rowsRead <= report.answers * 1.01 + 50, JSON.stringify(report.followingPerReader));
  // A whole read: two rows an answer, one call a request, and no KV read.
  assert.ok(report.wholeReadPerAnswer.rowsRead <= 2.05, JSON.stringify(report.wholeReadPerAnswer));
  assert.equal(report.wholeReadPerAnswer.kvReads, 0);
  assert.equal(report.wholeRead.answerCalls, report.wholeRead.requests);
});

test('a KV session’s answers cost what they did: two KV writes each, and no call on the session’s object', { timeout: 3_600_000 }, async () => {
  const report = await run({ answerStore: undefined, people: KV_PEOPLE, readers: Math.min(READERS, 10) });
  console.info(`answer-store-load ${JSON.stringify(report)}`);
  assert.deepEqual([report.perAnswerStored.kvWrites, report.perAnswerStored.answerCalls, report.wholeRead.answerCalls], [2, 0, 0]);
  // Four KV reads an answer for a whole read: its list entry's row and its payload, each read twice.
  assert.ok(report.wholeReadPerAnswer.kvReads >= 2, JSON.stringify(report.wholeReadPerAnswer));
});

// Agent HTTP as it is today, in either format: each answer is journalled on the session's coordinator and copied
// for the agent in the session's group KV before it is stored. This measures that, so the route's limit is a number.
test('Agent HTTP: what one submitted answer costs before it is stored', async () => {
  const AGENTS = 20;
  const ASKED = 30;
  const f = agentFixture();
  f.withCoordinator();
  f.env.CE_STORAGE_INDEX_KV = f.env.GROUP_KV;
  f.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: { gate: 'public', encryption: 'none' } };
  f.config.agentHttp.managedAccountSubmitAllowed = true;
  const calls = {};
  const coordinator = f.env.CE_SESSION_COORDINATOR;
  f.env.CE_SESSION_COORDINATOR = { idFromName: (name) => name, get: (id) => ({ fetch: (url, init) => {
    const path = new URL(url instanceof Request ? url.url : url).pathname.replace(/^\/session-config/, '');
    // Receipts and rate counts have an object per person; everything else is the session's one object.
    const where = /^\/(upload-receipts|auth-state)\//.test(path) ? 'perPerson' : 'session';
    calls[where] = (calls[where] || 0) + 1;
    calls[`${where} ${path}`] = (calls[`${where} ${path}`] || 0) + 1;
    return coordinator.get(id).fetch(url, init);
  } }) };
  const ok = async (path, options) => {
    const response = await f.request(path, options);
    assert.equal(response.status, 200, `${path}: ${await response.clone().text()}`);
    return response.json();
  };
  const claims = { sub: hostWallet.address, slug: 'fixture', sessionId: agentSessionId, authzEpoch: 1, scopes: { storage: true },
    exp: Math.floor(Date.now() / 1000) + 3600, jti: crypto.randomUUID() };
  await persistAuthTokenRecord({ env: f.env, ...claims, ttlSeconds: 3600 });
  const hostToken = await signToken(claims, f.env.TOKEN_HMAC_SECRET);
  for (let index = 1; index <= ASKED; index += 1) {
    await ok('/storage/upload', { method: 'POST', token: hostToken,
      headers: { origin: 'https://client.example', 'x-session-slug': 'fixture', 'content-type': 'application/json' },
      body: { data: { id: `0x${index.toString(16).padStart(64, '0')}`, type: 'binary', prompt: `Statement ${index}`, sessionSlug: 'fixture' },
        contentType: 'application/json', resource: 'questions' } });
  }
  const agents = [];
  for (let person = 0; person < AGENTS; person += 1) {
    const issued = await issueAgentCredential({ env: f.agentEnv, principal: { principalId: `load-agent-${person}`, kind: 'user', adapter: 'http' },
      sessionSlug: 'fixture', accountAddress: `0x${(person + 1).toString(16).padStart(40, '0')}`, scopes: ['read_questions', 'draft_answers'], credentialKind: 'user' });
    assert.equal(issued.ok, true, JSON.stringify(issued));
    agents.push(issued);
  }
  const { questions } = await ok('/api/agent/questions', { token: agents[0].token });
  assert.ok(questions.length > 0);
  for (const key of Object.keys(calls)) delete calls[key];
  const kvWritesBefore = f.writes.length;
  const started = performance.now();
  for (const agent of agents) {
    const body = await ok('/api/agent/preferences', { method: 'POST', token: agent.token, body: {
      preferences: questions.map((question) => ({ questionId: question.questionId, value: 'Agree' })), submit: true, humanApproved: true } });
    assert.equal(body.submittedCount, questions.length);
  }
  const answers = AGENTS * questions.length;
  const kvWrites = f.writes.slice(kvWritesBefore);
  const per = (value) => Math.round((value / answers) * 100) / 100;
  const report = { route: 'agent-http', agents: AGENTS, answers, msPerAnswerHere: per(performance.now() - started),
    perAnswer: { sessionObjectCalls: per(calls.session || 0), perPersonObjectCalls: per(calls.perPerson || 0), kvWrites: per(kvWrites.length),
      kvWritesForTheAgentsCopy: per(kvWrites.filter((key) => key.startsWith('ce-agent:')).length),
      kvWritesForTheAnswer: per(kvWrites.filter((key) => key.startsWith('ce-storage')).length) },
    sessionObjectCallsByPath: Object.fromEntries(Object.entries(calls).filter(([key]) => key.startsWith('session ')).map(([key, value]) => [key.slice(8), per(value)])) };
  console.info(`answer-store-load ${JSON.stringify(report)}`);
  // The measured floor today; the answer's own two KV writes are the smaller part.
  assert.ok(report.perAnswer.sessionObjectCalls >= 2, JSON.stringify(report));
  assert.ok(report.perAnswer.kvWritesForTheAgentsCopy >= report.perAnswer.kvWritesForTheAnswer, JSON.stringify(report));
});
