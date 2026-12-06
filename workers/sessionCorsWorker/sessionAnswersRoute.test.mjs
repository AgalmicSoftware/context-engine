// POST /storage/answers through the Worker's real entry: on unless the
// session turns it off, and a page holds exactly the answers its reader
// could already list and read, in both answer formats.
import assert from 'node:assert/strict';
import test from 'node:test';

import { Wallet } from 'ethers';
import { workerGroupJoinStatement } from '../../shared/workerGroupJoin.mjs';
import {
  SESSION_ANSWERS_FEATURE, SESSION_ANSWERS_PAGE, SESSION_ANSWERS_PAGE_BYTES, SESSION_ANSWERS_QUESTIONS, SESSION_ANSWERS_SCAN_LISTS, sessionAnswersPage,
} from './sessionAnswersRoute.js';
import { formatWorkerGroupReadInvite, workerGroupReadStatement } from '../../shared/workerGroupJoin.mjs';
import { APP_ORIGIN, WORKER_ORIGIN } from './sessionWorkerRuntimeFixture.mjs';
import {
  SESSION_ID, SLUG, createSessionEnv, fetchWorker, login, makeRequest, readJson, signedAdminRequest, uploadJson, withoutNonceLimit,
} from './sessionWorkerRuntimeFixture.mjs';

const FORMATS = [['kv', { answerStore: undefined }], ['coordinator', { answerStore: 'coordinator-v1' }]];
const session = { sessionId: SESSION_ID, sessionSlug: SLUG };
const answer = (questionID, value = 'Agree') => ({ questionID, answer: { value, encrypted: false }, ...session });
const visibilityOf = (visibility) => (config) => ({
  sessionModeProfile: { ...config.sessionModeProfile, results: { visibility, exposure: { aggregateResultsEnabled: true, minGroupSize: 2 } } },
});

const setup = async (format, { on = true, overrides = () => ({}), questions = 2 } = {}) => {
  const calls = [];
  const base = createSessionEnv({ configOverrides: format }).config;
  const created = createSessionEnv({
    // `on: null` stores no choice, as a session saved before the setting existed.
    configOverrides: { ...format, ...(on === null ? {} : { answersPull: on }), ...overrides(base) },
    onCoordinatorFetch: (request) => calls.push(new URL(request.url).pathname),
  });
  const env = withoutNonceLimit(created.env);
  const adminToken = await login({ env, wallet: created.admin });
  for (let index = 0; index < questions; index += 1) {
    const stored = await uploadJson({ env, token: adminToken, resource: 'questions', data: { id: `q-${index}`, type: 'binary', prompt: `Statement ${index}`, ...session } });
    assert.equal(stored.status, 200, JSON.stringify(stored.body));
  }
  const post = (path, body, token) => fetchWorker(makeRequest(path, { method: 'POST', body, token }), env).then(readJson);
  const get = (path, token) => fetchWorker(makeRequest(path, { token }), env).then(readJson);
  const person = async () => {
    const wallet = Wallet.createRandom();
    const token = await login({ env, wallet });
    return { wallet, token, address: wallet.address.toLowerCase(),
      answer: async (questionID, value) => {
        const stored = await uploadJson({ env, token, resource: 'responses', data: answer(questionID, value) });
        assert.equal(stored.status, 200, JSON.stringify(stored.body));
        return stored.body.id;
      } };
  };
  // Every page, followed by its cursor.
  const pull = async (token, limit = 100, questionIds = undefined) => {
    const items = [];
    for (let cursor = '', pages = 0; pages < 50; pages += 1) {
      const page = await post('/storage/answers', { limit, ...(cursor ? { cursor } : {}), ...(questionIds ? { questionIds } : {}) }, token);
      assert.equal(page.status, 200, JSON.stringify(page.body));
      items.push(...page.body.items);
      if (page.body.listComplete) return { items, last: page.body, pages: pages + 1 };
      cursor = page.body.cursor;
      assert.ok(cursor, 'an unfinished page gives a cursor');
    }
    throw new Error('The pages never ended.');
  };
  // What the same reader gets from the list and the batch read, the two routes a page is made of.
  const listedAndRead = async (token) => {
    const listed = await get('/storage/list?resource=responses&limit=500', token);
    if (listed.status !== 200) return { status: listed.status, reason: listed.body.reason, ids: [] };
    const ids = listed.body.items.filter((item) => item.storageRef?.id && !item.hidden).map((item) => item.storageRef.id);
    if (!ids.length) return { status: 200, ids: [] };
    const batch = await post('/storage/read-batch', { ids }, token);
    assert.equal(batch.status, 200, JSON.stringify(batch.body));
    return { status: 200, ids: batch.body.items.filter((item) => item.status === 200).map((item) => item.id).sort() };
  };
  return { ...created, env, calls, adminToken, post, get, person, pull, listedAndRead };
};
const readable = (items) => items.filter((item) => item.status === 200).map((item) => item.id).sort();

test('answers as data are on unless a session turns them off, and an older setting value is refused', async () => {
  for (const [name, format] of FORMATS) {
    const s = await setup(format, { on: false });
    const one = await s.person();
    await one.answer('q-0');
    for (const token of [one.token, s.adminToken]) {
      const refused = await s.post('/storage/answers', {}, token);
      assert.equal(refused.status, 403, name);
      assert.equal(refused.body.reason, 'answers_pull_off', name);
      assert.equal(JSON.stringify(refused.body).includes(one.address), false);
    }
    const capabilities = await s.get('/capabilities');
    assert.ok(capabilities.body.features.includes(SESSION_ANSWERS_FEATURE), name);

    const save = (answersPull, on = s) => signedAdminRequest({ env: on.env, wallet: on.admin, action: 'set-config', body: { config: {
      ...on.config,
      sessionModeProfile: { ...on.config.sessionModeProfile, preset: 'custom', export: { scope: 'all_session' },
        results: { ...on.config.sessionModeProfile.results, exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } } },
      answersPull,
    } } });
    const bad = await save('yes');
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
    assert.match(bad.body.error, /answersPull must be true or false/);
    const saved = await save(true);
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    const shown = await s.get(`/session-config?slug=${SLUG}`);
    assert.equal(shown.body.config.answersPull, true, name);
    // The change ended earlier sign-ins.
    const page = await s.post('/storage/answers', {}, await login({ env: s.env, wallet: one.wallet }));
    assert.equal(page.status, 200, JSON.stringify(page.body));
    assert.equal(page.body.items.length, 1);

    // A save that leaves the choice out keeps a stored no: it must not fall back to on.
    const closed = await setup(format, { on: false });
    const { answersPull: _left, ...withoutChoice } = closed.config;
    const kept = await save(undefined, { ...closed, config: withoutChoice });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    const still = await closed.post('/storage/answers', {}, await login({ env: closed.env, wallet: closed.admin }));
    assert.deepEqual([still.status, still.body.reason], [403, 'answers_pull_off'], name);

    // A session that never chose, as one stored before the setting existed, has it on.
    const unset = await setup(format, { on: null });
    assert.equal('answersPull' in unset.config, false, name);
    const two = await unset.person();
    await two.answer('q-0');
    const open = await unset.post('/storage/answers', {}, two.token);
    assert.equal(open.status, 200, JSON.stringify(open.body));
    assert.equal(open.body.items.length, 1);
  }
});

test('a page gives each answer’s record, its author as the list names them, and pages on by cursor', async () => {
  for (const [name, format] of FORMATS) {
    const s = await setup(format);
    const people = [await s.person(), await s.person(), await s.person()];
    const ids = [];
    for (const [index, one] of people.entries()) {
      ids.push(await one.answer('q-0', index ? 'Disagree' : 'Agree'), await one.answer('q-1'));
    }
    const reader = await s.person();
    const whole = await s.pull(reader.token);
    assert.deepEqual(readable(whole.items), [...ids].sort(), name);
    assert.equal(whole.pages, 1);
    const first = whole.items.find((item) => item.id === ids[0]);
    assert.equal(first.participant, people[0].address);
    assert.equal(JSON.parse(first.text).answer.value, 'Agree');
    assert.equal(JSON.parse(first.text).questionID, 'q-0');
    assert.ok(first.createdAt);
    assert.deepEqual(whole.last.leftOut, { optedOut: 0, withoutAuthor: 0 });

    // The same answers two at a time, each once.
    const paged = await s.pull(reader.token, 2);
    assert.ok(paged.pages >= 3, name);
    assert.deepEqual(paged.items.map((item) => item.id).sort(), [...ids].sort(), name);

    // A finished list on a coordinator session says where to ask from next time.
    if (name === 'coordinator') {
      assert.equal(typeof whole.last.resumeCursor, 'string');
      const later = await people[0].answer('q-1', 'Unsure');
      const since = await s.post('/storage/answers', { cursor: whole.last.resumeCursor }, reader.token);
      assert.deepEqual(since.body.items.map((item) => item.id), [later]);
      const nothing = await s.post('/storage/answers', { cursor: since.body.resumeCursor }, reader.token);
      assert.deepEqual(nothing.body.items, []);
      assert.equal(nothing.body.listComplete, true);
    } else {
      assert.equal(whole.last.resumeCursor, undefined);
    }

    for (const body of [{ limit: 0 }, { limit: SESSION_ANSWERS_PAGE.max + 1 }, { limit: 1.5 }, { limit: '10' }, { cursor: 7 }, []]) {
      assert.equal((await s.post('/storage/answers', body, reader.token)).status, 400, JSON.stringify(body));
    }
    assert.equal((await fetchWorker(makeRequest('/storage/answers', { token: reader.token }), s.env)).status, 404, 'GET is not offered');
  }
});

test('under every results visibility a page holds exactly what the reader may already list and read', async () => {
  // Whether someone who is neither the author nor an admin reads other people's answers.
  const others = {
    public_full_if_storage_public: true, session_member_full: true,
    participant_aggregate: false, session_member_aggregate: false, private_admin: false, public: false, sbt_gated: false,
  };
  for (const [name, format] of FORMATS) {
    for (const [visibility, seesOthers] of Object.entries(others)) {
      const at = `${name} ${visibility}`;
      const s = await setup(format, { overrides: visibilityOf(visibility) });
      const one = await s.person();
      const two = await s.person();
      const mine = [await one.answer('q-0'), await one.answer('q-1')];
      const theirs = [await two.answer('q-0', 'Disagree')];
      const bystander = await s.person();

      for (const [who, token] of [['author', one.token], ['bystander', bystander.token], ['admin', s.adminToken]]) {
        const page = await s.pull(token);
        const already = await s.listedAndRead(token);
        assert.deepEqual(readable(page.items), already.ids, `${at} ${who}`);
        // Nothing unreadable is described either: no row for an answer the list would not give.
        assert.deepEqual(page.items.map((item) => item.id).sort(), already.ids, `${at} ${who}`);
      }
      assert.deepEqual(readable((await s.pull(s.adminToken)).items), [...mine, ...theirs].sort(), at);
      assert.deepEqual(readable((await s.pull(one.token)).items), (seesOthers ? [...mine, ...theirs] : mine).sort(), at);
      const seen = await s.pull(bystander.token);
      assert.deepEqual(readable(seen.items), seesOthers ? [...mine, ...theirs].sort() : [], at);
      if (!seesOthers) assert.equal(JSON.stringify(seen.items).includes(one.address), false, at);
    }
  }
});

test('nobody signed out reads a page, whatever the session shows', async () => {
  for (const [name, format] of FORMATS) {
    const s = await setup(format);
    const one = await s.person();
    await one.answer('q-0');
    const response = await fetchWorker(makeRequest('/storage/answers', { method: 'POST', body: {} }), s.env);
    assert.notEqual(response.status, 200, name);
    assert.equal((await response.text()).includes(one.address), false, name);
  }
});

const GROUP = 'salon';
const privateSession = (visibility) => () => {
  const payloadAccessControl = {
    gate: 'role_gate', encryption: 'worker_envelope',
    accessConditions: { match: 'any', conditions: [{ kind: 'worker_role', role: 'admin' }, { kind: 'worker_group', groupIds: [GROUP] }] },
  };
  return {
    workerGroupsBootstrap: { version: 2, state: 'fresh_empty', bootstrapId: 'b0'.repeat(32) },
    workerAuthority: { version: 1, participantScopes: ['storage', 'groups'], anonymousScopes: [] },
    sessionModeProfile: {
      profileVersion: 1, preset: 'custom', authority: { mode: 'worker_canonical' }, evm: { registryChainId: null },
      storage: { backend: 'cloudflare', payloadAccessControl },
      identity: { default: 'passkey', enabled: ['passkey'] }, authorization: { mechanisms: ['worker_roles'] },
      encryption: { mode: 'worker_envelope', keyProvider: 'worker_secret' },
      surfaces: { web: true, telegram: false, miniApp: false, agentHttp: false, mcp: false, ceCc: false },
      results: { visibility, exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } },
      export: { scope: 'admin_raw' },
    },
    storageProfile: {
      type: 'session_storage_profile', version: 'session-storage-profile-v1', backend: 'cloudflare', sessionOwned: true,
      resources: { docsContext: 'active', questions: 'active', surveys: 'active', responses: 'active' },
      payloadAccessControl,
    },
  };
};

test('in a session limited to a group, only its members and admins read a page', async () => {
  for (const [name, format] of FORMATS) {
    for (const [visibility, membersSeeAll] of [['session_member_full', true], ['session_member_aggregate', false]]) {
      const at = `${name} ${visibility}`;
      const s = await setup(format, { overrides: privateSession(visibility), questions: 0 });
      s.env.CE_STORAGE_ENVELOPE_KEK = 'synthetic-private-session-kek';
      const key = new Wallet(`0x${'11'.repeat(32)}`);
      const made = await signedAdminRequest({ env: s.env, wallet: s.admin, action: 'groups/create',
        body: { group: { groupId: GROUP, label: 'Salon', joinMode: 'group_password', memberVisibility: 'session' } } });
      assert.equal(made.status, 200, JSON.stringify(made.body));
      const groupId = made.body.group.groupId;
      assert.equal((await signedAdminRequest({ env: s.env, wallet: s.admin, action: 'groups/password/set', body: { groupId, signer: key.address } })).status, 200);
      const member = async () => {
        const one = await s.person();
        const proof = await key.signMessage(workerGroupJoinStatement({ sessionId: SESSION_ID, groupId, address: one.wallet.address }));
        const joined = await s.post('/groups/join', { sessionId: SESSION_ID, groupId, proof }, one.token);
        assert.equal(joined.status, 200, JSON.stringify(joined.body));
        // A sign-in after joining carries the membership.
        return { ...one, token: await login({ env: s.env, wallet: one.wallet }) };
      };
      const asked = await uploadJson({ env: s.env, token: s.adminToken, resource: 'questions', data: { id: 'q-0', type: 'binary', prompt: 'Statement 0', ...session } });
      assert.equal(asked.status, 200, JSON.stringify(asked.body));
      const one = await member();
      const two = await member();
      const stored = await uploadJson({ env: s.env, token: one.token, resource: 'responses', data: answer('q-0') });
      assert.equal(stored.status, 200, JSON.stringify(stored.body));
      const id = stored.body.id;

      const outsider = await s.person();
      const refused = await s.post('/storage/answers', {}, outsider.token);
      const listRefused = await s.get('/storage/list?resource=responses&limit=100', outsider.token);
      assert.notEqual(refused.status, 200, at);
      assert.equal(refused.status, listRefused.status, at);
      assert.equal(JSON.stringify(refused.body).includes(one.address), false, at);
      // The group's read invite opens reads to someone signed out; it never opens a page, signed in or not.
      const invite = formatWorkerGroupReadInvite({ groupId, proof: await key.signMessage(workerGroupReadStatement({ sessionId: SESSION_ID, groupId })) });
      for (const token of [outsider.token, '']) {
        const headers = new Headers({ Origin: APP_ORIGIN, 'X-Session-Slug': SLUG, 'X-CE-Group-Invite': invite, 'Content-Type': 'application/json' });
        if (token) { headers.set('Authorization', `Bearer ${token}`); headers.set('X-Group-Slug', SLUG); }
        const invited = await fetchWorker(new Request(`${WORKER_ORIGIN}/storage/answers`, { method: 'POST', headers, body: '{}' }), s.env);
        assert.notEqual(invited.status, 200, `${at} invite ${token ? 'signed in' : 'signed out'}`);
        assert.equal((await invited.text()).includes(id), false, at);
      }

      assert.deepEqual(readable((await s.pull(s.adminToken)).items), [id], at);
      assert.deepEqual(readable((await s.pull(one.token)).items), [id], at);
      const fellow = await s.pull(two.token);
      assert.deepEqual(readable(fellow.items), membersSeeAll ? [id] : [], at);
      assert.deepEqual(fellow.items.map((item) => item.id).sort(), (await s.listedAndRead(two.token)).ids, at);
      // Limited to a question, each reader gets the same rows of it and no more.
      assert.deepEqual(readable((await s.pull(one.token, 100, ['q-0'])).items), [id], at);
      assert.deepEqual(readable((await s.pull(two.token, 100, ['q-0'])).items), membersSeeAll ? [id] : [], at);
      assert.deepEqual((await s.pull(s.adminToken, 100, ['q-other'])).items, [], at);
      assert.notEqual((await s.post('/storage/answers', { questionIds: ['q-0'] }, outsider.token)).status, 200, at);
    }
  }
});

test('someone who keeps their answers from the Session Agent is left out of other people’s pages', async () => {
  for (const [name, format] of FORMATS) {
    const s = await setup(format);
    const one = await s.person();
    const two = await s.person();
    const kept = await two.answer('q-0');
    const withheld = await one.answer('q-0');
    assert.equal((await s.post('/session-agent/opt-out', { optedOut: true }, one.token)).status, 200);

    const seen = await s.pull(two.token);
    assert.deepEqual(seen.items.map((item) => item.id), [kept], name);
    assert.deepEqual(seen.last.leftOut, { optedOut: 1, withoutAuthor: 0 }, name);
    assert.equal(JSON.stringify(seen.items).includes(one.address), false, name);
    // Their own page still holds their own answer; an admin's page leaves it out as well.
    assert.deepEqual(readable((await s.pull(one.token)).items), [kept, withheld].sort(), name);
    assert.deepEqual(readable((await s.pull(s.adminToken)).items), [kept], name);

    assert.equal((await s.post('/session-agent/opt-out', { optedOut: false }, one.token)).status, 200);
    assert.deepEqual(readable((await s.pull(two.token)).items), [kept, withheld].sort(), name);
  }
});

test('a page of a coordinator session costs a fixed, small number of coordinator calls', async () => {
  const s = await setup(FORMATS[1][1]);
  // One person may save ten answers here, so twelve people save 120.
  for (let who = 0; who < 12; who += 1) {
    const one = await s.person();
    for (let index = 0; index < 10; index += 1) await one.answer(`q-${index % 2}`, index % 3 ? 'Agree' : 'Disagree');
  }
  const reader = await s.person();
  s.calls.length = 0;
  const page = await s.post('/storage/answers', { limit: 120 }, reader.token);
  assert.equal(page.status, 200, JSON.stringify(page.body));
  assert.equal(readable(page.body.items).length, 120);
  const answers = s.calls.filter((path) => path.startsWith('/session-config/answers/'));
  // One list, then one read for each 100 answers.
  assert.deepEqual(answers, ['/session-config/answers/list', '/session-config/answers/read', '/session-config/answers/read']);
  assert.equal(s.calls.filter((path) => path === '/session-config/session-agent/list').length, 1);
});

// The page function on its own, with a list and reads that answer as told.
const stubPage = ({ items, texts, optOuts = { ok: true, body: { addresses: [] } } }) => {
  const batches = [];
  const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  return { batches, run: (body = {}) => sessionAnswersPage({
    request: new Request('https://worker.example/storage/answers', { method: 'POST', body: JSON.stringify(body) }),
    config: { answersPull: true }, address: `0x${'9'.repeat(40)}`, baseHeaders: {}, json,
    list: async () => json({ items, cursor: null, listComplete: true }),
    readBatch: async (ids) => { batches.push(ids); return json({ items: ids.map((id) => ({ id, status: 200, text: texts(id) })) }); },
    readOptOuts: async () => optOuts,
  }).then(readJson) };
};
const listed = (count) => Array.from({ length: count }, (_, index) => ({
  storageRef: { id: `id-${index}` }, metadata: { responder: `0x${String(index).padStart(40, '0')}`, createdAt: '2026-01-01T00:00:00.000Z' },
}));

test('a page stops reading once it holds its bound of text, and says which answers to read alone', async () => {
  const big = 'x'.repeat(SESSION_ANSWERS_PAGE_BYTES / 4);
  const page = stubPage({ items: listed(250), texts: () => big });
  const { status, body } = await page.run({ limit: 500 });
  assert.equal(status, 200);
  // Four records fill the page: the rest of that batch and every later one are not carried.
  assert.equal(page.batches.length, 1);
  assert.deepEqual(body.items.map((item) => item.status), [...Array(4).fill(200), ...Array(246).fill(413)]);
  assert.equal(body.items.filter((item) => item.text).length, 4);
  assert.match(body.items[4].error, /read this answer on its own/);
  assert.equal(body.items[249].id, 'id-249');
});

test('a page gives no rows when who opted out cannot be read', async () => {
  for (const optOuts of [null, { ok: false }, { ok: true, body: {} }]) {
    const page = stubPage({ items: listed(3), texts: () => '{}', optOuts });
    const { status, body } = await page.run();
    assert.equal(status, 503);
    assert.equal(body.items, undefined);
    assert.deepEqual(page.batches, []);
  }
});

test('questionIds narrows a page to those questions, for each reader exactly as the whole page would', async () => {
  for (const [name, format] of FORMATS) {
    for (const [visibility, seesOthers] of [['public_full_if_storage_public', true], ['participant_aggregate', false]]) {
      const at = `${name} ${visibility}`;
      const s = await setup(format, { overrides: visibilityOf(visibility), questions: 3 });
      const people = [await s.person(), await s.person(), await s.person()];
      const byQuestion = { 'q-0': [], 'q-1': [], 'q-2': [] };
      const owner = new Map();
      for (const one of people) {
        for (const question of Object.keys(byQuestion)) {
          const id = await one.answer(question);
          byQuestion[question].push(id);
          owner.set(id, one.address);
        }
      }
      const idsOf = (questions, address) => questions.flatMap((question) => byQuestion[question]).filter((id) => !address || owner.get(id) === address).sort();
      const reader = people[0];

      for (const questions of [['q-1'], ['q-0', 'q-2'], ['Q-1 '.trim()]]) {
        const wanted = questions.map((question) => question.toLowerCase());
        // One row a call, so every page boundary is crossed: each row once, and only the wanted questions'.
        for (const limit of [1, 2, 100]) {
          const pulled = await s.pull(reader.token, limit, questions);
          assert.deepEqual(pulled.items.map((item) => item.id).sort(), idsOf(wanted, seesOthers ? '' : reader.address), `${at} ${questions} ${limit}`);
          assert.ok(pulled.items.every((item) => wanted.includes(JSON.parse(item.text).questionID)), at);
        }
        assert.deepEqual(readable((await s.pull(s.adminToken, 100, questions)).items), idsOf(wanted), at);
      }
      // Narrowed and whole agree: the wanted rows are the whole page's rows of those questions.
      const whole = await s.pull(reader.token);
      const narrowed = await s.pull(reader.token, 100, ['q-2']);
      assert.deepEqual(narrowed.items, whole.items.filter((item) => JSON.parse(item.text).questionID === 'q-2'), at);
      assert.deepEqual((await s.pull(reader.token, 100, ['no-such-question'])).items, [], at);

      if (name === 'coordinator') {
        // Resume gives only what was stored since, of the wanted questions.
        assert.equal(typeof narrowed.last.resumeCursor, 'string');
        const other = await people[1].answer('q-1', 'Unsure');
        const later = await people[0].answer('q-2', 'Unsure');
        const since = await s.post('/storage/answers', { cursor: narrowed.last.resumeCursor, questionIds: ['q-2'] }, reader.token);
        assert.deepEqual(since.body.items.map((item) => item.id), [later], at);
        assert.equal(JSON.stringify(since.body).includes(other), false, at);
      }
      // Someone who opted out is left out of a narrowed page too.
      assert.equal((await s.post('/session-agent/opt-out', { optedOut: true }, people[2].token)).status, 200);
      const without = await s.pull(s.adminToken, 100, ['q-0']);
      assert.equal(without.items.some((item) => item.participant === people[2].address), false, at);
      assert.equal(without.last.leftOut.optedOut, 1, at);

      for (const questionIds of [[], 'q-0', [7], [''], ['x'.repeat(201)], Array.from({ length: SESSION_ANSWERS_QUESTIONS + 1 }, (_, index) => `q-${index}`)]) {
        assert.equal((await s.post('/storage/answers', { questionIds }, reader.token)).status, 400, JSON.stringify(questionIds).slice(0, 40));
      }
    }
  }
});

test('a narrowed page reads no other question’s record, and a coordinator session’s costs one call a list', async () => {
  const s = await setup(FORMATS[1][1], { questions: 2 });
  for (let who = 0; who < 6; who += 1) {
    const one = await s.person();
    for (let index = 0; index < 10; index += 1) await one.answer(`q-${index % 2}`);
  }
  const reader = await s.person();
  s.calls.length = 0;
  const page = await s.post('/storage/answers', { limit: 500, questionIds: ['q-1'] }, reader.token);
  assert.equal(readable(page.body.items).length, 30);
  assert.equal(page.body.listComplete, true);
  // Sixty answers listed in one call; only the thirty wanted records read, in one call.
  assert.deepEqual(s.calls.filter((path) => path.startsWith('/session-config/answers/')), ['/session-config/answers/list', '/session-config/answers/read']);
});

test('a narrowed page stops listing after its bound of lists and hands back the cursor', async () => {
  const lists = [];
  const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  const row = (index, questionId) => ({ storageRef: { id: `id-${index}` }, metadata: { responder: `0x${String(index).padStart(40, '0')}`, questionId, createdAt: '' } });
  const run = (body) => sessionAnswersPage({
    request: new Request('https://worker.example/storage/answers', { method: 'POST', body: JSON.stringify(body) }),
    config: { answersPull: true }, address: `0x${'9'.repeat(40)}`, baseHeaders: {}, json,
    // An endless list of another question's answers, with one wanted row on the third page.
    list: async (query) => {
      const asked = new URLSearchParams(query);
      const at = Number(asked.get('cursor') || 0);
      lists.push({ at, limit: Number(asked.get('limit')) });
      return json({ items: Array.from({ length: Number(asked.get('limit')) }, (_, index) => row(at * 1000 + index, at === 2 && index === 0 ? 'wanted' : 'other')), cursor: String(at + 1), listComplete: false });
    },
    readBatch: async (ids) => json({ items: ids.map((id) => ({ id, status: 200, text: '{}' })) }),
    readOptOuts: async () => ({ ok: true, body: { addresses: [] } }),
  }).then(readJson);
  const { status, body } = await run({ limit: 50, questionIds: ['wanted'] });
  assert.equal(status, 200);
  assert.equal(lists.length, SESSION_ANSWERS_SCAN_LISTS);
  // Each list asks only for the room left, so the cursor is where the page stopped.
  assert.deepEqual(lists.map((call) => call.limit), [50, 50, 50, 49, 49]);
  assert.deepEqual(body.items.map((item) => item.id), ['id-2000']);
  assert.equal(body.cursor, String(SESSION_ANSWERS_SCAN_LISTS));
  assert.equal(body.listComplete, false);
  // Without questionIds a page is one list, as before.
  lists.length = 0;
  await run({ limit: 50 });
  assert.equal(lists.length, 1);
});

test('an answer whose list entry names no question is matched on its record', async () => {
  const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  const entry = (id, questionId) => ({ storageRef: { id }, metadata: { responder: `0x${'1'.repeat(40)}`, ...(questionId ? { questionId } : {}) } });
  const records = { stamped: { questionID: 'q-1' }, older: { questionId: 'Q-1' }, elsewhere: { questionID: 'q-2' }, bundle: { responses: [] } };
  const read = [];
  const { body } = await sessionAnswersPage({
    request: new Request('https://worker.example/storage/answers', { method: 'POST', body: JSON.stringify({ questionIds: ['q-1'] }) }),
    config: { answersPull: true }, address: `0x${'9'.repeat(40)}`, baseHeaders: {}, json,
    list: async () => json({ items: [entry('stamped', 'q-1'), entry('skipped', 'q-2'), entry('older'), entry('elsewhere'), entry('bundle'), entry('broken')], cursor: null, listComplete: true }),
    readBatch: async (ids) => { read.push(...ids); return json({ items: ids.map((id) => (records[id] ? { id, status: 200, text: JSON.stringify(records[id]) } : { id, status: 503, error: 'x' })) }); },
    readOptOuts: async () => ({ ok: true, body: { addresses: [] } }),
  }).then(readJson);
  assert.deepEqual(read, ['stamped', 'older', 'elsewhere', 'bundle', 'broken']);
  // The one that could not be read stays, with its status, to be read on its own.
  assert.deepEqual(body.items.map((item) => [item.id, item.status]), [['stamped', 200], ['older', 200], ['broken', 503]]);
});

test('a narrowed page keeps its rows when a later list fails, and compares ids as the list holds them', async () => {
  const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
  const long = 'q'.repeat(150);
  const entry = (id, questionId) => ({ storageRef: { id }, metadata: { responder: `0x${'1'.repeat(40)}`, questionId } });
  const run = (lists) => sessionAnswersPage({
    request: new Request('https://worker.example/storage/answers', { method: 'POST', body: JSON.stringify({ limit: 5, questionIds: [long] }) }),
    config: { answersPull: true }, address: `0x${'9'.repeat(40)}`, baseHeaders: {}, json,
    list: async () => lists.shift(),
    readBatch: async (ids) => json({ items: ids.map((id) => ({ id, status: 200, text: '{}' })) }),
    readOptOuts: async () => ({ ok: true, body: { addresses: [] } }),
  }).then(readJson);
  // The list entry holds the id cut at 128 characters.
  const first = () => json({ items: [entry('kept', long.slice(0, 128)), entry('other', 'x')], cursor: 'c1', listComplete: false });
  const page = await run([first(), json({ error: 'busy' }, 503)]);
  assert.equal(page.status, 200);
  assert.deepEqual(page.body.items.map((item) => item.id), ['kept']);
  assert.equal(page.body.cursor, 'c1');
  assert.equal(page.body.listComplete, false);
  // A first list that fails is still the list's own refusal.
  assert.equal((await run([json({ error: 'busy' }, 503)])).status, 503);
});
