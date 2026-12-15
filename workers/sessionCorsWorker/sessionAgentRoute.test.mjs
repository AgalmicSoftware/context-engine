import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluateAuthenticatedRoutePreflight } from './authenticatedRoutePreflight.js';
import { resolveAuthenticatedRouteSecrets } from './authenticatedRouteSecretsResolution.js';
import { dispatchAuthenticatedSecretActionRoute } from './authenticatedSecretActionRouteDispatch.js';
import { groupLockedAccess } from '../../shared/sessionContextSources.mjs';
import { SESSION_AGENT_LIMITS } from '../../shared/sessionAgent.mjs';
import { ADMIN, PARTICIPANT, harness, idOf, json } from './contextSourceTestFixture.mjs';
import { dispatchSessionAgentHistoryStore, listSessionAgentHistory, sessionAgentHistoryScope } from './sessionAgentHistory.js';
import { SESSION_AGENT_SIGNED_OUT, dispatchSessionAgentRoute, resultsQuestions } from './sessionAgentRoute.js';
import { readSessionLinks as readSessionLinksBoundary } from './sessionLinkReading.js';
import { getStorageIndexBinding } from './storageKvBindings.js';
import { hiddenStorageResourcePrefix } from './storageResourceOwnership.js';
import { createDurableStorage } from './workerGroupTestFixture.mjs';

const MEMBER = `0x${'3'.repeat(40)}`;
const encode = (text) => new TextEncoder().encode(text);
const everyone = { match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'ai' }] };
const salonMembers = { match: 'any', conditions: [{ kind: 'worker_group', groupIds: ['salon'] }] };
const twoAudiences = { audiences: [{ who: salonMembers, answers: 'detailed' }, { who: everyone, answers: 'general' }] };

// One file of each reach, published results, and one member's answer. The
// capitalized words mark each piece, so a prompt shows what it was given.
const seeded = async (sessionAgent = twoAudiences) => {
  const h = harness();
  h.state.config.sessionContext = { title: 'Context', paragraphs: ['CONTEXT for everyone.'], links: [] };
  await idOf(await h.uploadFile({ name: 'agenda.md', type: 'text/markdown', bytes: encode('OPEN agenda') }));
  await idOf(await h.uploadFile({ name: 'board.txt', type: 'text/plain', bytes: encode('ADMINS plan'), adminsOnly: true }));
  await idOf(await h.uploadFile({
    name: 'group.txt',
    type: 'text/plain',
    bytes: encode('GROUP notes'),
    extra: { accessConditions: JSON.stringify(groupLockedAccess(['salon'])) },
  }));
  if (sessionAgent) h.state.config.sessionAgent = sessionAgent;
  return h;
};

const ask = async (h, {
  path = '/session-agent/ask',
  address = PARTICIPANT,
  body = { question: 'What do people want?' },
  scopes = { ai: true, storage: true },
  current = { ai: true },
  provider = () => json({ completion: 'They want shorter meetings.', raw: { id: 'RAW provider data' } }),
  deps = {},
} = {}) => {
  const calls = { ai: [], rate: [] };
  const { handled, response } = await dispatchAuthenticatedSecretActionRoute({
    path,
    action: 'ai',
    body,
    config: h.state.config,
    slug: 'salon',
    address,
    env: h.env,
    limit: 10,
    headers: {},
    scopes,
    deps: {
      ...h.deps,
      evaluateAuthenticatedRoutePreflight,
      resolveAuthenticatedRouteSecrets,
      computeScopesForLogin: async () => current,
      checkRateLimit: async ({ route }) => { calls.rate.push(route); return true; },
      isWorkerGroupMember: async ({ groupId, requesterAddress }) => (groupId === 'salon' && requesterAddress === MEMBER
        ? { ok: true }
        : { ok: false, status: 403, reason: 'worker_group_membership_denied' }),
      evaluateResultsAnalysisViewerEligibility: () => ({ ok: true }),
      readPublishedResultsAnalysisArtifact: async () => ({
        ok: true,
        artifact: { sections: { overview: { available: true, overview: 'RESULTS: shorter meetings.' } } },
      }),
      loadWorkerCanonicalResultsAnalysisSource: async () => ({
        ok: true,
        snapshot: {
          questions: [{ id: 'q1', prompt: 'What should change?', type: 'text' }],
          responses: [{ questionId: 'q1', answer: 'ANSWER meet less', participantId: 'participant_001' }],
        },
        participantAddresses: new Map([['participant_001', MEMBER]]),
      }),
      proxyAnthropic: async ({ payload }) => { calls.ai.push(payload); return provider(payload); },
      ...deps,
    },
  });
  assert.equal(handled, true);
  const prompt = calls.ai[0]?.messages.map((message) => message.content).join('\n') || '';
  return { status: response.status, body: await response.json(), calls, prompt };
};

test('with no setting the Session Agent is off: status says so, and a question is refused before the AI', async () => {
  const h = await seeded(null);
  assert.deepEqual((await ask(h, { path: '/session-agent/status', body: {} })).body, { on: false, answers: null, audience: null });
  const refused = await ask(h);
  assert.equal(refused.status, 403);
  assert.equal(refused.body.reason, 'session_agent_off');
  assert.deepEqual(refused.calls.ai, []);
});

test('the first audience that admits someone sets their answers, admins get Detailed, and the reply names the audience', async () => {
  const h = await seeded();
  const status = async (address) => (await ask(h, { path: '/session-agent/status', body: {}, address })).body;
  assert.deepEqual(await status(MEMBER), { on: true, answers: 'detailed', audience: 0, optedOut: false, unattributed: false, recording: false });
  assert.deepEqual(await status(PARTICIPANT), { on: true, answers: 'general', audience: 1, optedOut: false, unattributed: false, recording: false });
  assert.deepEqual(await status(ADMIN), { on: true, answers: 'detailed', audience: 'admin', optedOut: false, unattributed: false, recording: false });
  // The path decides, whatever action the body names.
  const answered = await ask(h, { address: MEMBER });
  assert.equal(answered.status, 200);
  assert.deepEqual([answered.body.answers, answered.body.audience], ['detailed', 0]);
});

test('every asker needs the session’s AI access, whichever audience would admit them, admins included', async () => {
  const h = await seeded();
  // A group member whose AI access lapsed after signing in, as on /ai.
  const lapsed = await ask(h, { address: MEMBER, current: { ai: false } });
  assert.equal(lapsed.status, 403);
  assert.equal(lapsed.body.reason, 'session_agent_not_admitted');
  assert.deepEqual(lapsed.calls.ai, []);
  for (const address of [MEMBER, ADMIN]) {
    const withoutAi = { address, scopes: { storage: true } };
    assert.deepEqual((await ask(h, { ...withoutAi, path: '/session-agent/status', body: {} })).body, {
      on: true, answers: null, audience: null, optedOut: false, unattributed: false, recording: false,
    });
    const refused = await ask(h, withoutAi);
    assert.deepEqual([refused.status, refused.body.reason], [403, 'session_agent_not_admitted']);
    assert.deepEqual(refused.calls.ai, []);
  }
});

test('no audience admits someone in no listed group', async () => {
  const h = await seeded({ audiences: [{ who: salonMembers, answers: 'general' }] });
  assert.deepEqual((await ask(h, { path: '/session-agent/status', body: {} })).body, { on: true, answers: null, audience: null, optedOut: false, unattributed: false, recording: false });
  const outsider = await ask(h);
  assert.equal(outsider.status, 403);
  assert.deepEqual(outsider.calls.ai, []);
});

test('a group check that fails before any audience admits refuses with 503, since the answers are unknown', async () => {
  const h = await seeded();
  const deps = { isWorkerGroupMember: async () => { throw new Error('coordinator down'); } };
  assert.equal((await ask(h, { path: '/session-agent/status', body: {}, deps })).status, 503);
  const refused = await ask(h, { deps });
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.calls.ai, []);
});

test('an SBT check the chain can’t answer refuses with 503, rather than passing to a later audience', async () => {
  const holders = { match: 'any', conditions: [{ kind: 'sbt_onchain', chainId: 84532, contract: `0x${'c'.repeat(40)}`, anyOrAll: 'any' }] };
  const h = await seeded({ audiences: [{ who: holders, answers: 'general' }, { who: everyone, answers: 'detailed' }] });
  const chain = (answer) => ({ resolveRpcUrlListForGate: () => ['https://rpc.example.test'], checkSbtGate: async () => answer });
  assert.equal((await ask(h, { path: '/session-agent/status', body: {}, deps: chain(null) })).status, 503);
  const refused = await ask(h, { deps: chain(null) });
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.calls.ai, []);
  // Once the chain answers, a holder gets the holders' style, and anyone else the next audience's.
  assert.equal((await ask(h, { deps: chain(true) })).body.answers, 'general');
  assert.equal((await ask(h, { deps: chain(false) })).body.answers, 'detailed');
});

test('General answers read the context, open files and visible results, never answers or locked files', async () => {
  const general = await ask(await seeded());
  assert.equal(general.status, 200);
  assert.deepEqual([general.body.answers, general.body.audience], ['general', 1]);
  for (const piece of ['CONTEXT', 'OPEN agenda', 'RESULTS', 'What do people want?']) assert.match(general.prompt, new RegExp(piece));
  for (const piece of ['GROUP notes', 'ADMINS plan', 'ANSWER']) assert.doesNotMatch(general.prompt, new RegExp(piece));
  assert.equal(general.body.read.answers, 0);
  assert.equal(general.calls.ai[0].taskType, 'session-agent');
  assert.equal(general.calls.ai[0].model, 'claude-sonnet-5-5');
  assert.deepEqual(general.calls.rate, ['ai']);
  // The style decides, not what the asker could open: a member of the
  // file's group who gets General answers still gets none of it.
  const member = await ask(await seeded({ audiences: [{ who: salonMembers, answers: 'general' }] }), { address: MEMBER });
  assert.equal(member.body.answers, 'general');
  assert.match(member.prompt, /OPEN agenda/);
  for (const piece of ['GROUP notes', 'ANSWER']) assert.doesNotMatch(member.prompt, new RegExp(piece));
});

// The session's own model has no cap on one item, so the note names none.
const NOT_ALL_READ = 'Some of the session’s context wasn’t read: the Session Agent reads at most 320,000 characters or 48 items of it.';
const NOT_ALL_READ_CLOUDFLARE = 'Some of the session’s context wasn’t read: the Session Agent reads at most 160,000 characters or 48 items of it, and 6,000 characters of any one.';

test('an answer past a build limit and the context limit says both, answers first', async () => {
  const h = await seeded();
  for (let index = 0; index < 28; index += 1) {
    const name = `LONG${String(index).padStart(2, '0')}`;
    await idOf(await h.uploadFile({ name: `${name}.md`, type: 'text/markdown', bytes: encode(`${name} `.repeat(1800)) }));
  }
  const both = await ask(h, { address: MEMBER, deps: { loadWorkerCanonicalResultsAnalysisSource: async () => ({
    ok: false, status: 503, reason: 'results_analysis_snapshot_limit', limit: 'answerBytes' }) } });
  assert.equal(both.body.note, `Members’ answers weren’t read: together they hold more text than the Session Agent can read at once. ${NOT_ALL_READ}`);
});

test('an answer says when some of the session’s context wasn’t read', async () => {
  const h = await seeded();
  const fitted = await ask(h);
  assert.equal(fitted.body.note, undefined, 'all of it fitted');
  // Long notes: the Session Agent reads each whole, and 320,000 characters in all.
  const names = Array.from({ length: 28 }, (_, index) => `LONG${String(index).padStart(2, '0')}`);
  for (const name of names) {
    await idOf(await h.uploadFile({ name: `${name}.md`, type: 'text/markdown', bytes: encode(`${name} `.repeat(1800)) }));
  }
  // What isn't needed isn't read: the last note's bytes are never fetched.
  const read = [];
  const get = h.r2.get;
  h.r2.get = async (key) => {
    const object = await get(key);
    if (object) read.push(new TextDecoder().decode(await object.arrayBuffer()).slice(0, 6));
    return object;
  };
  const crowded = await ask(h);
  h.r2.get = get;
  assert.equal(crowded.status, 200);
  assert.equal(crowded.body.note, NOT_ALL_READ);
  assert.match(crowded.prompt, /LONG00/);
  assert.doesNotMatch(crowded.prompt, /LONG27/);
  assert.ok(read.includes('LONG00') && !read.includes('LONG27'), JSON.stringify(read));
  // A long item is read whole, all 12,600 characters of it: every one of its words, and its name.
  assert.equal(crowded.prompt.match(/LONG00/g).length, 1800 + 1);

  // More items than it reads at once: the first 48, and the note says so.
  const many = await seeded();
  for (let index = 0; index < 50; index += 1) {
    await idOf(await many.uploadFile({ name: `note-${index}.md`, type: 'text/markdown', bytes: encode(`SHORT${String(index).padStart(2, '0')}`) }));
  }
  const capped = await ask(many, { address: ADMIN });
  assert.equal(capped.body.note, NOT_ALL_READ);
  assert.equal(capped.body.sources.filter((source) => source.kind === 'file').length, 48);
  assert.doesNotMatch(capped.prompt, /SHORT49/);
});

test('a file far past 12,000 characters is read whole, and one past the whole block is cut and noted', async () => {
  const h = await seeded();
  const transcript = `START ${'spoken words '.repeat(2300)}END`;
  assert.ok(transcript.length > 29000);
  await idOf(await h.uploadFile({ name: 'transcript.md', type: 'text/markdown', bytes: encode(transcript) }));
  const whole = await ask(h);
  assert.equal(whole.status, 200);
  // Every word, from the first to the last, and nothing said about context not read.
  assert.ok(whole.prompt.includes(JSON.stringify(transcript)));
  assert.equal(whole.body.note, undefined);
  assert.deepEqual(whole.body.sources.filter((source) => source.kind === 'file').map((source) => source.title), ['agenda.md', 'transcript.md']);
  // A file longer than the whole block: no item is left out, but this one is read only in part, so the note says so.
  await idOf(await h.uploadFile({ name: 'huge.md', type: 'text/markdown', bytes: encode(`HUGE ${'h'.repeat(400000)} TAIL`) }));
  const cut = await ask(h);
  assert.ok(cut.prompt.includes(JSON.stringify(transcript)));
  assert.match(cut.prompt, /HUGE h+…/);
  assert.doesNotMatch(cut.prompt, /TAIL/);
  assert.equal(cut.body.note, NOT_ALL_READ);
  const block = cut.prompt.slice(cut.prompt.indexOf('<session_context>'), cut.prompt.indexOf('</session_context>'));
  assert.ok(block.length <= 320000, String(block.length));
});

test('a session answering on Cloudflare’s model reads less context: the most that model was tried at', async () => {
  const h = await seeded();
  const ownAi = h.state.config.ai;
  const onCloudflare = { ...ownAi, models: { ...ownAi.models, 'session-agent': { provider: 'workers-ai', model: '@cf/zai-org/glm-5.3' } } };
  // A file of exactly 6,000 characters is read whole there, and nothing is said about it.
  await idOf(await h.uploadFile({ name: 'exact.md', type: 'text/markdown', bytes: encode('X'.repeat(6000)) }));
  h.state.config.ai = onCloudflare;
  const exact = await ask(h, { deps: { proxyWorkersAi: async () => json({ completion: 'An answer.' }) } });
  assert.equal(exact.status, 200, JSON.stringify(exact.body));
  assert.equal(exact.body.note, undefined);
  h.state.config.ai = ownAi;
  await idOf(await h.uploadFile({ name: 'long.md', type: 'text/markdown', bytes: encode('Z'.repeat(10000)) }));
  const own = await ask(h);
  assert.equal(own.prompt.match(/Z/g).length, 10000);
  // The same file, cut at 6,000 characters for Cloudflare's model.
  h.state.config.ai = onCloudflare;
  const calls = [];
  const cloudflare = await ask(h, { deps: { proxyWorkersAi: async ({ payload }) => { calls.push(payload); return json({ completion: 'An answer.' }); } } });
  assert.equal(cloudflare.status, 200, JSON.stringify(cloudflare.body));
  assert.equal(calls.length, 1);
  const prompt = calls[0].messages.map((message) => message.content).join('\n');
  assert.equal(prompt.match(/Z/g).length, 5999);
  // Only part of it was read, and the note says so, with the cap on one item.
  assert.equal(cloudflare.body.note, NOT_ALL_READ_CLOUDFLARE);
  // 27 such files pass 160,000 characters, which the note then names.
  for (let index = 0; index < 27; index += 1) {
    await idOf(await h.uploadFile({ name: `fill-${index}.md`, type: 'text/markdown', bytes: encode('Y'.repeat(7000)) }));
  }
  const filled = await ask(h, { deps: { proxyWorkersAi: async () => json({ completion: 'An answer.' }) } });
  assert.equal(filled.body.note, NOT_ALL_READ_CLOUDFLARE);
  h.state.config.ai = ownAi;
  assert.equal((await ask(h)).body.note, undefined, 'on the session’s own model all of it fits');
});

test('the session’s own gate comes first: someone it keeps out may not ask, whatever the audiences say', async () => {
  // Everyone signed in gets Detailed answers, on a session only the salon group may view.
  const h = await seeded({ audiences: [{ who: everyone, answers: 'detailed' }], minAnswers: 1 });
  // As Settings writes a session locked to a group.
  h.state.config.storageProfile.payloadAccessControl = {
    gate: 'role_gate', encryption: 'none', accessConditions: { match: 'any', conditions: [{ kind: 'worker_role', role: 'admin' }, salonMembers.conditions[0]] },
  };
  // Signed in, with the session's AI access, but outside the group.
  const outsider = await ask(h);
  assert.equal(outsider.status, 403);
  assert.equal(outsider.body.reason, 'session_agent_not_admitted');
  assert.deepEqual(outsider.calls.ai, []);
  assert.deepEqual((await ask(h, { path: '/session-agent/status', body: {} })).body, {
    on: true, answers: null, audience: null, optedOut: false, unattributed: false, recording: false,
  });
  const member = await ask(h, { address: MEMBER });
  assert.equal(member.status, 200);
  assert.match(member.prompt, /ANSWER meet less/);
  assert.equal((await ask(h, { address: ADMIN })).body.audience, 'admin');
  // A gate that can't be checked just now refuses without saying they're kept out.
  const outage = await ask(h, { address: MEMBER, deps: { isWorkerGroupMember: async () => { throw new Error('store down'); } } });
  assert.equal(outage.status, 503);
  assert.deepEqual(outage.calls.ai, []);
  // On a session open to everyone signed in, the same outsider is answered.
  const open = await ask(await seeded({ audiences: [{ who: everyone, answers: 'detailed' }] }));
  assert.equal(open.status, 200);
});

test('Detailed answers add what the asker may read and members’ answers, and never a participant’s label or address', async () => {
  const h = await seeded();
  // Three members answered the question; the fixture's default has one.
  const three = { loadWorkerCanonicalResultsAnalysisSource: async () => ({
    ok: true,
    snapshot: {
      questions: [{ id: 'q1', prompt: 'What should change?', type: 'text' }],
      responses: ['meet less', 'meet later', 'meet outside'].map((answer, index) => (
        { questionId: 'q1', answer: `ANSWER ${answer}`, participantId: `participant_00${index + 1}` })),
    },
    participantAddresses: new Map([MEMBER, `0x${'7'.repeat(40)}`, `0x${'8'.repeat(40)}`].map((address, index) => [`participant_00${index + 1}`, address])),
  }) };
  const member = await ask(h, { address: MEMBER, deps: three });
  for (const piece of ['OPEN agenda', 'GROUP notes', 'RESULTS', 'ANSWER meet less', 'ANSWER meet outside', 'What should change?']) {
    assert.match(member.prompt, new RegExp(piece));
  }
  for (const piece of ['ADMINS plan', 'participant_001', MEMBER]) assert.doesNotMatch(member.prompt, new RegExp(piece));
  assert.equal(member.body.read.answers, 3);
  // A question fewer than three members answered gives someone who is not an
  // admin neither its count nor its text: it would be one person's answer.
  const few = await ask(h, { address: MEMBER });
  assert.doesNotMatch(few.prompt, /ANSWER/);
  assert.equal(few.body.read.answers, 0);
  // An admin may lower how many answers a question needs; at 1, one member's answer is used.
  const lowered = await seeded({ ...twoAudiences, minAnswers: 1 });
  const one = await ask(lowered, { address: MEMBER });
  assert.match(one.prompt, /ANSWER/);
  assert.equal(one.body.read.answers, 1);
  const admin = await ask(h, { address: ADMIN });
  for (const piece of ['ADMINS plan', 'GROUP notes', 'ANSWER meet less']) assert.match(admin.prompt, new RegExp(piece));
  // Answers that can't be read leave them out, and the reply says so.
  const unread = await ask(h, { address: MEMBER, deps: { loadWorkerCanonicalResultsAnalysisSource: async () => ({ ok: false }) } });
  assert.equal(unread.status, 200);
  assert.doesNotMatch(unread.prompt, /ANSWER/);
  assert.match(unread.body.note, /couldn’t be read/);
  // Past the build limit the note says which limit, in plain words.
  const tooMany = await ask(h, { address: MEMBER, deps: { loadWorkerCanonicalResultsAnalysisSource: async () => ({
    ok: false, status: 503, reason: 'results_analysis_snapshot_limit', limit: 'rows' }) } });
  assert.doesNotMatch(tooMany.prompt, /ANSWER/);
  assert.match(tooMany.body.note, /weren’t read: this session stores more than 10,000 question and answer versions/);
  for (const [limit, note] of [
    ['listed', /there are more than the Session Agent can read at once/],
    ['answerBytes', /together they hold more text than the Session Agent can read at once/],
    ['payloadBytes', /together they hold more text than the Session Agent can read at once/],
    ['operations', /there are more than the Session Agent can read at once/],
    ['metadataBytes', /there are more than the Session Agent can read at once/],
  ]) {
    const past = await ask(h, { address: MEMBER, deps: { loadWorkerCanonicalResultsAnalysisSource: async () => ({
      ok: false, status: 503, reason: 'results_analysis_snapshot_limit', limit }) } });
    assert.doesNotMatch(past.prompt, /ANSWER/);
    assert.match(past.body.note, new RegExp(`weren’t read: ${note.source}`));
  }
});

test('a signed-in asker is told which context items the answer read, each one theirs to read; a visitor gets the count alone', async () => {
  const h = await seeded();
  h.state.config.sessionContext = {
    title: 'Context', paragraphs: ['CONTEXT for everyone.'], links: [{ label: 'The charter', url: 'https://example.org/charter' }],
  };
  const titles = (reply) => reply.body.sources.map((source) => `${source.kind}: ${source.title}`);
  // General: the session's own link and note, then the one file open to everyone.
  const general = await ask(h);
  assert.deepEqual(titles(general), ['session-link: The charter', 'session-note: CONTEXT for everyone.', 'file: agenda.md']);
  assert.equal(general.body.read.context, general.body.sources.length);
  assert.equal(general.body.sources[0].url, 'https://example.org/charter');
  // A file's name and kind: nothing about who added it or what it says.
  assert.deepEqual(general.body.sources[2], { kind: 'file', title: 'agenda.md' });
  // A group's file is listed only for someone the group's rule lets read it, and an admins' file only for an admin.
  const member = await ask(h, { address: MEMBER });
  assert.deepEqual(titles(member).slice(2), ['file: agenda.md', 'file: group.txt']);
  const admin = await ask(h, { address: ADMIN });
  assert.deepEqual(titles(admin).slice(2).sort(), ['file: agenda.md', 'file: board.txt', 'file: group.txt']);
  for (const reply of [general, member]) assert.doesNotMatch(JSON.stringify(reply.body), /board\.txt/);
  assert.doesNotMatch(JSON.stringify(general.body), /group\.txt/);
  // An item that didn't fit the prompt was not read, so it is not listed.
  for (let index = 0; index < 27; index += 1) {
    await idOf(await h.uploadFile({ name: `long-${index}.md`, type: 'text/markdown', bytes: encode('L'.repeat(12500)) }));
  }
  await idOf(await h.uploadFile({ name: 'late.md', type: 'text/markdown', bytes: encode('LATE file') }));
  const full = await ask(h);
  assert.equal(full.body.read.context, full.body.sources.length);
  assert.ok(titles(full).includes('file: long-0.md') && !titles(full).includes('file: late.md'));
  assert.match(full.body.note, /wasn’t read/);

  // Each listed item is the one read, whatever was passed over ahead of it: a file with no words, and a
  // file whose adder keeps theirs out of the agent.
  const mixed = await seeded();
  mixed.state.config.sessionContext = { title: 'Context', paragraphs: [], links: [] };
  await idOf(await mixed.uploadFile({ name: 'blank.md', type: 'text/markdown', bytes: encode('   ') }));
  await idOf(await mixed.uploadFile({ name: 'theirs.md', type: 'text/markdown', bytes: encode('THEIRS'), address: PARTICIPANT }));
  await idOf(await mixed.uploadFile({ name: 'last.md', type: 'text/markdown', bytes: encode('LAST words') }));
  const optedOut = { callSessionAgentOptOutStore: async (env, slug, operation) => (
    { ok: true, body: operation === 'list' ? { addresses: [PARTICIPANT] } : {} }) };
  const passedOver = await ask(mixed, { address: ADMIN, deps: optedOut });
  assert.match(passedOver.prompt, /LAST words/);
  assert.doesNotMatch(passedOver.prompt, /THEIRS/);
  assert.deepEqual(titles(passedOver).sort(), ['file: agenda.md', 'file: board.txt', 'file: group.txt', 'file: last.md']);

  // Not signed in, the answer reads what a first sign-in could, which the page may not list to a visitor.
  const visitor = await askSignedOut(await seeded());
  assert.equal(visitor.body.read.context, 2);
  assert.equal('sources' in visitor.body, false);
  assert.doesNotMatch(JSON.stringify(visitor.body), /agenda\.md/);
});

test('an answer links the questions it read that are closest to the one asked, never by what a member wrote', async () => {
  const address = (digit) => `0x${String(digit).repeat(40)}`;
  const people = [MEMBER, address(7), address(8)];
  const answered = (questionId, words) => people.map((_, index) => (
    { questionId, answer: `${words} ${index}`, participantId: `participant_00${index + 1}` }));
  const source = { loadWorkerCanonicalResultsAnalysisSource: async () => ({
    ok: true,
    snapshot: {
      questions: [
        { id: '0xAA', prompt: 'Should meetings be shorter?', type: 'text' },
        { id: '0xBB', prompt: 'Who should chair the budget committee?', type: 'text' },
        { id: '0xCC', prompt: 'Is parking a problem?', type: 'text' },
      ],
      responses: [
        ...answered('0xAA', 'Dana of Oakland says parking'),
        ...answered('0xBB', 'someone local'),
        // Too few answered this one for anyone but an admin to hear from it.
        { questionId: '0xCC', answer: 'yes', participantId: 'participant_001' },
      ],
    },
    participantAddresses: new Map(people.map((person, index) => [`participant_00${index + 1}`, person])),
  }) };
  const h = await seeded();
  const detailed = await ask(h, { address: MEMBER, deps: source, body: { question: 'How long should meetings be, and who sets the budget?' } });
  assert.deepEqual(detailed.body.questions, [
    { id: '0xaa', question: 'Should meetings be shorter?' },
    { id: '0xbb', question: 'Who should chair the budget committee?' },
  ]);
  assert.equal(detailed.body.questionsFrom, 'answers');
  // The ids are for the page: the model is never given them.
  assert.doesNotMatch(detailed.prompt, /0xaa|0xbb/i);
  // A question's own words decide, not its answers: a name or place only an answer holds links nothing.
  const byAnswer = await ask(h, { address: MEMBER, deps: source, body: { question: 'What did Dana of Oakland say?' } });
  assert.equal('questions' in byAnswer.body, false);
  // A thinly answered question is neither read nor linked for a member; an admin reads it.
  const parking = { question: 'Is parking a problem?' };
  assert.equal('questions' in (await ask(h, { address: MEMBER, deps: source, body: parking })).body, false);
  assert.deepEqual((await ask(h, { address: ADMIN, deps: source, body: parking })).body.questions, [{ id: '0xcc', question: 'Is parking a problem?' }]);

  // General answers read no member's answer: they link the questions the published results cite.
  const published = { readPublishedResultsAnalysisArtifact: async ({ includeSnapshot }) => ({
    ok: true,
    artifact: { sections: {
      overview: { available: true, overview: 'RESULTS: shorter meetings.' },
      breakdown: { available: true, groups: [{ label: 'Meetings', questionIds: ['0xAA', '0xDD'] }] },
      atlas: { available: false, nodes: [{ label: 'Hidden', questionIds: ['0xBB'] }] },
    } },
    ...(includeSnapshot ? { snapshot: { questions: [
      { id: '0xAA', prompt: 'Should meetings be shorter?' },
      { id: '0xBB', prompt: 'Who should chair the budget meetings?' },
      { id: '0xDD', prompt: 'Should meetings move online?' },
    ] } } : {}),
  }) };
  const question = { question: 'What about meetings?' };
  const general = await ask(h, { deps: published, body: question });
  assert.deepEqual(general.body.questions.map((item) => item.id).sort(), ['0xaa', '0xdd']);
  assert.equal(general.body.questionsFrom, 'results');
  // Someone not signed in gets the same links: the results are theirs to see.
  assert.deepEqual((await askSignedOut(h, { deps: published, body: question })).body.questions.map((item) => item.id).sort(), ['0xaa', '0xdd']);
  // A question an admin has since removed is left out, and so is every link where the asker may not see results.
  h.state.config.BLOCKED_QUESTION_IDS = ['0xDD'];
  assert.deepEqual((await ask(h, { deps: published, body: question })).body.questions, [{ id: '0xaa', question: 'Should meetings be shorter?' }]);
  // So is one hidden from the Storage panel, which the settings don't list.
  await getStorageIndexBinding(h.env).put(`${hiddenStorageResourcePrefix({ slug: 'salon', resource: 'questions' })}0xaa`, '1');
  assert.equal('questions' in (await ask(h, { deps: published, body: question })).body, false);
  assert.match((await ask(h, { deps: published, body: question })).prompt, /RESULTS/);
  const hidden = { ...published, evaluateResultsAnalysisViewerEligibility: () => ({ ok: false }) };
  assert.equal('questions' in (await ask(h, { deps: hidden, body: question })).body, false);
  assert.deepEqual(resultsQuestions({ artifact: null, snapshot: null, config: {} }), []);
});

test('results reach an answer only where the page shows the asker results', async () => {
  const h = await seeded();
  const deps = { evaluateResultsAnalysisViewerEligibility: () => ({ ok: false }) };
  assert.doesNotMatch((await ask(h, { address: MEMBER, deps })).prompt, /RESULTS/);
  assert.match((await ask(h, { address: ADMIN, deps })).prompt, /RESULTS/);
  // A results admin sees results on any session, as on the Results page, and is answered as their audience says.
  h.state.config.resultsAdminAddresses = [MEMBER];
  const resultsAdmin = await ask(h, { address: MEMBER, deps });
  assert.match(resultsAdmin.prompt, /RESULTS/);
  assert.equal(resultsAdmin.body.audience, 0);
  delete h.state.config.resultsAdminAddresses;
  const unreadable = { authorizeCloudflareStorageResourceRead: async ({ resource }) => ({ ok: resource !== 'responses' }) };
  assert.doesNotMatch((await ask(h, { deps: unreadable })).prompt, /RESULTS/);
});

test('the payment step sees only who is asking, after the material is fixed, and a refusal stops the AI call', async () => {
  const seen = [];
  const refused = await ask(await seeded(), {
    address: MEMBER,
    deps: { checkSessionAgentPayment: async (value) => { seen.push(value); return { ok: false }; } },
  });
  assert.equal(refused.status, 402);
  assert.deepEqual(seen, [{ audience: 0, answers: 'detailed' }]);
  assert.deepEqual(refused.calls.ai, []);
});

// Only people who have answered may ask, where the setting says so.
const answeredOnly = { ...twoAudiences, askersMustHaveAnswered: true };
const answeredBy = (...addresses) => {
  const read = [];
  return {
    read,
    deps: {
      readResponderHasAnswered: async ({ slug, responder }) => { read.push([slug, responder]); return addresses.includes(responder); },
      checkSessionAgentPayment: async () => { read.push('payment'); return { ok: true }; },
    },
  };
};
const ANSWER_FIRST = { error: 'Answer at least one question to ask the Session Agent.', reason: 'session_agent_answer_first' };

test('off, the Session Agent never reads whether anyone has answered', async () => {
  const seen = answeredBy();
  const reply = await ask(await seeded(), { deps: seen.deps });
  assert.equal(reply.status, 200);
  assert.deepEqual(seen.read, ['payment']);
});

test('on, someone who has not answered is refused before any count, payment or AI call, and status says why', async () => {
  const seen = answeredBy();
  const h = await seeded(answeredOnly);
  // Nor are the session's keys or the opt-outs read.
  const refused = await ask(h, {
    deps: {
      ...seen.deps,
      resolveAuthenticatedRouteSecrets: async () => assert.fail('no keys are read'),
      callSessionAgentOptOutStore: async (_env, _slug, operation) => assert.fail(`no ${operation} of the opt-outs`),
    },
  });
  assert.deepEqual([refused.status, refused.body], [403, ANSWER_FIRST]);
  assert.deepEqual([refused.calls.ai, refused.calls.rate], [[], []]);
  assert.deepEqual(seen.read, [[h.state.config.slug, PARTICIPANT]]);
  const status = await ask(h, { path: '/session-agent/status', body: {}, deps: seen.deps });
  assert.deepEqual(status.body, {
    on: true, answers: null, audience: null, optedOut: false, unattributed: false, recording: false, answerFirst: true,
  });
});

test('on, someone who has answered asks as the audiences say', async () => {
  const seen = answeredBy(MEMBER, PARTICIPANT);
  const h = await seeded(answeredOnly);
  const member = await ask(h, { address: MEMBER, deps: seen.deps });
  assert.deepEqual([member.status, member.body.answers, member.body.audience], [200, 'detailed', 0]);
  assert.deepEqual(member.calls.rate, ['ai']);
  assert.equal(member.calls.ai.length, 1);
  assert.deepEqual((await ask(h, { path: '/session-agent/status', body: {}, deps: seen.deps })).body, {
    on: true, answers: 'general', audience: 1, optedOut: false, unattributed: false, recording: false,
  });
});

test('on, the rule adds to the audiences: answering never admits someone they keep out', async () => {
  const seen = answeredBy(PARTICIPANT);
  const hosts = { match: 'any', conditions: [{ kind: 'worker_group', groupIds: ['hosts'] }] };
  const h = await seeded({ audiences: [{ who: hosts, answers: 'general' }], askersMustHaveAnswered: true });
  const refused = await ask(h, { deps: seen.deps });
  assert.deepEqual([refused.status, refused.body.reason], [403, 'session_agent_not_admitted']);
  assert.deepEqual(seen.read, []);
});

test('on, an admin may always ask, answered or not', async () => {
  const seen = answeredBy();
  const h = await seeded(answeredOnly);
  const admin = await ask(h, { address: ADMIN, deps: seen.deps });
  assert.deepEqual([admin.status, admin.body.audience], [200, 'admin']);
  assert.deepEqual(seen.read, ['payment']);
  assert.equal((await ask(h, { address: ADMIN, path: '/session-agent/status', body: {}, deps: seen.deps })).body.answerFirst, undefined);
});

test('on, an agent counts by the address it signed in and answered as', async () => {
  // An agent signs in as itself, through the MCP or the agent's HTTP access, and its answers are stored under that address.
  const AGENT = `0x${'a'.repeat(40)}`;
  const h = await seeded({ audiences: [{ who: everyone, answers: 'general' }], askersMustHaveAnswered: true });
  const seen = answeredBy(AGENT);
  const reply = await ask(h, { address: AGENT, deps: seen.deps });
  assert.equal(reply.status, 200);
  assert.deepEqual(seen.read[0], [h.state.config.slug, AGENT]);
});

test('on, whether someone has answered that can’t be read refuses with a retry, never answering', async () => {
  const h = await seeded(answeredOnly);
  // The real read: this session's receipt store has no key to read with, as when it is unavailable.
  const unkeyed = await ask(h);
  assert.deepEqual([unkeyed.status, unkeyed.body], [503, { error: 'Who may ask could not be checked just now. Try again shortly.' }]);
  assert.deepEqual([unkeyed.calls.ai, unkeyed.calls.rate], [[], []]);
  const down = { readResponderHasAnswered: async () => null, checkSessionAgentPayment: async () => assert.fail('no payment check') };
  const refused = await ask(h, { deps: down });
  assert.deepEqual([refused.status, refused.calls.ai], [503, []]);
  assert.equal((await ask(h, { path: '/session-agent/status', body: {}, deps: down })).status, 503);
});

test('questions count against the AI daily limit, not the general one', async () => {
  const h = await seeded();
  h.state.config.limits = { perWalletPerDay: 400, aiPerWalletPerDay: 15 };
  const seen = [];
  await ask(h, { deps: { checkRateLimit: async ({ route, limit }) => { seen.push({ route, limit }); return true; } } });
  assert.deepEqual(seen, [{ route: 'ai', limit: 15 }]);
});

test('a question refused before any AI runs costs nothing from the day', async () => {
  const h = await seeded();
  const refusals = [
    await ask(h, { address: MEMBER, current: { ai: false } }),
    await ask(h, { deps: { getSessionSecrets: async () => null } }),
    await ask(h, { deps: { callSessionAgentOptOutStore: async () => ({ ok: false, status: 503, body: {} }) } }),
  ];
  assert.deepEqual(refusals.map((refused) => [refused.status, refused.calls.rate]), [[403, []], [503, []], [503, []]]);
  assert.deepEqual((await ask(h)).calls.rate, ['ai']);
});

test('questions share the /ai rate limit', async () => {
  const limited = await ask(await seeded(), { deps: { checkRateLimit: async () => false } });
  assert.equal(limited.status, 429);
  assert.deepEqual(limited.calls.ai, []);
});

test('the reply is the model’s text alone, clipped, and failures never come back as a 401', async () => {
  const h = await seeded();
  const answered = await ask(h);
  assert.equal(answered.body.answer, 'They want shorter meetings.');
  assert.doesNotMatch(JSON.stringify(answered.body), /RAW|raw/);
  const long = await ask(h, { provider: () => json({ completion: 'word '.repeat(SESSION_AGENT_LIMITS.answerChars / 5 + 100) }) });
  assert.equal(long.body.answer.length, SESSION_AGENT_LIMITS.answerChars);
  assert.equal((await ask(h, { provider: () => json({ error: 'bad key' }, 401) })).status, 502);
  assert.equal((await ask(h, { provider: () => json({ error: 'slow down' }, 429) })).status, 429);
  assert.equal((await ask(h, { provider: () => json({ completion: '  ' }) })).status, 502);
  const unset = await ask(h, { deps: { getSessionSecrets: async () => null } });
  assert.equal(unset.status, 503);
  assert.deepEqual(unset.calls.ai, []);
});

test('a question must be there and short, and an ended session or AI turned off answers none', async () => {
  const h = await seeded();
  assert.equal((await ask(h, { body: { question: '   ' } })).status, 400);
  assert.equal((await ask(h, { body: { question: 'x'.repeat(501) } })).status, 400);
  assert.equal((await ask(h, { body: { question: 'x'.repeat(500) } })).status, 200);
  // Status says so too, so the dialog doesn't offer a question that would fail,
  // and still answers: each person's switches stay theirs after the session
  // ends, when its material is most likely to be exported.
  const status = async () => (await ask(h, { path: '/session-agent/status', body: {} }));
  h.state.config.scopes = { ai: false };
  const off = await ask(h);
  assert.deepEqual([off.status, off.body.reason], [403, 'ai_disabled']);
  assert.deepEqual([(await status()).status, (await status()).body],
    [200, { on: true, answers: null, audience: null, optedOut: false, unattributed: false, recording: false, closed: 'ai_disabled' }]);
  h.state.config.scopes = {};
  h.state.config.sessionEndsAt = '2020-01-01T00:00:00.000Z';
  const ended = await ask(h);
  assert.equal(ended.status, 410);
  assert.deepEqual(ended.calls.ai, []);
  // Both switches can still be set, and status shows them.
  assert.deepEqual((await ask(h, { path: '/session-agent/opt-out', body: { optedOut: true } })).body, { optedOut: true });
  assert.deepEqual((await ask(h, { path: '/session-agent/attribution', body: { unattributed: true } })).body, { unattributed: true });
  assert.deepEqual([(await status()).status, (await status()).body],
    [200, { on: true, answers: null, audience: null, optedOut: true, unattributed: true, recording: false, closed: 'session_ended' }]);
  // Who may ask is never worked out for a session that answers no one.
  const unreached = await ask(h, { path: '/session-agent/status', body: {}, deps: { isWorkerGroupMember: async () => { throw new Error('not asked'); } } });
  assert.equal(unreached.status, 200);
});

test('someone signed in without an address has no switch, and status still says how they’d be answered', async () => {
  const status = await ask(await seeded(), { path: '/session-agent/status', body: {}, address: 'agent:delve-town' });
  // No address, so neither switch: nothing of theirs could carry one.
  assert.deepEqual(status.body, { on: true, answers: 'general', audience: 1, optedOut: false, recording: false });
});

test('each person can turn off the Session Agent’s use of their answers and files, and turn it back on', async () => {
  const h = await seeded();
  const optOut = (address, optedOut) => ask(h, { path: '/session-agent/opt-out', address, body: { optedOut } });
  assert.deepEqual((await optOut(MEMBER, true)).body, { optedOut: true });
  assert.equal((await ask(h, { path: '/session-agent/status', body: {}, address: MEMBER })).body.optedOut, true);
  assert.doesNotMatch((await ask(h, { address: ADMIN })).prompt, /ANSWER/);
  // The admin added the files: opted out, they leave every answer, but the
  // session's own context stays.
  await optOut(ADMIN, true);
  const general = await ask(h);
  assert.doesNotMatch(general.prompt, /OPEN agenda/);
  assert.match(general.prompt, /CONTEXT/);
  await optOut(MEMBER, false);
  await optOut(ADMIN, false);
  const admin = await ask(h, { address: ADMIN });
  for (const piece of ['ANSWER meet less', 'OPEN agenda', 'ADMINS plan']) assert.match(admin.prompt, new RegExp(piece));
  assert.equal((await optOut(MEMBER, 'yes')).status, 400);
});

test('each person can leave their address off exported items, which changes nothing the agent reads', async () => {
  const h = await seeded();
  const leaveOff = (address, unattributed) => ask(h, { path: '/session-agent/attribution', address, body: { unattributed } });
  const statusOf = async (address) => (await ask(h, { path: '/session-agent/status', body: {}, address })).body;
  const before = (await ask(h, { address: ADMIN })).prompt;
  assert.deepEqual((await leaveOff(MEMBER, true)).body, { unattributed: true });
  assert.deepEqual([(await statusOf(MEMBER)).unattributed, (await statusOf(MEMBER)).optedOut], [true, false]);
  assert.equal((await statusOf(PARTICIPANT)).unattributed, false);
  // Their answers are still read: this is about the export's address, not the agent.
  assert.equal((await ask(h, { address: ADMIN })).prompt, before);
  assert.deepEqual((await leaveOff(MEMBER, false)).body, { unattributed: false });
  assert.equal((await statusOf(MEMBER)).unattributed, false);
  // Only the signed-in person's own choice is set: an address sent in the body is not read.
  await ask(h, { path: '/session-agent/attribution', address: MEMBER, body: { unattributed: true, address: PARTICIPANT } });
  assert.deepEqual([(await statusOf(MEMBER)).unattributed, (await statusOf(PARTICIPANT)).unattributed], [true, false]);
  await leaveOff(MEMBER, false);
  assert.equal((await leaveOff(MEMBER, 'yes')).status, 400);
  assert.equal((await leaveOff('agent:delve-town', true)).status, 400);
  const down = async () => ({ ok: false, status: 503, body: {} });
  assert.equal((await ask(h, { path: '/session-agent/attribution', body: { unattributed: true }, deps: { callSessionAgentOptOutStore: down } })).status, 503);
});

const recording = { ...twoAudiences, history: true };
// The session's own store of chats, as its coordinator keeps them. The
// coordinator holds the setting as it is now, which `setting.current` stands for.
const chatStore = () => {
  const { storage } = createDurableStorage();
  const setting = { current: recording };
  const coordinator = { state: { storage }, readSessionConfigAuthority: async () => ({ config: { sessionAgent: setting.current } }) };
  const callSessionAgentHistoryStore = async (env, slug, operation, payload) => {
    const response = await dispatchSessionAgentHistoryStore(coordinator, operation, { slug, ...payload });
    return { ok: response.ok, status: response.status, body: await response.json() };
  };
  return {
    deps: { callSessionAgentHistoryStore, now: () => Date.parse('2026-11-24T23:30:00.000Z') }, kept: () => listSessionAgentHistory(storage), setting,
  };
};

test('each question tells the agent whether this session records chats', async () => {
  assert.match((await ask(await seeded())).prompt, /About this chat: this session does not record chats with you/);
  const kept = await ask(await seeded(recording), { deps: chatStore().deps });
  const STORES = /About this chat: this session stores a chat with you in its records, for its organisers, unless the asker turns that off for a chat/;
  assert.match(kept.prompt, STORES);
  assert.match((await askSignedOut(await seeded())).prompt, /About this chat: this session does not record chats with you/);
  // Someone not signed in is told the same of a session that records, and their chat is stored when they ask for it.
  const store = chatStore();
  const visitor = await askSignedOut(await seeded(recording), { body: { question: 'What do people want?', store: true }, deps: store.deps });
  assert.match(visitor.prompt, STORES);
  assert.equal(visitor.body.stored, true);
  assert.deepEqual((await store.kept()).map(({ question, by, signedOut }) => ({ question, by, signedOut })), [
    { question: 'What do people want?', by: undefined, signedOut: true },
  ]);
});

test('a General answer is told the counts are on the Results page, and a Detailed one is given them', async () => {
  const NOT_GIVEN = /you are not given those counts here, beyond any figure the summary itself states\. Asked for other numbers, say that you are not given them and that the Results page shows them, never that there are none\./;
  const general = await ask(await seeded());
  assert.equal(general.body.answers, 'general');
  assert.match(general.prompt, NOT_GIVEN);
  assert.match((await askSignedOut(await seeded())).prompt, NOT_GIVEN);
  // Three members answered, so a Detailed answer has their answers and their counts to read.
  const three = { loadWorkerCanonicalResultsAnalysisSource: async () => ({
    ok: true,
    snapshot: {
      questions: [{ id: 'q1', prompt: 'What should change?', type: 'text' }],
      responses: ['meet less', 'meet later', 'meet outside'].map((answer, index) => (
        { questionId: 'q1', answer: `ANSWER ${answer}`, participantId: `participant_00${index + 1}` })),
    },
    participantAddresses: new Map([MEMBER, `0x${'7'.repeat(40)}`, `0x${'8'.repeat(40)}`].map((address, index) => [`participant_00${index + 1}`, address])),
  }) };
  const detailed = await ask(await seeded(), { address: MEMBER, deps: three });
  assert.equal(detailed.body.answers, 'detailed');
  assert.match(detailed.prompt, /ANSWER meet less/);
  assert.doesNotMatch(detailed.prompt, NOT_GIVEN);
});

test('nothing asked is kept unless the session stores chats and the asker asked for it', async () => {
  const off = chatStore();
  const h = await seeded();
  const unasked = await ask(h, { body: { question: 'What do people want?', store: true, attribution: 'address', name: 'Sam' }, deps: off.deps });
  assert.equal(unasked.status, 200);
  // A session that stores nothing says nothing about storing.
  assert.equal('stored' in unasked.body, false);
  assert.deepEqual(await off.kept(), []);
  assert.equal((await ask(h, { path: '/session-agent/status', body: {} })).body.recording, false);

  const on = chatStore();
  const stores = await seeded(recording);
  assert.equal((await ask(stores, { path: '/session-agent/status', body: {} })).body.recording, true);
  for (const body of [{ question: 'What do people want?' }, { question: 'What do people want?', store: false, attribution: 'address', name: 'Sam' }]) {
    const reply = await ask(stores, { body, deps: on.deps });
    assert.deepEqual([reply.status, reply.body.stored, reply.body.note], [200, false, undefined]);
  }
  assert.deepEqual(await on.kept(), []);
});

test('a stored chat holds the exchange, and who asked only as far as they chose', async () => {
  const { deps, kept } = chatStore();
  const h = await seeded(recording);
  const question = 'What do people want?';
  const anonymous = await ask(h, { address: MEMBER, body: { question, store: true }, deps });
  assert.deepEqual([anonymous.status, anonymous.body.stored], [200, true]);
  const named = await ask(h, { address: MEMBER, body: { question, store: true, attribution: 'anonymous', name: '  Sam’s agent ' }, deps });
  const withAddress = await ask(h, {
    address: PARTICIPANT.toUpperCase().replace('0X', '0x'), body: { question, store: true, attribution: 'address' }, deps,
  });
  // Someone signed in without an address has none to store.
  const agent = await ask(h, { address: 'agent:delve-town', body: { question, store: true, attribution: 'address' }, deps });
  assert.deepEqual([named.body.stored, withAddress.body.stored, agent.body.stored], [true, true, true]);
  const exchange = (answers, extra = {}) => ({ day: '2026-11-24', answers, question, answer: 'They want shorter meetings.', ...extra });
  // The member's Detailed answers drew on the file locked to their group, so those chats are for that group.
  assert.deepEqual((await kept()).map(({ id, ...entry }) => entry), [
    exchange('detailed', { groups: ['salon'] }),
    exchange('detailed', { groups: ['salon'], name: 'Sam’s agent' }),
    exchange('general', { by: PARTICIPANT }),
    exchange('general'),
  ]);
  // No asker rides along unasked, and how much each answer drew on, which differs by who asks, isn't kept.
  assert.ok(anonymous.body.read.context > 0);
  assert.ok(!JSON.stringify(await kept()).includes(MEMBER));
  assert.ok((await kept()).every((entry) => !('read' in entry)));
  // Only the signed-in person's own address is ever stored: one sent in the body is not read.
  await ask(h, { address: PARTICIPANT, body: { question, store: true, attribution: 'address', address: ADMIN, by: ADMIN }, deps });
  assert.equal((await kept()).at(-1).by, PARTICIPANT);
});

test('a stored chat says whom its answer was fit for: an admin’s, a results admin’s, or a group’s', async () => {
  const { deps, kept } = chatStore();
  const h = await seeded(recording);
  h.state.config.resultsAdminAddresses = [PARTICIPANT];
  const body = { question: 'What do people want?', store: true };
  // An admin's answer may hold admins-only context and thinly answered questions.
  const admin = await ask(h, { address: ADMIN, body, deps });
  assert.match(admin.prompt, /ADMINS plan/);
  // A results admin's may hold results not yet open to everyone, whatever style they are answered in.
  const builder = await ask(h, { address: PARTICIPANT, body, deps });
  assert.equal(builder.body.answers, 'general');
  const member = await ask(h, { address: MEMBER, body, deps });
  assert.match(member.prompt, /GROUP notes/);
  assert.deepEqual((await kept()).map(({ answers, scope, groups }) => ({ answers, scope, groups })), [
    { answers: 'detailed', scope: 'admin', groups: undefined },
    { answers: 'general', scope: 'admin', groups: undefined },
    { answers: 'detailed', scope: undefined, groups: ['salon'] },
  ]);
});

test('a chat whose answer comes back after recording was turned off is not kept', async () => {
  const { deps, kept, setting } = chatStore();
  const h = await seeded(recording);
  // The admin turns recording off while the AI is answering: the route's own view is from before.
  setting.current = twoAudiences;
  const reply = await ask(h, { body: { question: 'What do people want?', store: true }, deps });
  assert.deepEqual([reply.status, reply.body.answer, reply.body.stored], [200, 'They want shorter meetings.', false]);
  assert.match(reply.body.note, /This chat wasn’t stored: the session no longer records chats\./);
  assert.deepEqual(await kept(), []);
});

test('a question that may name someone is answered but not kept, and a failed write never fails the answer', async () => {
  const { deps, kept } = chatStore();
  const h = await seeded(recording);
  const mail = ['dee', 'mail.example'].join('@');
  for (const question of [`What did ${mail} say?`, `Is ${MEMBER} for it?`, 'Call 07700 900123?']) {
    const reply = await ask(h, { body: { question, store: true }, deps });
    assert.deepEqual([reply.status, reply.body.answer, reply.body.stored], [200, 'They want shorter meetings.', false], question);
    assert.match(reply.body.note, /This chat wasn’t stored: the question holds an address, an email or a long number\./);
  }
  assert.deepEqual(await kept(), []);
  for (const callSessionAgentHistoryStore of [
    async () => { throw new Error('coordinator down'); },
    async () => ({ ok: false, status: 503, body: {} }),
  ]) {
    const reply = await ask(h, { body: { question: 'What do people want?', store: true }, deps: { ...deps, callSessionAgentHistoryStore } });
    assert.deepEqual([reply.status, reply.body.answer, reply.body.stored], [200, 'They want shorter meetings.', false]);
    assert.match(reply.body.note, /This chat couldn’t be stored just now\./);
  }
});

test('what to store is checked before the AI is asked', async () => {
  const { deps, kept } = chatStore();
  for (const h of [await seeded(recording), await seeded()]) {
    for (const [extra, error] of [
      [{ store: 'yes' }, 'Say whether to store this chat.'],
      [{ store: true, attribution: 'name' }, 'A stored chat carries your address or no address.'],
      [{ store: true, name: 7 }, 'A name must be text.'],
      [{ store: true, name: 'x'.repeat(61) }, 'A name can be at most 60 characters.'],
    ]) {
      const refused = await ask(h, { body: { question: 'What do people want?', ...extra }, deps });
      assert.deepEqual([refused.status, refused.body.error, refused.calls.ai.length, refused.calls.rate.length], [400, error, 0, 0]);
    }
  }
  const longest = await ask(await seeded(recording), { body: { question: 'What do people want?', store: true, name: 'x'.repeat(60) }, deps });
  assert.equal(longest.body.stored, true);
  assert.equal((await kept()).length, 1);
});

// Someone who isn't signed in: no address, the scopes a first sign-in would be given, and a network address to count.
const NETWORK = 'anon:203.0.113.9';
const askSignedOut = async (h, {
  path = '/session-agent/ask',
  body = { question: 'What do people want?' },
  scopes = { ai: true, storage: true },
  limits = () => true,
  deps = {},
} = {}) => {
  const calls = { ai: [], rate: [] };
  const response = await dispatchSessionAgentRoute({
    path, body, config: h.state.config, slug: 'salon', address: '', env: h.env, headers: {}, scopes, signedOut: { identity: NETWORK },
    deps: {
      ...h.deps,
      resolveAuthenticatedRouteSecrets,
      evaluateAuthenticatedRoutePreflight: async () => { throw new Error('a signed-out question has no sign-in to check'); },
      checkRateLimit: async ({ address, limit, route }) => { calls.rate.push([address, limit, route]); return limits({ address, route }); },
      isWorkerGroupMember: async () => ({ ok: false, status: 403, reason: 'worker_group_membership_denied' }),
      evaluateResultsAnalysisViewerEligibility: () => ({ ok: true }),
      readPublishedResultsAnalysisArtifact: async () => ({
        ok: true, artifact: { sections: { overview: { available: true, overview: 'RESULTS: shorter meetings.' } } },
      }),
      loadWorkerCanonicalResultsAnalysisSource: async () => ({
        ok: true,
        snapshot: {
          questions: [{ id: 'q1', prompt: 'What should change?', type: 'text' }],
          responses: [{ questionId: 'q1', answer: 'ANSWER meet less', participantId: 'participant_001' }],
        },
        participantAddresses: new Map([['participant_001', MEMBER]]),
      }),
      proxyAnthropic: async ({ payload }) => { calls.ai.push(payload); return json({ completion: 'They want shorter meetings.' }); },
      ...deps,
    },
  });
  const prompt = calls.ai[0]?.messages.map((message) => message.content).join('\n') || '';
  return { status: response.status, body: await response.json(), calls, prompt };
};

test('someone not signed in is answered as a first sign-in would be, with General answers only', async () => {
  const h = await seeded();
  const status = await askSignedOut(h, { path: '/session-agent/status', body: {} });
  assert.deepEqual(status.body, { on: true, answers: 'general', audience: 1, optedOut: false, recording: false, signedOut: true });
  const reply = await askSignedOut(h);
  assert.deepEqual([reply.status, reply.body.answer, reply.body.answers], [200, 'They want shorter meetings.', 'general']);
  // The shared material only: no member's answer, nothing locked to a group, nothing for admins.
  for (const piece of ['CONTEXT for everyone', 'OPEN agenda', 'RESULTS: shorter meetings']) assert.match(reply.prompt, new RegExp(piece));
  assert.doesNotMatch(reply.prompt, /ANSWER|GROUP notes|ADMINS plan/);

  // Even where everyone signed in gets Detailed answers, someone not signed in gets General.
  const detailed = await seeded({ audiences: [{ who: everyone, answers: 'detailed' }] });
  assert.equal((await ask(detailed)).body.answers, 'detailed');
  const general = await askSignedOut(detailed);
  assert.deepEqual([general.status, general.body.answers], [200, 'general']);
  assert.doesNotMatch(general.prompt, /ANSWER|GROUP notes/);
  assert.equal((await askSignedOut(detailed, { path: '/session-agent/status', body: {} })).body.answers, 'general');
});

test('a sign-in is asked for where the setting is off, the session keeps people out, or only groups may ask', async () => {
  const signIn = { error: 'Sign in to ask the Session Agent.', reason: 'session_agent_sign_in_required' };
  for (const [label, h, options] of [
    ['turned off by an admin', await seeded({ ...twoAudiences, anyoneCanAsk: false }), {}],
    // No one signed out has answered: they sign in, and answer, first.
    ['only people who have answered may ask', await seeded({ ...twoAudiences, askersMustHaveAnswered: true }), {}],
    ['only a group may ask', await seeded({ audiences: [{ who: salonMembers, answers: 'detailed' }] }), {}],
    // The session's sign-in rule would not let them in, so a first sign-in is given nothing.
    ['the session admits only some', await seeded(), { scopes: {} }],
    ['the session gives a sign-in no AI', await seeded(), { scopes: { storage: true } }],
  ]) {
    const refused = await askSignedOut(h, options);
    assert.deepEqual([refused.status, refused.body, refused.calls.ai.length, refused.calls.rate.length], [401, signIn, 0, 0], label);
    const status = await askSignedOut(h, { ...options, path: '/session-agent/status', body: {} });
    assert.deepEqual([status.status, status.body.answers, status.body.signedOut], [200, null, true], label);
  }
  // A session's own AI endpoint takes nothing from someone who isn't signed in, as on the Worker's other routes.
  const own = await seeded();
  own.state.config.ai = { mode: 'custom', models: { fast: { provider: 'custom', model: 'own-model' }, thinking: { provider: 'custom', model: 'own-model' } } };
  let reached = 0;
  const custom = await askSignedOut(own, { deps: { proxyCustomRPC: async () => { reached += 1; return json({ completion: 'From the session’s own endpoint.' }); } } });
  assert.deepEqual([custom.status, custom.body, custom.calls.rate.length, reached], [401, signIn, 0, 0]);
  assert.equal((await askSignedOut(own, { path: '/session-agent/status', body: {} })).body.answers, null);
  // A check that can't be made is an outage, not a refusal to sign in over.
  const down = await askSignedOut(await seeded({ audiences: [{ who: salonMembers, answers: 'detailed' }, { who: everyone, answers: 'general' }] }), {
    deps: { isWorkerGroupMember: async () => ({ ok: false, status: 503, reason: 'worker_group_store_unavailable' }) },
  });
  assert.deepEqual([down.status, down.calls.ai.length], [503, 0]);
  // Neither switch is theirs to set.
  for (const [path, body] of [['/session-agent/opt-out', { optedOut: true }], ['/session-agent/attribution', { unattributed: true }]]) {
    assert.equal((await askSignedOut(await seeded(), { path, body })).status, 401, path);
  }
});

test('signed-out questions are counted by network and for the whole session, after everything else has passed', async () => {
  const h = await seeded();
  const reply = await askSignedOut(h);
  assert.equal(reply.status, 200);
  // Both are the Session Agent's own counts: neither the session's other signed-out AI use nor anyone's
  // signed-in use shares them, so one can't use up the other.
  assert.deepEqual(reply.calls.rate, [
    [NETWORK, SESSION_AGENT_SIGNED_OUT.perNetworkPerDay, 'session-agent-signed-out'],
    ['anon:everyone', SESSION_AGENT_SIGNED_OUT.perSessionPerDay, 'session-agent-signed-out-all'],
  ]);
  assert.deepEqual([SESSION_AGENT_SIGNED_OUT.perNetworkPerDay, SESSION_AGENT_SIGNED_OUT.perSessionPerDay], [10, 300]);
  // A session's own daily limit for a network address that isn't signed in, when lower, is kept;
  // its limits for signed-in people say nothing about visitors.
  h.state.config.limits = { perAnonymousIpPerDay: 3, perWalletPerDay: 200, aiPerWalletPerDay: 2 };
  assert.deepEqual((await askSignedOut(h)).calls.rate[0], [NETWORK, 3, 'session-agent-signed-out']);
  h.state.config.limits = { perAnonymousIpPerDay: 50, aiPerWalletPerDay: 2 };
  assert.deepEqual((await askSignedOut(h)).calls.rate[0], [NETWORK, 10, 'session-agent-signed-out']);
  h.state.config.limits = { aiPerWalletPerDay: 2 };
  assert.deepEqual((await askSignedOut(h)).calls.rate[0], [NETWORK, 10, 'session-agent-signed-out']);

  const over = { error: 'The Session Agent has answered all it can today for people who aren’t signed in. Sign in to ask, or try again tomorrow.', reason: 'session_agent_signed_out_limit' };
  for (const used of ['session-agent-signed-out', 'session-agent-signed-out-all']) {
    const refused = await askSignedOut(h, { limits: ({ route }) => route !== used });
    assert.deepEqual([refused.status, refused.body, refused.calls.ai.length], [429, over, 0], used);
  }
  const uncounted = await askSignedOut(h, { limits: () => null });
  assert.deepEqual([uncounted.status, uncounted.calls.ai.length], [503, 0]);
  // Nothing is counted for a question that is refused anyway.
  for (const body of [{ question: ' ' }, { question: 'x'.repeat(501) }, { question: 'Why?', store: 'yes' }]) {
    const refused = await askSignedOut(h, { body });
    assert.deepEqual([refused.status, refused.calls.rate.length, refused.calls.ai.length], [400, 0, 0], JSON.stringify(body).slice(0, 40));
  }
  h.state.config.sessionEndsAt = '2020-01-01T00:00:00.000Z';
  const ended = await askSignedOut(h);
  assert.deepEqual([ended.status, ended.calls.rate.length], [410, 0]);
  assert.equal((await askSignedOut(h, { path: '/session-agent/status', body: {} })).body.closed, 'session_ended');
});

test('a signed-out chat is stored only if asked, and never with an address', async () => {
  const { deps, kept } = chatStore();
  const h = await seeded(recording);
  assert.equal((await askSignedOut(h, { path: '/session-agent/status', body: {} })).body.recording, true);
  const stored = await askSignedOut(h, { body: { question: 'What do people want?', store: true, attribution: 'address', name: 'A visitor' }, deps });
  assert.deepEqual([stored.status, stored.body.stored], [200, true]);
  const unasked = await askSignedOut(h, { deps });
  assert.equal(unasked.body.stored, false);
  const entries = await kept();
  // Marked as asked without signing in, so an admin can tell it from a member's chat with no address.
  assert.deepEqual(entries.map(({ question, name, by, answers, signedOut }) => ({ question, name, by, answers, signedOut })), [
    { question: 'What do people want?', name: 'A visitor', by: undefined, answers: 'general', signedOut: true },
  ]);
  await ask(h, { body: { question: 'What do people want?', store: true }, deps });
  assert.equal('signedOut' in (await kept()).at(-1), false);
  // The network address the limit counts is never written with the chat.
  assert.ok(!JSON.stringify(entries).includes('203.0.113.9'));
});

test('answers without an address stay out, and no question goes ahead when opt-outs can’t be read', async () => {
  const h = await seeded();
  const anonymous = await ask(h, {
    address: ADMIN,
    deps: {
      loadWorkerCanonicalResultsAnalysisSource: async () => ({
        ok: true,
        snapshot: {
          questions: [{ id: 'q1', prompt: 'What should change?', type: 'text' }],
          responses: [{ questionId: 'q1', answer: 'ANSWER from no one', participantId: 'participant_001' }],
        },
        participantAddresses: new Map(),
      }),
    },
  });
  assert.doesNotMatch(anonymous.prompt, /ANSWER/);
  const down = async () => ({ ok: false, status: 503, body: {} });
  const refused = await ask(h, { deps: { callSessionAgentOptOutStore: down } });
  assert.equal(refused.status, 503);
  assert.deepEqual(refused.calls.ai, []);
  assert.equal((await ask(h, { path: '/session-agent/status', body: {}, deps: { callSessionAgentOptOutStore: down } })).status, 503);
  assert.equal((await ask(h, { path: '/session-agent/opt-out', body: { optedOut: true }, deps: { callSessionAgentOptOutStore: down } })).status, 503);
});

test('a Detailed answer counts every member’s choice, leaving out anyone who turned that off', async () => {
  const h = await seeded();
  const members = Array.from({ length: 6 }, (_, index) => [`participant_00${index + 1}`, `0x${String(index + 4).repeat(40)}`]);
  const snapshot = {
    questions: [
      { id: 'q1', prompt: 'Meet less?', type: 'binary' },
      { id: 'q2', prompt: 'Which days?', type: 'multichoice' },
      { id: 'q3', prompt: 'What should change?', type: 'text' },
      { id: 'q4', prompt: 'Meetings run well.', type: 'rating', scale: { min: 1, max: 5, minLabel: 'Strongly agree', maxLabel: '5' } },
    ],
    responses: members.flatMap(([participantId], index) => [
      { questionId: 'q1', participantId, answer: index < 4 ? 'Agree' : 'Disagree', ...(index === 0 ? { additional: 'COMMENT too many' } : {}) },
      { questionId: 'q2', participantId, answer: index % 2 ? ['Monday'] : ['Monday', 'Friday'] },
      { questionId: 'q3', participantId, answer: `WRITTEN ${index}` },
      { questionId: 'q4', participantId, answer: index < 5 ? '1' : '5' },
      { questionId: 'gone', participantId, answer: 'ORPHAN' },
    ]),
  };
  const deps = {
    loadWorkerCanonicalResultsAnalysisSource: async () => ({ ok: true, snapshot, participantAddresses: new Map(members) }),
  };
  const answersIn = ({ prompt }) =>
    JSON.parse(prompt.slice(prompt.indexOf('<member_answers>') + '<member_answers>'.length, prompt.indexOf('</member_answers>')));
  const all = await ask(h, { address: ADMIN, deps });
  const [meet, days, change, run] = answersIn(all);
  assert.deepEqual(meet, { question: 'Meet less?', answered: 6, counts: { Agree: 4, Disagree: 2 }, written: ['COMMENT too many'] });
  assert.deepEqual(days, { question: 'Which days?', answered: 6, counts: { Monday: 6, Friday: 3 } });
  // What members wrote comes in an order drawn for each question asked.
  assert.deepEqual({ ...change, written: [...change.written].sort() }, {
    question: 'What should change?', answered: 6, written: [0, 1, 2, 3, 4, 5].map((index) => `WRITTEN ${index}`),
  });
  // A rating's counts say what its numbers mean; a label that only repeats the number is left out.
  assert.deepEqual(run, { question: 'Meetings run well.', scale: '1 (Strongly agree) to 5', answered: 6, counts: { 1: 5, 5: 1 } });
  assert.equal(all.body.read.answers, 24);
  assert.doesNotMatch(all.prompt, /ORPHAN|participant_/);

  // The first member, who agreed and commented, turns it off.
  await ask(h, { path: '/session-agent/opt-out', address: members[0][1], body: { optedOut: true } });
  const without = answersIn(await ask(h, { address: ADMIN, deps }));
  assert.deepEqual(without[0], { question: 'Meet less?', answered: 5, counts: { Agree: 3, Disagree: 2 } });
  assert.deepEqual(without[1].counts, { Monday: 5, Friday: 2 });
  assert.equal(without[2].written.includes('WRITTEN 0'), false);
});

test('a question reads the session’s saved links in the background, never an address it names, and never waits on them', async () => {
  const h = await seeded();
  const ESSAY = 'https://essays.example/commons';
  h.state.config.sessionContext = { title: 'Context', paragraphs: [], links: [{ label: 'The essay', url: ESSAY }] };
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  const calls = [];
  // The reader the runtime binds, with a page that doesn't answer until released.
  const readSessionLinks = (value) => {
    calls.push(Object.keys(value).sort());
    return readSessionLinksBoundary({ ...value, deps: { ...h.deps, safeFetch: async (url) => {
      h.pageCalls.push(String(url));
      await held;
      return new Response('<p>The commons essay.</p>', { headers: { 'content-type': 'text/html' } });
    } } });
  };
  const answer = await ask(h, { body: { question: 'What does https://elsewhere.example/page say?' }, deps: { readSessionLinks } });
  assert.equal(answer.status, 200);
  // Given only the session, never the question; the answer went out while the page was still loading.
  assert.deepEqual(calls, [['config', 'env', 'slug']]);
  release();
  await h.settled();
  assert.deepEqual(h.pageCalls, [ESSAY]);
  const listed = (await h.list(PARTICIPANT)).filter((item) => item.metadata.tags.some((tag) => tag.value === ESSAY));
  assert.equal(listed.length, 1);
  // A refused question reads nothing.
  calls.length = 0;
  await ask(h, { body: { question: '' }, deps: { readSessionLinks } });
  assert.deepEqual(calls, []);
});

// A group's own agent: the same route with a group named. `circle` and `other`
// each have members, and each member answered the one question everyone got.
const OTHER = `0x${'4'.repeat(40)}`;
const CIRCLE = [MEMBER, `0x${'5'.repeat(40)}`, `0x${'6'.repeat(40)}`];
const OTHERS = [OTHER, `0x${'7'.repeat(40)}`, `0x${'8'.repeat(40)}`];
const MEMBERS = { circle: CIRCLE, other: OTHERS };
const groupAgent = (groupId, setting = { audiences: [{ who: everyone, answers: 'detailed' }] }) => ({ groupId, ...setting });
// Each group's setting as its record holds it, and the session letting groups have agents.
const agentOf = (h) => async ({ groupId }) => {
  const { groupId: found, ...setting } = h.groupAgents.find((agent) => agent.groupId === groupId) || {};
  return found ? setting : null;
};
const groupDeps = (calls = []) => ({
  isWorkerGroupMember: async ({ groupId, requesterAddress }) => (MEMBERS[groupId]?.includes(requesterAddress)
    ? { ok: true }
    : { ok: false, status: 403, reason: 'worker_group_membership_denied' }),
  listWorkerGroupMembers: async (args) => {
    calls.push(args);
    return MEMBERS[args.groupId]
      ? { ok: true, members: MEMBERS[args.groupId].map((address) => ({ principal: { kind: 'evm_address', address } })), nextCursor: '' }
      : { ok: false, status: 404, reason: 'worker_group_not_found' };
  },
  loadWorkerCanonicalResultsAnalysisSource: async () => {
    const everyoneAsked = [...CIRCLE, ...OTHERS];
    return {
      ok: true,
      snapshot: {
        questions: [{ id: 'q1', prompt: 'What should change?', type: 'text' }, { id: 'q2', prompt: 'What should stay?', type: 'text' }],
        responses: [
          ...everyoneAsked.map((address, index) => ({
            questionId: 'q1', answer: `${CIRCLE.includes(address) ? 'CIRCLEVIEW' : 'OTHERVIEW'} ${index}`, participantId: `p${index}`,
          })),
          // Two of the circle and one of the other group answered the second question: three in all.
          { questionId: 'q2', answer: 'CIRCLEKEEP 0', participantId: 'p0' },
          { questionId: 'q2', answer: 'CIRCLEKEEP 1', participantId: 'p1' },
          { questionId: 'q2', answer: 'OTHERKEEP 3', participantId: 'p3' },
        ],
      },
      participantAddresses: new Map(everyoneAsked.map((address, index) => [`p${index}`, address])),
    };
  },
});
const groupSeeded = async (groupAgents = [groupAgent('circle'), groupAgent('other')]) => {
  const h = await seeded(null);
  await idOf(await h.uploadFile({
    name: 'other.txt', type: 'text/plain', bytes: encode('ELSEWHERE notes'), extra: { accessConditions: JSON.stringify(groupLockedAccess(['other'])) },
  }));
  // The base session's own group file belongs to neither group here.
  await idOf(await h.uploadFile({
    name: 'circle.txt', type: 'text/plain', bytes: encode('CIRCLE notes'), extra: { accessConditions: JSON.stringify(groupLockedAccess(['circle'])) },
  }));
  h.groupAgents = groupAgents;
  h.state.config.groupAgents = { answers: 'detailed' };
  return h;
};
const askGroup = (h, groupId, { body = {}, path = '/group-agent/ask', deps = {}, ...rest } = {}) => ask(h, {
  path, body: path.endsWith('/status') ? { groupId } : { groupId, question: 'What do people want?', ...body }, deps: { ...groupDeps(), readWorkerGroupAgent: agentOf(h), ...deps }, ...rest,
});

test('a group’s agent is on only for a group the setting names, and its routes need the group named', async () => {
  const h = await groupSeeded([groupAgent('circle')]);
  const status = async (groupId, address = MEMBER) => (await askGroup(h, groupId, { path: '/group-agent/status', address })).body;
  assert.deepEqual(await status('circle'), { on: true, answers: 'detailed', audience: 0, optedOut: false, unattributed: false, recording: false });
  // The group is named as groups are everywhere: trimmed and in lower case.
  assert.equal((await status(' Circle ')).on, true);
  assert.deepEqual(await status('other', OTHER), { on: false, answers: null, audience: null });
  const off = await askGroup(h, 'other', { address: OTHER });
  assert.deepEqual([off.status, off.body, off.calls.ai], [403, { error: 'This group has no agent.', reason: 'session_agent_off' }, []]);
  for (const groupId of [undefined, '', 'not a group', 7, ['circle'], { id: 'circle' }]) {
    for (const path of ['/group-agent/status', '/group-agent/ask']) {
      const refused = await askGroup(h, groupId, { path });
      assert.deepEqual([refused.status, refused.body.reason, refused.calls.ai], [400, 'group_agent_group_required', []], `${path} ${JSON.stringify(groupId)}`);
    }
  }
  // A group's agent is not the session's: neither setting turns the other on.
  assert.deepEqual((await ask(h, { path: '/session-agent/status', body: {} })).body, { on: false, answers: null, audience: null });
  const sessionOnly = await seeded();
  assert.deepEqual((await askGroup(sessionOnly, 'circle', { path: '/group-agent/status', address: MEMBER })).body, { on: false, answers: null, audience: null });
});

test('a session’s admins decide whether groups have agents, and the most those give', async () => {
  const h = await groupSeeded();
  // No setting in the session: no group's agent answers anyone, an admin included, and no record is read.
  delete h.state.config.groupAgents;
  const unread = { readWorkerGroupAgent: async () => assert.fail('no group record is read') };
  for (const address of [MEMBER, ADMIN]) {
    assert.deepEqual((await askGroup(h, 'circle', { path: '/group-agent/status', address, deps: unread })).body, { on: false, answers: null, audience: null });
    const off = await askGroup(h, 'circle', { address, deps: unread });
    assert.deepEqual([off.status, off.body.reason, off.calls.ai], [403, 'session_agent_off', []], address);
  }
  // General at most: the group's own Detailed audience gives General, and no member's answer is read.
  h.state.config.groupAgents = { answers: 'general' };
  const capped = await askGroup(h, 'circle', { address: MEMBER });
  assert.deepEqual([capped.status, capped.body.answers], [200, 'general']);
  assert.match(capped.prompt, /CIRCLE notes/);
  assert.doesNotMatch(capped.prompt, /CIRCLEVIEW|OTHERVIEW/);
  assert.equal((await askGroup(h, 'circle', { path: '/group-agent/status', address: MEMBER })).body.answers, 'general');
  // A session admin, who may read every answer anyway, is answered as before.
  assert.equal((await askGroup(h, 'circle', { address: ADMIN })).body.answers, 'detailed');
  // A setting that isn't one allows nothing.
  h.state.config.groupAgents = { answers: 'everything' };
  assert.equal((await askGroup(h, 'circle', { address: MEMBER })).status, 403);
  // A group record that can't be read leaves the answer unknown.
  h.state.config.groupAgents = { answers: 'detailed' };
  const down = await askGroup(h, 'circle', { address: MEMBER, deps: { readWorkerGroupAgent: async () => { throw new Error('KV is down'); } } });
  assert.deepEqual([down.status, down.calls.ai], [503, []]);
});

test('only a group’s members and admins may ask its agent, whatever its audiences say', async () => {
  const h = await groupSeeded();
  const member = await askGroup(h, 'circle', { address: MEMBER });
  assert.deepEqual([member.status, member.body.answers, member.body.audience], [200, 'detailed', 0]);
  const admin = await askGroup(h, 'circle', { address: ADMIN });
  assert.deepEqual([admin.status, admin.body.answers, admin.body.audience], [200, 'detailed', 'admin']);
  // Someone in no group, whom the audience ("anyone signed in") would admit, and a member of another group. Each is
  // told what they are told of a group that has no agent, or that isn't there: no reply says which groups exist.
  const noAgent = [403, { error: 'This group has no agent.', reason: 'session_agent_off' }, []];
  const offStatus = { on: false, answers: null, audience: null };
  for (const address of [PARTICIPANT, OTHER]) {
    for (const groupId of ['circle', 'no-such-group']) {
      const refused = await askGroup(h, groupId, { address, body: { store: true } });
      assert.deepEqual([refused.status, refused.body, refused.calls.ai], noAgent, `${address} ${groupId}`);
      assert.deepEqual((await askGroup(h, groupId, { path: '/group-agent/status', address })).body, offStatus, `${address} ${groupId}`);
    }
  }
  // In an ended session too, where a member's status still says the agent is there.
  const endsAt = h.state.config.sessionEndsAt;
  h.state.config.sessionEndsAt = '2020-01-01T00:00:00.000Z';
  assert.deepEqual((await askGroup(h, 'circle', { path: '/group-agent/status', address: OTHER })).body, offStatus);
  const closed = (await askGroup(h, 'circle', { path: '/group-agent/status', address: MEMBER })).body;
  assert.deepEqual([closed.on, closed.answers, closed.closed], [true, null, 'session_ended']);
  for (const groupId of ['circle', 'no-such-group']) assert.equal((await askGroup(h, groupId, { address: OTHER })).status, (await askGroup(h, 'circle', { address: MEMBER })).status);
  h.state.config.sessionEndsAt = endsAt;
  // And in one with AI turned off, where no sign-in holds the AI scope: a member and a session admin are told
  // why the agent answers no one, as the Session Agent's status tells them, and everyone else nothing.
  h.state.config.scopes = { ai: false };
  const noAi = { scopes: { ai: false, storage: true }, current: { ai: false } };
  for (const address of [MEMBER, ADMIN]) {
    const off = (await askGroup(h, 'circle', { path: '/group-agent/status', address, ...noAi })).body;
    assert.deepEqual(off, { on: true, answers: null, audience: null, optedOut: false, unattributed: false, recording: false, closed: 'ai_disabled' }, address);
  }
  for (const groupId of ['circle', 'no-such-group']) {
    assert.deepEqual((await askGroup(h, groupId, { path: '/group-agent/status', address: OTHER, ...noAi })).body, offStatus, groupId);
    assert.deepEqual((await askGroup(h, groupId, { path: '/group-agent/status', address: ADMIN, ...noAi })).body.on, groupId === 'circle', groupId);
    // A question is refused for the same reason whoever asks and whatever group they name.
    for (const address of [MEMBER, OTHER]) {
      const refused = await askGroup(h, groupId, { address, ...noAi });
      assert.deepEqual([refused.status, refused.body.reason, refused.calls.ai], [403, 'ai_disabled', []], `${address} ${groupId}`);
    }
  }
  h.state.config.scopes = {};
  // A session admin is told the same of a group with no agent.
  const none = await askGroup(h, 'no-such-group', { address: ADMIN });
  assert.deepEqual([none.status, none.body, none.calls.ai], noAgent);
  // The other group's member asks their own group's agent.
  assert.equal((await askGroup(h, 'other', { address: OTHER })).status, 200);
  assert.equal((await askGroup(h, 'other', { address: MEMBER })).status, 403);
  // Membership that can't be checked refuses with 503, as an audience's does.
  const down = { isWorkerGroupMember: async () => { throw new Error('coordinator down'); } };
  assert.equal((await askGroup(h, 'circle', { address: MEMBER, deps: down })).status, 503);
  assert.equal((await askGroup(h, 'circle', { path: '/group-agent/status', address: MEMBER, deps: down })).status, 503);
  // No one asks a group's agent without signing in.
  const visitor = await dispatchSessionAgentRoute({
    path: '/group-agent/ask', body: { groupId: 'circle', question: 'What do people want?' }, config: h.state.config, slug: h.state.config.slug, address: '',
    env: h.env, headers: {}, scopes: { ai: true }, deps: { ...h.deps, ...groupDeps() }, signedOut: { identity: 'anon:203.0.113.7' },
  });
  assert.deepEqual([visitor.status, (await visitor.json()).reason], [401, 'session_agent_sign_in_required']);
});

test('a group’s audiences choose among its members and never admit anyone else', async () => {
  const hosts = { match: 'any', conditions: [{ kind: 'worker_group', groupIds: ['other'] }] };
  const h = await groupSeeded([groupAgent('circle', { audiences: [{ who: hosts, answers: 'detailed' }] })]);
  // A member of the circle whom its one audience doesn't admit is told so.
  const unmatched = await askGroup(h, 'circle', { address: MEMBER });
  assert.deepEqual([unmatched.status, unmatched.body, unmatched.calls.ai], [
    403, { error: 'This group’s agent isn’t open to you.', reason: 'session_agent_not_admitted' }, [],
  ]);
  assert.deepEqual((await askGroup(h, 'circle', { path: '/group-agent/status', address: MEMBER })).body, {
    on: true, answers: null, audience: null, optedOut: false, unattributed: false, recording: false,
  });
  // The audience's own group, who are not in the circle, are outsiders still.
  const outside = await askGroup(h, 'circle', { address: OTHER });
  assert.deepEqual([outside.status, outside.body.reason, outside.calls.ai], [403, 'session_agent_off', []]);
  const general = await groupSeeded([groupAgent('circle', { audiences: [{ who: everyone, answers: 'general' }] })]);
  const reply = await askGroup(general, 'circle', { address: MEMBER });
  assert.deepEqual([reply.status, reply.body.answers], [200, 'general']);
  // General answers read no one's answers, so the group's members are not listed.
  assert.doesNotMatch(reply.prompt, /CIRCLEVIEW|OTHERVIEW/);
});

test('a group’s agent reads every answer or none: a large session’s sample is never read for it', async () => {
  const h = await groupSeeded();
  const whole = groupDeps().loadWorkerCanonicalResultsAnalysisSource;
  const asked = [];
  const circle = await askGroup(h, 'circle', { address: MEMBER, deps: {
    loadWorkerCanonicalResultsAnalysisSource: async (args) => { asked.push(args.sample); return whole(args); } } });
  assert.match(circle.prompt, /CIRCLEVIEW 0/);
  // The Session Agent's own reading may take a sample; a group's asks for every answer.
  h.state.config.sessionAgent = { audiences: [{ who: everyone, answers: 'detailed' }] };
  await ask(h, { address: MEMBER, deps: { loadWorkerCanonicalResultsAnalysisSource: async (args) => { asked.push(args.sample); return whole(args); } } });
  assert.deepEqual(asked, [false, 'written']);
  // Where the session is too large to read whole, the group's agent answers from its files and says so.
  const tooLarge = await askGroup(h, 'circle', { address: MEMBER, deps: { loadWorkerCanonicalResultsAnalysisSource: async () => ({
    ok: false, status: 503, reason: 'results_analysis_snapshot_limit', limit: 'rows' }) } });
  assert.equal(tooLarge.status, 200);
  assert.match(tooLarge.prompt, /CIRCLE notes/);
  assert.doesNotMatch(tooLarge.prompt, /CIRCLEVIEW|OTHERVIEW/);
  assert.match(tooLarge.body.note, /weren’t read/);
  // A sample that came back all the same holds anyone's answers, so none of it is read.
  const sampled = await askGroup(h, 'circle', { address: MEMBER, deps: { loadWorkerCanonicalResultsAnalysisSource: async (args) => ({
    ...(await whole(args)), tally: { people: new Set(), questions: {} } }) } });
  assert.equal(sampled.status, 200);
  assert.doesNotMatch(sampled.prompt, /CIRCLEVIEW|OTHERVIEW|CIRCLEKEEP|OTHERKEEP/);
  assert.match(sampled.body.note, /weren’t read/);
});

// Who must have answered before asking is the session's to say, for every group's agent with its own.
test('a group’s agent asks members to answer first where the session does, or where the group does', async () => {
  const open = groupAgent('circle');
  const strict = groupAgent('circle', { audiences: [{ who: everyone, answers: 'detailed' }], askersMustHaveAnswered: true });
  const GROUP_ANSWER_FIRST = { on: true, answers: null, audience: null, optedOut: false, unattributed: false, recording: false, answerFirst: true };
  for (const [name, agent, sessionAgent] of [
    ['the session’s rule', open, answeredOnly],
    ['the group’s rule', strict, twoAudiences],
    ['the group’s rule, with no Session Agent', strict, undefined],
    ['both', strict, answeredOnly],
  ]) {
    const h = await groupSeeded([agent]);
    h.state.config.sessionAgent = sessionAgent;
    const seen = answeredBy();
    const refused = await askGroup(h, 'circle', { address: MEMBER, deps: seen.deps });
    assert.deepEqual([refused.status, refused.body, refused.calls.ai], [403, ANSWER_FIRST, []], name);
    assert.deepEqual(seen.read, [[h.state.config.slug, MEMBER]], name);
    assert.deepEqual((await askGroup(h, 'circle', { path: '/group-agent/status', address: MEMBER, deps: seen.deps })).body, GROUP_ANSWER_FIRST, name);
    // An answer anywhere in the session counts, and an admin tries the agent out without one.
    const answered = answeredBy(MEMBER);
    assert.equal((await askGroup(h, 'circle', { address: MEMBER, deps: answered.deps })).status, 200, name);
    assert.equal((await askGroup(h, 'circle', { path: '/group-agent/status', address: MEMBER, deps: answered.deps })).body.answers, 'detailed', name);
    assert.equal((await askGroup(h, 'circle', { address: ADMIN, deps: seen.deps })).status, 200, name);
    // Someone outside the group learns nothing of it, answered or not.
    const outside = await askGroup(h, 'circle', { address: OTHER, deps: answeredBy(OTHER).deps });
    assert.deepEqual([outside.status, outside.body.reason], [403, 'session_agent_off'], name);
  }
  // Where neither asks it, nobody's answers are looked up.
  const free = await groupSeeded([open]);
  free.state.config.sessionAgent = twoAudiences;
  const seen = answeredBy();
  assert.equal((await askGroup(free, 'circle', { address: MEMBER, deps: seen.deps })).status, 200);
  assert.deepEqual(seen.read, ['payment']);
});

test('a group’s agent reads its own members’ answers and never anyone else’s', async () => {
  const h = await groupSeeded();
  const listed = [];
  const circle = await askGroup(h, 'circle', { address: MEMBER, deps: groupDeps(listed) });
  assert.equal(circle.status, 200);
  assert.deepEqual(listed.map(({ groupId, slug, light }) => [groupId, slug, light]), [['circle', h.state.config.slug, true]]);
  for (const index of [0, 1, 2]) assert.match(circle.prompt, new RegExp(`CIRCLEVIEW ${index}`));
  assert.doesNotMatch(circle.prompt, /OTHERVIEW|OTHERKEEP/);
  // Three people answered the second question, but only two of them are in the
  // circle: someone outside the group never counts towards its minimum.
  assert.doesNotMatch(circle.prompt, /CIRCLEKEEP/);
  // An admin reads from one answer up, and still only this group's.
  const admin = await askGroup(h, 'circle', { address: ADMIN });
  assert.match(admin.prompt, /CIRCLEKEEP 0/);
  assert.match(admin.prompt, /CIRCLEKEEP 1/);
  assert.doesNotMatch(admin.prompt, /OTHERVIEW|OTHERKEEP/);
  // The other group's agent reads the other group's.
  const other = await askGroup(h, 'other', { address: ADMIN });
  assert.match(other.prompt, /OTHERVIEW 3/);
  assert.match(other.prompt, /OTHERKEEP 3/);
  assert.doesNotMatch(other.prompt, /CIRCLEVIEW|CIRCLEKEEP/);
  // How few answers a question needs is the session's to lower, never a group's own setting alone.
  const lowered = await groupSeeded([groupAgent('circle', { audiences: [{ who: everyone, answers: 'detailed' }], minAnswers: 1 })]);
  for (const sessionAgent of [undefined, twoAudiences, { ...twoAudiences, minAnswers: 3 }]) {
    lowered.state.config.sessionAgent = sessionAgent;
    const kept = await askGroup(lowered, 'circle', { address: MEMBER });
    assert.equal(kept.status, 200, JSON.stringify(sessionAgent?.minAnswers));
    assert.match(kept.prompt, /CIRCLEVIEW 0/);
    assert.doesNotMatch(kept.prompt, /CIRCLEKEEP/, JSON.stringify(sessionAgent?.minAnswers));
  }
  // A group may ask for more than the session does: three, the most a setting holds, where the session asks two.
  const raised = await groupSeeded([groupAgent('circle', { audiences: [{ who: everyone, answers: 'detailed' }], minAnswers: 3 })]);
  raised.state.config.sessionAgent = { ...twoAudiences, minAnswers: 2 };
  const three = await askGroup(raised, 'circle', { address: MEMBER });
  assert.equal(three.status, 200);
  assert.match(three.prompt, /CIRCLEVIEW 0/);
  assert.doesNotMatch(three.prompt, /CIRCLEKEEP/);
  // A number past that is no setting at all, so such a group has no agent.
  raised.groupAgents = [groupAgent('circle', { audiences: [{ who: everyone, answers: 'detailed' }], minAnswers: 4 })];
  const invalid = await askGroup(raised, 'circle', { address: MEMBER });
  assert.deepEqual([invalid.status, invalid.body.reason, invalid.calls.ai], [403, 'session_agent_off', []]);
  // Where the session lowers it to two, a group that does the same hears the second question too.
  lowered.groupAgents = [groupAgent('circle', { audiences: [{ who: everyone, answers: 'detailed' }], minAnswers: 2 })];
  lowered.state.config.sessionAgent = { ...twoAudiences, minAnswers: 2 };
  const two = await askGroup(lowered, 'circle', { address: MEMBER });
  assert.match(two.prompt, /CIRCLEKEEP 0/);
  assert.doesNotMatch(two.prompt, /OTHERKEEP/);
  // Someone who opted out stays out of their group's agent too.
  const optedOut = { callSessionAgentOptOutStore: async (env, slug, operation) => (
    operation === 'list' ? { ok: true, body: { addresses: [CIRCLE[1]], unattributed: [] } } : { ok: true, body: {} }) };
  const without = await askGroup(h, 'circle', { address: ADMIN, deps: optedOut });
  assert.match(without.prompt, /CIRCLEVIEW 0/);
  assert.doesNotMatch(without.prompt, /CIRCLEVIEW 1|CIRCLEKEEP 1/);
});

test('a group whose members can’t be listed, or has too many to list, gets an answer without members’ answers', async () => {
  const h = await groupSeeded();
  const NOT_READ = /Members’ answers couldn’t be read for this answer\./;
  for (const listWorkerGroupMembers of [
    async () => { throw new Error('KV down'); },
    async () => ({ ok: false, status: 503, reason: 'worker_group_store_unavailable' }),
    // A list that never ends: 250 members a page, past the most one question lists.
    async ({ cursor }) => ({
      ok: true, nextCursor: `${cursor || 'page'}+`,
      members: Array.from({ length: 250 }, () => ({ principal: { kind: 'evm_address', address: MEMBER } })),
    }),
  ]) {
    const reply = await askGroup(h, 'circle', { address: MEMBER, deps: { listWorkerGroupMembers } });
    assert.equal(reply.status, 200);
    assert.match(reply.body.note, NOT_READ);
    assert.doesNotMatch(reply.prompt, /CIRCLEVIEW|OTHERVIEW/);
  }
  // A group that no longer exists has no members, so its agent reads no answers.
  const gone = await groupSeeded([groupAgent('gone')]);
  const reply = await askGroup(gone, 'gone', { address: ADMIN });
  assert.equal(reply.status, 200);
  assert.doesNotMatch(reply.prompt, /CIRCLEVIEW|OTHERVIEW/);
});

test('a group’s agent reads what is open to everyone and what is locked to its group, for an admin too, and no published results', async () => {
  const h = await groupSeeded();
  await idOf(await h.uploadFile({
    name: 'both.txt', type: 'text/plain', bytes: encode('SHARED notes'), extra: { accessConditions: JSON.stringify(groupLockedAccess(['other', 'circle'])) },
  }));
  for (const address of [MEMBER, ADMIN]) {
    const reply = await askGroup(h, 'circle', { address });
    assert.equal(reply.status, 200);
    for (const read of [/CONTEXT for everyone/, /OPEN agenda/, /CIRCLE notes/, /SHARED notes/]) assert.match(reply.prompt, read, `${address} ${read}`);
    // Another group's file and the admins' file are never read, and the
    // results, built from every group's answers, are left out.
    assert.doesNotMatch(reply.prompt, /ELSEWHERE notes|GROUP notes|ADMINS plan|RESULTS: shorter meetings/, address);
    assert.deepEqual(reply.body.sources.filter((source) => source.kind === 'file').map((source) => source.title).sort(), ['agenda.md', 'both.txt', 'circle.txt']);
  }
  // General answers read the same files: what the whole group may read.
  const general = await groupSeeded([groupAgent('circle', { audiences: [{ who: everyone, answers: 'general' }] })]);
  const reply = await askGroup(general, 'circle', { address: MEMBER });
  assert.match(reply.prompt, /CIRCLE notes/);
  assert.doesNotMatch(reply.prompt, /ELSEWHERE notes|GROUP notes|ADMINS plan|RESULTS: shorter meetings/);
  // The other group's agent reads the other group's file.
  const other = await askGroup(h, 'other', { address: ADMIN });
  assert.match(other.prompt, /ELSEWHERE notes/);
  assert.match(other.prompt, /SHARED notes/);
  assert.doesNotMatch(other.prompt, /CIRCLE notes|GROUP notes|ADMINS plan/);
  // The session's own agent still reads the admins' file and the results for an admin.
  h.state.config.sessionAgent = twoAudiences;
  const session = await ask(h, { address: ADMIN });
  assert.match(session.prompt, /ADMINS plan/);
  assert.match(session.prompt, /RESULTS: shorter meetings/);
});

test('a group’s agent stores a chat under its own group, where its own setting records chats', async () => {
  const records = { audiences: [{ who: everyone, answers: 'detailed' }], history: true };
  const h = await groupSeeded([groupAgent('circle', records), groupAgent('other')]);
  h.state.config.sessionAgent = twoAudiences;
  const { storage } = createDurableStorage();
  const coordinator = { state: { storage }, readSessionConfigAuthority: async () => ({ config: h.state.config }), readWorkerGroupAgent: agentOf(h) };
  const sent = [];
  const callSessionAgentHistoryStore = async (env, slug, operation, payload) => {
    sent.push(payload.groupId);
    const response = await dispatchSessionAgentHistoryStore(coordinator, operation, { slug, ...payload });
    return { ok: response.ok, status: response.status, body: await response.json() };
  };
  const deps = { callSessionAgentHistoryStore, now: () => Date.parse('2026-11-24T23:30:00.000Z') };
  const kept = (groupId) => listSessionAgentHistory(storage, sessionAgentHistoryScope(groupId));
  assert.equal((await askGroup(h, 'circle', { path: '/group-agent/status', address: MEMBER })).body.recording, true);
  const stored = await askGroup(h, 'circle', { address: MEMBER, body: { store: true }, deps });
  assert.deepEqual([stored.status, stored.body.stored, sent], [200, true, ['circle']]);
  // It drew on the circle's own file, which the entry says, as the session agent's would.
  assert.deepEqual((await kept('circle')).map(({ id, question, groups }) => [id, question, groups]), [['000000000001', 'What do people want?', ['circle']]]);
  assert.deepEqual([await kept('other'), await kept(undefined)], [[], []]);
  // The other group's agent doesn't record, and the session's own setting doesn't either: nothing more is kept.
  const unkept = await askGroup(h, 'other', { address: OTHER, body: { store: true }, deps });
  assert.deepEqual([unkept.status, 'stored' in unkept.body], [200, false]);
  const session = await ask(h, { address: MEMBER, body: { question: 'What do people want?', store: true }, deps });
  assert.deepEqual([session.status, 'stored' in session.body], [200, false]);
  assert.deepEqual([(await kept('circle')).length, await kept('other'), await kept(undefined)], [1, [], []]);
});
