import test from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { createWorkerRuntime } from './worker.js';
import { putSessionSecrets } from './sessionConfigSecretsStore.js';
import { buildSiweMessage, installSessionCoordinatorBinding, makeJsonRequest } from '../../tests/helpers/sessionCorsWorkerTestUtils.mjs';
import { buildQuestionRecord } from '../../mcp/lib/records.mjs';
import { DEFAULT_AI_MODEL } from '../../shared/aiDefaults.mjs';
import { resolveInterviewStarter, dispatchInterviewStarterRequest as boundary } from './interviewStarter.js';
import { writeStorageResourceHidden } from './storageResourceOwnership.js';
import { callSessionConfigCoordinator } from './sessionConfigAuthority.js';
import { ADMIN, PARTICIPANT, harness, idOf } from './contextSourceTestFixture.mjs';
import { groupLockedAccess } from '../../shared/sessionContextSources.mjs';

const dispatchInterviewStarterRequest = (args) => boundary({
  ...args, deps: { ...args.deps, readCurrentSessionConfig: args.deps?.readCurrentSessionConfig || (async ({ env, slug }) => ({
    config: await args.deps?.getSessionConfig?.(env, slug), revision: 1,
  })) },
});
import {
  normalizeInterviewSettings,
  validInterviewSettings,
  hasInterviewQuestionGrowth,
} from '../../shared/interviewSettings.mjs';

const fixture = () => {
  const records = new Map();
  let count = 10;
  let calls = 0;
  const env = {
    GROUP_KV: { get: async (key) => records.get(key), put: async (key, value) => records.set(key, value) },
  };
  const deps = {
    loadPublicInterviewQuestions: async () =>
      ({ questions: Array.from({ length: count }, (_, id) => ({ id: String(id), prompt: `AI topic ${id}` })), incomplete: false }),
    getSessionSecrets: async () => ({ openaiKey: 'worker-only-fixture' }),
    proxyOpenAI: async ({ payload, secrets }) => {
      calls++;
      assert.equal(secrets.openaiKey, 'worker-only-fixture');
      assert.equal(payload.model, DEFAULT_AI_MODEL);
      assert.equal(payload.service_tier, 'default');
      assert.match(payload.messages[0].content, /Session topic/);
      return Response.json({ completion: `What is your uncommon view on AI? ${calls}` });
    },
  };
  const args = { env, slug: 'demo', config: { sessionInfo: 'Session topic' }, deps };
  return {
    args,
    records,
    setCount: (value) => {
      count = value;
    },
    calls: () => calls,
  };
};

for (const [provider, model, secret] of [
  ['openai', 'gpt-4o-mini', 'openaiKey'], ['anthropic', 'claude-sonnet-4-6', 'anthropicKey'],
  ['openrouter', 'openai/gpt-4o-mini', 'openrouterKey'], ['custom', 'owner-model', 'customRpcKey'],
]) test(`opening generation honors the saved ${provider} model and leaves room to think`, async () => {
  const f = fixture();
  f.args.config.ai = { mode: provider, models: { fast: model } };
  delete f.args.deps.proxyOpenAI;
  f.args.deps.getSessionSecrets = async () => ({ [secret]: 'synthetic-key', customRpcUrl: 'https://rpc.example.test' });
  let body;
  const fetch = async (_, init) => {
    if (provider === 'custom') assert.equal(init.outboundUrlPolicy, 'strict-https-no-credentials');
    body = JSON.parse(init.body);
    return Response.json({ choices: [{ message: { content: 'What matters to you?' } }], content: [{ type: 'text', text: 'What matters to you?' }] });
  };
  Object.assign(f.args.deps, { fetch, safeFetch: fetch, log: () => {} });
  const result = await resolveInterviewStarter(f.args);
  assert.equal(result.openingPrompt, 'What matters to you?');
  assert.equal(body.model, model);
  assert.equal(body.max_tokens, 2000);
});

test('defaults are stable and settings reject invalid values', () => {
  assert.equal(normalizeInterviewSettings().openingMode, 'auto');
  assert.equal(normalizeInterviewSettings().autoRegenerate, false);
  assert.equal(normalizeInterviewSettings().followNewQuestions, false);
  assert.equal(normalizeInterviewSettings().questionGrowthPercent, 20);
  assert.equal(normalizeInterviewSettings().allowManualRefresh, true);
  // Research sharing starts on unless a session turns it off; a value that isn't a boolean keeps the default.
  assert.equal(normalizeInterviewSettings().shareDraftChangesByDefault, true);
  assert.equal(normalizeInterviewSettings({ shareDraftChangesByDefault: false }).shareDraftChangesByDefault, false);
  assert.equal(normalizeInterviewSettings({ shareDraftChangesByDefault: 'false' }).shareDraftChangesByDefault, true);
  assert.equal(normalizeInterviewSettings().researchDetail, 'minimal');
  assert.equal(normalizeInterviewSettings({ researchDetail: 'full' }).researchDetail, 'full');
  assert.equal(normalizeInterviewSettings({ researchDetail: 'FULL' }).researchDetail, 'minimal');
  assert.equal(normalizeInterviewSettings().hiddenDraftShare, 0);
  assert.equal(normalizeInterviewSettings({ hiddenDraftShare: 0.2 }).hiddenDraftShare, 0.2);
  assert.equal(normalizeInterviewSettings({ hiddenDraftShare: 0.9 }).hiddenDraftShare, 0.5);
  assert.equal(normalizeInterviewSettings({ hiddenDraftShare: '0.2' }).hiddenDraftShare, 0);
  assert.equal(normalizeInterviewSettings().showFidelityScore, false);
  assert.equal(normalizeInterviewSettings({ showFidelityScore: true }).showFidelityScore, true);
  assert.equal(normalizeInterviewSettings().suggestGroups, false);
  assert.equal(normalizeInterviewSettings({ suggestGroups: true }).suggestGroups, true);
  assert.equal(normalizeInterviewSettings().joinMatchingGroups, false);
  assert.equal(normalizeInterviewSettings({ joinMatchingGroups: true }).joinMatchingGroups, true);
  assert.equal(normalizeInterviewSettings({ joinMatchingGroups: 'true' }).joinMatchingGroups, false);
  // What an AI may base a group suggestion on: known kinds in a fixed order, the default when
  // unset, and nothing for a value that isn't a list.
  for (const [groupSuggestionData, expected] of [
    [undefined, ['country', 'work', 'interests']],
    ['country', []],
    [null, []],
    [{ country: true }, []],
    [[], []],
    [['sensitive', 'country', 'address', 'country'], ['country']],
  ])
    assert.deepEqual(normalizeInterviewSettings({ groupSuggestionData }).groupSuggestionData, expected);
  for (const groupSuggestionData of [undefined, [], ['town'], ['interests', 'country']])
    assert.equal(validInterviewSettings({ groupSuggestionData }), true);
  // Sensitive details are not a kind any session can allow.
  assert.equal(validInterviewSettings({ groupSuggestionData: ['country', 'sensitive'] }), false);
  assert.equal(normalizeInterviewSettings().showFidelityResults, false);
  assert.equal(normalizeInterviewSettings({ showFidelityResults: true }).showFidelityResults, true);
  assert.equal(normalizeInterviewSettings({ showFidelityResults: 'true' }).showFidelityResults, false);
  // The smallest group shown in "How well AIs predicted people": 1 turns it off.
  for (const [fidelityMinimumPeople, expected] of [
    [undefined, 5],
    [1, 1],
    [10, 10],
    [50, 50],
    [0, 1],
    [51, 50],
    [2.5, 5],
    ['3', 5],
    [Number.NaN, 5],
    [null, 5],
  ])
    assert.equal(normalizeInterviewSettings({ fidelityMinimumPeople }).fidelityMinimumPeople, expected);
  for (const fidelityMinimumPeople of [undefined, 1, 5, 50])
    assert.equal(validInterviewSettings({ fidelityMinimumPeople }), true);
  assert.equal(normalizeInterviewSettings().steeringPrompt, '');
  assert.equal(normalizeInterviewSettings({ steeringPrompt: '  Guide the interview.  ' }).steeringPrompt, 'Guide the interview.');
  assert.equal(
    normalizeInterviewSettings({ steeringPrompt: ` ${'x'.repeat(3100)} ` }).steeringPrompt.length,
    3000,
  );
  for (const value of [
    { openingMode: 'invalid' },
    { openingMode: 'owner', openingPrompt: ' ' },
    { followNewQuestions: 'true' },
    { shareDraftChangesByDefault: 'true' },
    { shareDraftChangesByDefault: 1 },
    { researchDetail: 'everything' },
    { hiddenDraftShare: 0.6 },
    { hiddenDraftShare: -0.1 },
    { hiddenDraftShare: '0.2' },
    { showFidelityScore: 'true' },
    { suggestGroups: 'true' },
    { joinMatchingGroups: 'true' },
    { joinMatchingGroups: 1 },
    { groupSuggestionData: 'country' },
    { groupSuggestionData: ['address'] },
    { groupSuggestionData: ['work', 'work'] },
    { groupSuggestionData: [1] },
    { groupSuggestionData: null },
    { showFidelityResults: 'true' },
    { showFidelityResults: 1 },
    { fidelityMinimumPeople: 0 },
    { fidelityMinimumPeople: 51 },
    { fidelityMinimumPeople: 2.5 },
    { fidelityMinimumPeople: '5' },
    { fidelityMinimumPeople: null },
    { questionGrowthPercent: 0 },
    { steeringPrompt: 42 },
    { steeringPrompt: 'x'.repeat(3001) },
  ])
    assert.equal(validInterviewSettings(value), false);
  assert.equal(hasInterviewQuestionGrowth(42, 50, 20), false);
  assert.equal(hasInterviewQuestionGrowth(42, 51, 20), true);
});
test('waits for questions then generates once without an admin step', async () => {
  const f = fixture();
  f.setCount(0);
  assert.equal((await resolveInterviewStarter(f.args)).source, 'waiting-for-questions');
  assert.equal(f.calls(), 0);
  f.setCount(10);
  const first = await resolveInterviewStarter(f.args);
  f.setCount(20);
  assert.deepEqual(await resolveInterviewStarter(f.args), first);
  assert.equal(f.calls(), 1);
  assert.equal(f.records.has('session:demo:config'), false);
});
const contextFixture = () => {
  const f = fixture();
  const h = harness({ ai: { mode: 'openai', model: DEFAULT_AI_MODEL } });
  const prompts = [];
  const proxy = f.args.deps.proxyOpenAI;
  Object.assign(f.args.env, h.env);
  Object.assign(f.args.config, h.state.config);
  f.args.slug = 'salon';
  f.args.deps.proxyOpenAI = async (request) => {
    prompts.push(request.payload.messages[0].content);
    return proxy(request);
  };
  const upload = async (name, body, options) =>
    idOf(await h.uploadFile({ name, type: 'text/plain', bytes: new TextEncoder().encode(body), ...options }));
  const optOut = async () => {
    const result = await callSessionConfigCoordinator({
      env: f.args.env, slug: f.args.slug, path: 'session-agent/set', address: PARTICIPANT, optedOut: true,
    });
    assert.equal(result.ok, true);
  };
  return { ...f, h, prompts, upload, optOut };
};

test('a public context file can ground an opening when the public catalog has no questions', async () => {
  const f = contextFixture();
  f.setCount(0);
  await f.upload('admin.txt', 'restricted board minutes', { adminsOnly: true });
  await f.upload('group.txt', 'restricted meeting notes', {
    extra: { accessConditions: JSON.stringify(groupLockedAccess(['readers'])) },
  });
  await idOf(await f.h.uploadFile({ name: 'unread.pdf' }));
  assert.equal((await resolveInterviewStarter(f.args)).source, 'waiting-for-questions');
  assert.equal(f.calls(), 0);
  await f.upload('agenda.txt', 'Evening bus routes. ' + 'x'.repeat(6000) + 'beyond-limit');
  const first = await resolveInterviewStarter(f.args);
  assert.equal(first.source, 'generated');
  assert.equal(first.questionCount, 0);
  assert.match(f.prompts[0], /<session_context>[\s\S]*Evening bus routes[\s\S]*<\/session_context>/);
  assert.doesNotMatch(f.prompts[0], /admin.txt|group.txt|restricted|unread.pdf|beyond-limit/);
  assert.equal(f.h.providerCalls.length, 0, 'an opening never asks the provider to read an uploaded file');
  assert.deepEqual(await resolveInterviewStarter(f.args), first);
  assert.equal(f.calls(), 1);
});

test('long session notes leave room for an uploaded source in the same bounded context block', async () => {
  const f = contextFixture();
  f.args.config.sessionContext = { paragraphs: ['Town hall. ' + 'x'.repeat(1900), 'y'.repeat(2000)] };
  await f.upload('agenda.txt', 'Evening service. ' + 'z'.repeat(5000));
  await resolveInterviewStarter(f.args);
  const [prompt] = f.prompts;
  const context = prompt.slice(prompt.indexOf('Session context:'));
  assert.match(context, /Town hall/);
  assert.match(context, /Evening service/);
  assert.ok(context.length <= 4000);
  assert.equal(context.split('</session_context>').length, 2);
});

test('a late public upload updates the cached opening, and an opt-out retires it without a manual refresh', async () => {
  const f = contextFixture();
  const original = await resolveInterviewStarter(f.args);
  await f.upload('board.txt', 'Restricted', { adminsOnly: true });
  assert.deepEqual(await resolveInterviewStarter(f.args), original);
  await f.upload('evenings.txt', 'Late bus service', { address: PARTICIPANT });
  const withUpload = await resolveInterviewStarter(f.args);
  assert.notEqual(withUpload.openingPrompt, original.openingPrompt);
  assert.match(f.prompts[1], /Late bus service/);
  assert.doesNotMatch(JSON.stringify([...f.records]), /evenings.txt|Late bus service/);
  await f.optOut();
  const withoutUpload = await resolveInterviewStarter(f.args);
  assert.notEqual(withoutUpload.openingPrompt, withUpload.openingPrompt);
  assert.doesNotMatch(f.prompts[2], /evenings.txt|Late bus service|Restricted/);
  assert.deepEqual(await resolveInterviewStarter(f.args), withoutUpload);
  assert.equal(f.calls(), 3);
});

test('an unreadable opt-out list leaves uploads out and keeps public questions and session notes', async () => {
  const f = contextFixture();
  f.args.config.sessionContext = { paragraphs: ['Public topic.'] };
  await f.upload('evenings.txt', 'Late bus service', { address: PARTICIPANT });
  f.args.env.CE_SESSION_COORDINATOR = undefined;
  await resolveInterviewStarter(f.args);
  assert.match(f.prompts[0], /AI topic 0/);
  assert.match(f.prompts[0], /Public topic/);
  assert.doesNotMatch(f.prompts[0], /evenings.txt|Late bus service/);
});

test('an opt-out during generation prevents the next starter from sharing that opening', async () => {
  const f = contextFixture();
  await f.upload('agenda.txt', 'Evening service', { address: PARTICIPANT });
  let release;
  let started;
  const gate = new Promise((resolve) => { release = resolve; });
  const writing = new Promise((resolve) => { started = resolve; });
  f.args.deps.proxyOpenAI = async ({ payload }) => {
    if (payload.messages[0].content.includes('Evening service')) {
      started();
      await gate;
      return Response.json({ completion: 'Evening service?' });
    }
    return Response.json({ completion: 'What would you change?' });
  };
  const before = resolveInterviewStarter(f.args);
  await writing;
  await f.optOut();
  let checked;
  const checkedContext = new Promise((resolve) => { checked = resolve; });
  const catalog = f.args.deps.loadPublicInterviewQuestions;
  f.args.deps.loadPublicInterviewQuestions = () => { checked(); return catalog(); };
  const after = resolveInterviewStarter(f.args);
  await checkedContext;
  await new Promise(setImmediate);
  release();
  assert.equal((await before).openingPrompt, 'Evening service?');
  assert.equal((await after).openingPrompt, 'What would you change?');
});

test('an older opening with unknown sources is never a fallback if regeneration fails', async () => {
  const f = fixture();
  f.records.set('session:demo:interview-opening', JSON.stringify({
    openingPrompt: 'Old quote?', source: 'generated', blockedQuestionIds: '[]', questionCount: 10,
  }));
  f.args.deps.proxyOpenAI = async () => Response.json({}, { status: 500 });
  await assert.rejects(resolveInterviewStarter(f.args), /Could not generate/);
});

test('turning AI off prevents reads of stored context or past AI openings', async () => {
  const f = contextFixture();
  await resolveInterviewStarter(f.args);
  f.args.config.scopes = { ai: false };
  f.h.kv.list = async () => assert.fail('No context listing while AI is off');
  await assert.rejects(resolveInterviewStarter(f.args), /AI is disabled/);
  assert.equal(f.calls(), 1);
});

test('owner opening bypasses AI and is not overwritten', async () => {
  const f = fixture();
  f.args.config.scopes = { ai: false };
  f.args.config.interviewMode = {
    openingMode: 'owner',
    openingPrompt: 'What is your expertise in AI?',
    steeringPrompt: 'Ask for a concrete example.',
  };
  const result = await resolveInterviewStarter(f.args);
  assert.equal(result.openingPrompt, 'What is your expertise in AI?');
  assert.equal(result.steeringPrompt, 'Ask for a concrete example.');
  assert.equal(f.calls(), 0);
});
test('regeneration accumulates additions from the last successful generation', async () => {
  const f = fixture();
  f.args.config.interviewMode = { autoRegenerate: true };
  const initial = await resolveInterviewStarter(f.args);
  f.setCount(11);
  assert.deepEqual(await resolveInterviewStarter(f.args), initial);
  f.setCount(12);
  assert.notDeepEqual(await resolveInterviewStarter(f.args), initial);
  assert.equal(f.calls(), 2);
  f.setCount(13);
  await resolveInterviewStarter(f.args);
  assert.equal(f.calls(), 2);
});
test('hiding a question writes the opening again, since the old one may quote it', async () => {
  const f = fixture();
  const initial = await resolveInterviewStarter(f.args);
  assert.equal(f.calls(), 1);
  f.args.config.BLOCKED_QUESTION_IDS = ['Q1'];
  const rewritten = await resolveInterviewStarter(f.args);
  assert.notEqual(rewritten.openingPrompt, initial.openingPrompt);
  assert.equal(f.calls(), 2);
  await resolveInterviewStarter(f.args);
  f.args.config.BLOCKED_QUESTION_IDS = [' q1 '];
  await resolveInterviewStarter(f.args);
  assert.equal(f.calls(), 2);
  // With no question left to ask about, the old opening is not served either.
  f.args.config.BLOCKED_QUESTION_IDS = ['q1', 'q2'];
  f.setCount(0);
  assert.equal((await resolveInterviewStarter(f.args)).source, 'waiting-for-questions');
  assert.equal(f.calls(), 2);
});
test('manual refresh works when enabled and rejects disabled refresh', async () => {
  const f = fixture();
  await resolveInterviewStarter(f.args);
  await resolveInterviewStarter({ ...f.args, refresh: true });
  assert.equal(f.calls(), 2);
  f.args.config.interviewMode = { allowManualRefresh: false };
  await assert.rejects(resolveInterviewStarter({ ...f.args, refresh: true }), /disabled/);
});
test('failed regeneration retains a successful cache and reports the failure', async () => {
  const f = fixture();
  f.args.config.interviewMode = { autoRegenerate: true };
  const first = await resolveInterviewStarter(f.args);
  f.setCount(20);
  f.args.deps.proxyOpenAI = async () => Response.json({}, { status: 500 });
  const value = await resolveInterviewStarter(f.args);
  assert.equal(value.openingPrompt, first.openingPrompt);
  assert.match(value.warning, /Could not generate/);
  await assert.rejects(resolveInterviewStarter({ ...f.args, refresh: true }), /Could not generate/);
});
test('concurrent first starts share generation', async () => {
  const f = fixture();
  const results = await Promise.all([resolveInterviewStarter(f.args), resolveInterviewStarter(f.args)]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(f.calls(), 1);
});
const meteredFixture = () => {
  const f = fixture();
  delete f.args.deps.proxyOpenAI;
  let calls = 0;
  f.args.deps.fetch = async () => {
    calls++;
    return Response.json({ output_text: 'What matters here?' });
  };
  return { ...f, calls: () => calls };
};

test('two starts while the catalog is loading share one read and one AI charge', async () => {
  const f = meteredFixture();
  const load = f.args.deps.loadPublicInterviewQuestions;
  let reads = 0;
  let charges = 0;
  f.args.deps.loadPublicInterviewQuestions = async () => {
    reads++;
    if (reads === 1) await new Promise((resolve) => setImmediate(resolve));
    return load();
  };
  const args = { ...f.args, countGeneration: async () => { charges++; } };
  const openings = await Promise.all([resolveInterviewStarter(args), resolveInterviewStarter(args)]);
  assert.equal(charges, 1);
  assert.equal(reads, 1);
  assert.equal(f.calls(), 1);
  assert.deepEqual(openings[0], openings[1]);
});

test('an overlapping slow cache miss cannot start a second opening', async () => {
  const f = fixture();
  let lookups = 0;
  f.args.deps.getKvJson = async () => {
    if (++lookups === 2) await new Promise((resolve) => setImmediate(resolve));
    return null;
  };
  const both = await Promise.all([resolveInterviewStarter(f.args), resolveInterviewStarter(f.args)]);
  assert.deepEqual(both[0], both[1]);
  assert.equal(lookups, 1);
  assert.equal(f.calls(), 1);
});

test('one member can generate the shared question when another has reached the daily limit', async () => {
  const f = meteredFixture();
  const calls = [];
  const start = (member, allowed) => resolveInterviewStarter({
    ...f.args,
    countGeneration: async () => {
      calls.push(member);
      return allowed ? null : new Response(null, { status: 429 });
    },
  });
  const [first, second, third] = await Promise.allSettled([start('a', false), start('b', true), start('c', true)]);
  assert.equal(first.status, 'rejected');
  assert.equal(second.status, 'fulfilled');
  assert.equal(third.status, 'fulfilled');
  assert.deepEqual(calls, ['a', 'b']);
  assert.equal(f.calls(), 1);
});

test('every waiting caller gets the cached opening when regeneration fails', async () => {
  const f = fixture();
  f.args.config.interviewMode = { autoRegenerate: true };
  const initial = await resolveInterviewStarter(f.args);
  f.setCount(20);
  f.args.deps.proxyOpenAI = async () => Response.json({}, { status: 500 });
  const both = await Promise.all([resolveInterviewStarter(f.args), resolveInterviewStarter(f.args)]);
  for (const value of both) {
    assert.equal(value.openingPrompt, initial.openingPrompt);
    assert.ok(value.warning);
  }
});

test('a start hiding other questions does not join an opening already being written', async () => {
  const hiding = (f, ids) => ({ ...f.args, config: { ...f.args.config, BLOCKED_QUESTION_IDS: ids } });
  const f = fixture();
  const [before, after] = await Promise.all([resolveInterviewStarter(f.args), resolveInterviewStarter(hiding(f, ['Q1']))]);
  assert.equal(f.calls(), 2);
  assert.notEqual(after.openingPrompt, before.openingPrompt);
  assert.equal(after.blockedQuestionIds, '["q1"]');
  // The same hidden questions, however written, still share one.
  const g = fixture();
  await Promise.all([resolveInterviewStarter(hiding(g, ['Q1'])), resolveInterviewStarter(hiding(g, [' q1 ']))]);
  assert.equal(g.calls(), 1);
});
test('a question hidden from the Storage panel retires the opening, and later starts do not join an earlier one', async () => {
  const withStorageIndex = (f) => {
    const records = new Map();
    f.args.env.CE_STORAGE_INDEX_KV = {
      get: async (key) => (Array.isArray(key) ? new Map(key.map((name) => [name, records.get(name) ?? null])) : records.get(key) ?? null),
      put: async (key, value) => { records.set(key, value); },
      delete: async (key) => { records.delete(key); },
      list: async ({ prefix = '' } = {}) => ({ keys: [...records.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
    };
    return () => writeStorageResourceHidden({
      index: f.args.env.CE_STORAGE_INDEX_KV, slug: 'demo', resource: 'questions', resourceId: '3', hidden: true,
      actor: 'admin', updatedAt: '2026-11-09T00:00:00.000Z',
    });
  };
  const f = fixture();
  const hide = withStorageIndex(f);
  await resolveInterviewStarter(f.args);
  await hide();
  const after = await resolveInterviewStarter(f.args);
  assert.equal(f.calls(), 2);
  assert.equal(after.blockedQuestionIds, '["3"]');
  await resolveInterviewStarter(f.args);
  assert.equal(f.calls(), 2, 'the new opening is kept');
  // A start after the hide does not wait on an opening begun before it.
  const g = fixture();
  const hideInG = withStorageIndex(g);
  const proxy = g.args.deps.proxyOpenAI;
  let reached;
  let release;
  const writing = new Promise((resolve) => { reached = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  g.args.deps.proxyOpenAI = async (args) => { reached(); await gate; return proxy(args); };
  const before = resolveInterviewStarter(g.args);
  await writing;
  await hideInG();
  const later = resolveInterviewStarter(g.args);
  await new Promise(setImmediate);
  release();
  assert.deepEqual([(await before).blockedQuestionIds, (await later).blockedQuestionIds], ['[]', '["3"]']);
  assert.equal(g.calls(), 2);
});

test('starter route preserves CORS and rate limits; public callers cannot force refresh', async () => {
  const f = fixture();
  await resolveInterviewStarter(f.args);
  const deps = {
    ...f.args.deps,
    evaluateAnonymousRouteAccess: async () => ({ ok: true }),
    resolveRequestSlugWithoutToken: () => ({ ok: true, explicitSlugProvided: true, slug: 'demo' }),
    getSessionConfig: async () => f.args.config,
    getCorsContext: async () => ({
      ok: true,
      headers: new Headers({ 'access-control-allow-origin': 'https://app.example' }),
    }),
    checkRateLimit: async () => true,
    resolveAnonymousRateIdentity: () => 'fixture',
    json: (value, status, headers) => Response.json(value, { status, headers }),
  };
  const args = {
    ...f.args,
    request: new Request('https://worker.example/interview/starter?slug=demo&refresh=true', { method: 'POST' }),
    deps,
    constants: {},
  };
  const result = await dispatchInterviewStarterRequest(args);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('access-control-allow-origin'), 'https://app.example');
  assert.equal(f.calls(), 1);
  deps.checkRateLimit = async () => false;
  assert.equal((await dispatchInterviewStarterRequest(args)).status, 429);
  // A count that can't be reached is busy, so the page sends it again.
  deps.checkRateLimit = async () => null;
  assert.equal((await dispatchInterviewStarterRequest(args)).status, 503);
  deps.checkRateLimit = async () => true;
  deps.evaluateAnonymousRouteAccess = async () => ({ ok: false, status: 403 });
  assert.equal((await dispatchInterviewStarterRequest(args)).status, 403);
  assert.equal(f.calls(), 1);
  f.args.config.sessionEndsAt = '2000-01-01T00:00:00Z';
  assert.equal((await dispatchInterviewStarterRequest(args)).status, 410);
  assert.equal(f.calls(), 1);
});

test('starter route resolves anonymous IP daily budgets before generation', async () => {
  const cases = [
    {
      name: 'explicit zero disables anonymous limiter while wallet limit stays positive',
      limits: { perWalletPerDay: 12, perAnonymousIpPerDay: 0 },
      expectedLimit: 0,
    },
    {
      name: 'malformed anonymous limit leaves anonymous routes unlimited',
      limits: { perWalletPerDay: 12, perAnonymousIpPerDay: null },
      expectedLimit: 0,
    },
  ];

  for (const entry of cases) {
    const f = fixture();
    f.args.config.limits = entry.limits;
    let capturedRateLimit = null;
    const deps = {
      ...f.args.deps,
      evaluateAnonymousRouteAccess: async () => ({ ok: true }),
      resolveRequestSlugWithoutToken: () => ({ ok: true, explicitSlugProvided: true, slug: 'demo' }),
      getSessionConfig: async () => f.args.config,
      getCorsContext: async () => ({ ok: true, headers: new Headers() }),
      checkRateLimit: async (value) => {
        capturedRateLimit = value;
        return false;
      },
      resolveAnonymousRateIdentity: () => 'anon:starter',
      json: (value, status, headers) => Response.json(value, { status, headers }),
    };
    const response = await dispatchInterviewStarterRequest({
      ...f.args,
      request: new Request('https://worker.example/interview/starter?slug=demo', { method: 'POST' }),
      deps,
      constants: {},
    });

    assert.equal(response.status, 429, entry.name);
    assert.equal(f.calls(), 0, entry.name);
    assert.deepEqual(capturedRateLimit, {
      env: f.args.env,
      slug: 'demo',
      address: 'anon:starter',
      limit: entry.expectedLimit,
      route: 'interview-starter',
    }, entry.name);
  }
});

const origin = 'https://client.example.test';
const BLOCKED = 'https://127.0.0.1/v1/chat/completions';

const runtimeFixture = async (mode, { membersOnly = false, restrictedBank = false, participantAi = true, interview = true, limit = 2 } = {}) => {
  const values = new Map();
  const kv = { get: async k => (Array.isArray(k) ? new Map(k.map(n => [n, values.get(n) ?? null])) : values.get(k) ?? null), put: async (k, v) => values.set(k, v), delete: async k => values.delete(k),
    list: async ({ prefix = '' } = {}) => ({ keys: [...values.keys()].filter(k => k.startsWith(prefix)).map(name => ({ name })), list_complete: true }) };
  const wallet = new Wallet(`0x${'1'.repeat(64)}`);
  const sessionId = `0x${'a'.repeat(32)}`;
  const config = { slug: 'fixture', sessionId, adminAddress: wallet.address, allowOrigins: [origin], sessionInfo: 'Topic',
    scopes: { ai: true, arweave: true }, ai: { mode: 'custom', models: { fast: 'owner-model', thinking: 'owner-model' } },
    workerAuthority: { version: 1, participantScopes: ['ai', 'storage'], anonymousScopes: ['ai'] },
    sessionModeProfile: {
      profileVersion: 1, preset: 'custom', authority: { mode: 'worker_canonical' }, evm: { registryChainId: null },
      storage: { backend: 'cloudflare', payloadAccessControl: { gate: 'none', encryption: 'none' } },
      identity: { default: 'passkey', enabled: ['passkey'] }, authorization: { mechanisms: ['worker_roles'] },
      encryption: { mode: 'none' }, surfaces: { web: true, telegram: false, miniApp: false, agentHttp: false, mcp: false, ceCc: false },
      results: { visibility: 'public_full_if_storage_public', exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } },
      export: { scope: 'all_session' },
    },
    storageProfile: { type: 'session_storage_profile', version: 'session-storage-profile-v1', backend: 'cloudflare', sessionOwned: true,
      resources: { docsContext: 'active', questions: 'active', surveys: 'active', responses: 'active' },
      payloadAccessControl: { gate: 'none', encryption: 'none', mode: 'public_read', enforcement: 'session_worker_public_read', litRequired: false } },
  };
  const env = installSessionCoordinatorBinding({ GROUP_KV: kv, CE_STORAGE_INDEX_KV: kv,
    TOKEN_HMAC_SECRET: 'synthetic-secret', CE_STORAGE_ENVELOPE_KEK: 'a'.repeat(64), LOGIN_TRUSTED_ORIGINS: origin });
  if (membersOnly) {
    config.workerAuthority.anonymousScopes = [];
    if (!participantAi) config.workerAuthority.participantScopes = ['storage'];
    config.interviewMode = { enabled: interview };
    config.sessionContext = { paragraphs: ['We build paper bridges in pairs.'] };
    config.limits = { aiPerWalletPerDay: limit };
    config.adminAddress = ADMIN;
  }
  if (restrictedBank) {
    delete config.sessionContext;
    const access = { gate: 'role_gate', encryption: 'none', accessConditions: { match: 'any', conditions: [
      { kind: 'worker_role', role: 'admin' }, { kind: 'agent_grant_scope', scope: 'storage' },
    ] } };
    config.storageProfile.payloadAccessControl = access;
    config.sessionModeProfile.storage.payloadAccessControl = access;
    config.sessionModeProfile.results.visibility = 'session_member_full';
    config.sessionModeProfile.export.scope = 'admin_raw';
  }
  await kv.put('session:fixture:config', JSON.stringify(config));
  await putSessionSecrets(env, 'fixture', { customRpcUrl: mode === 'blocked' ? BLOCKED : 'https://provider.example.test/v1/chat/completions', customRpcKey: 'synthetic-session-key' });
  const runtimeCalls = [];
  const worker = createWorkerRuntime(env, { fetch: async (url, init) => {
    runtimeCalls.push({ url: String(url), init });
    if (mode === 'redirect') return new Response(null, { status: 302, headers: { location: BLOCKED } });
    return Response.json({ choices: [{ message: { content: 'What matters to you?' } }] });
  },
    rpcFetch: async () => assert.fail('no chain') });
  const nonceRes = await worker.fetch(makeJsonRequest('/auth/nonce', { address: wallet.address, sessionSlug: 'fixture', sessionId }, { headers: { Origin: origin } }), env);
  const nonce = await nonceRes.json();
  const message = buildSiweMessage({ domain: new URL(origin).host, uri: origin, address: wallet.address, nonce: nonce.nonce, sessionSlug: 'fixture', sessionId });
  const loginRes = await worker.fetch(makeJsonRequest('/auth/login', { address: wallet.address, sessionSlug: 'fixture', sessionId, message, signature: await wallet.signMessage(message) }, { headers: { Origin: origin } }), env);
  const { token } = await loginRes.json();
  assert.ok(token);
  const req = (path, body, auth) => worker.fetch(new Request(`https://worker.example${path}`, { method: 'POST',
    headers: { Origin: origin, 'X-Session-Slug': 'fixture', 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body) }), env);
  // Seed a question under the session’s actual storage rules.
  const session = { sessionSlug: 'fixture', sessionId, sessionName: 'Fixture' };
  const q = buildQuestionRecord({ creator: wallet.address, type: 'binary', prompt: 'A synthetic question?', session });
  const up = await req('/storage/upload', { backend: 'cloudflare', resource: 'questions', data: q.record, contentType: 'application/json',
    tags: [{ name: 'CE-SessionId', value: sessionId }, { name: 'CE-SessionSlug', value: 'fixture' }, { name: 'CE-Resource', value: 'questions' }, { name: 'CE-ResourceId', value: q.id }] }, true);
  assert.equal(up.status, 200, await up.text());
  const ask = () => req('/ai', { provider: 'custom', model: config.ai.models.fast, prompt: 'Test' }, true);
  return { req, ask, runtimeCalls };
};

test('a member-only question bank can start an interview without making the bank public', async () => {
  const { req, runtimeCalls } = await runtimeFixture('allowed', { membersOnly: true, restrictedBank: true });
  const response = await req('/interview/starter', {}, true);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).source, 'generated');
  assert.match(runtimeCalls[0].init.body, /A synthetic question/);
  assert.equal((await req('/interview/starter', {}, false)).status, 403);
  assert.equal((await req('/interview/starter', {}, true)).status, 200);
  assert.equal(runtimeCalls.length, 1);
});

test('refresh uses only common participant rights and keeps its cache separate from public openings', async () => {
  const { args, calls } = fixture();
  args.config.workerAuthority = { version: 1, participantScopes: ['storage', 'ai'] };
  args.config.sessionModeProfile = { authority: { mode: 'worker_canonical' }, storage: { backend: 'cloudflare' } };
  args.config.storageProfile = { backend: 'cloudflare', payloadAccessControl: {
    gate: 'role_gate', encryption: 'none', accessConditions: {
      match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'storage' }],
    },
  } };
  args.deps.loadPublicInterviewQuestions = async ({ reader }) => {
    if (!reader) return { questions: [] };
    assert.deepEqual(reader, { scopes: { storage: true } });
    return { questions: [{ id: '1', prompt: 'Our shared question?' }] };
  };
  const manual = await resolveInterviewStarter({ ...args, refresh: true });
  assert.equal(manual.source, 'generated');
  assert.equal((await resolveInterviewStarter(args)).source, 'waiting-for-questions');
  const member = await resolveInterviewStarter({ ...args, memberStorage: true });
  assert.equal(member.openingPrompt, manual.openingPrompt);
  args.config.workerAuthority.participantScopes = ['ai'];
  assert.equal((await resolveInterviewStarter({ ...args, refresh: true })).source, 'waiting-for-questions');
  assert.equal(calls(), 1);
});

test('a signed-in participant gets the shared opening without making session AI public', async () => {
  const { req, ask, runtimeCalls } = await runtimeFixture('allowed', { membersOnly: true });
  const start = (signed) => req('/interview/starter', {}, signed);
  assert.equal((await start(false)).status, 403);
  assert.equal(runtimeCalls.length, 0);

  const response = await start(true);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).openingPrompt, 'What matters to you?');
  assert.match(runtimeCalls[0].init.body, /paper bridges in pairs/);
  assert.equal((await start(false)).status, 403);
  assert.equal((await start(true)).status, 200, 'a cached opening needs no new AI call');
  assert.equal(runtimeCalls.length, 1);
  assert.equal((await ask()).status, 200, 'reading the cache leaves the other call available');
  assert.equal((await ask()).status, 429);
});

test('opening generation respects the interview switch and the member’s AI permission', async () => {
  for (const options of [{ participantAi: false }, { interview: false }]) {
    const { req, runtimeCalls } = await runtimeFixture('allowed', { membersOnly: true, ...options });
    assert.equal((await req('/interview/starter', {}, true)).status, 403);
    assert.equal(runtimeCalls.length, 0);
  }
});

test('opening generation uses the same daily AI allowance as other signed-in calls', async () => {
  const { req, ask, runtimeCalls } = await runtimeFixture('allowed', { membersOnly: true, limit: 1 });
  assert.equal((await ask()).status, 200);
  const response = await req('/interview/starter', {}, true);
  assert.equal(response.status, 429);
  assert.equal(runtimeCalls.length, 1);
});

test('a locally refused provider does not use a participant’s AI allowance', async () => {
  const { req, runtimeCalls } = await runtimeFixture('blocked', { membersOnly: true });
  for (let i = 0; i < 3; i++) assert.equal((await req('/interview/starter', {}, true)).status, 503);
  assert.equal(runtimeCalls.length, 0);
});

test('an automatic opening leaves the last AI request for the interview', async () => {
  for (const limit of [1, 2]) {
    const { req, ask, runtimeCalls } = await runtimeFixture('allowed', { membersOnly: true, limit });
    if (limit > 1) assert.equal((await ask()).status, 200);
    assert.equal((await req('/interview/starter', {}, true)).status, 429);
    assert.equal((await ask()).status, 200);
    assert.equal((await ask()).status, 429);
    assert.equal(runtimeCalls.length, limit);
  }
});

for (const mode of ['blocked', 'redirect', 'allowed']) test(`interview openings use the AI outbound protections (${mode})`, async () => {
  const f = await runtimeFixture(mode);
  const globalCalls = [];
  const savedFetch = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    globalCalls.push(args);
    return Response.json({ choices: [{ message: { content: 'Unsafe fallback' } }] });
  };
  try {
    const ai = await f.ask();
    assert.equal(ai.status, mode === 'allowed' ? 200 : 403);
    f.runtimeCalls.length = 0;
    const starter = await f.req('/interview/starter', {}, false);
    assert.equal(starter.status, mode === 'allowed' ? 200 : 503);
    assert.equal(globalCalls.length, 0, 'Opening generation must never fall through to unguarded global fetch');
    assert.equal(f.runtimeCalls.length, mode === 'blocked' ? 0 : 1);
    for (const { url, init } of f.runtimeCalls) {
      assert.equal(url, 'https://provider.example.test/v1/chat/completions');
      assert.equal(init.redirect, 'manual');
      assert.ok(init.signal instanceof AbortSignal, 'Custom opening calls carry the timeout signal');
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer synthetic-session-key');
    }
  } finally { globalThis.fetch = savedFetch; }
});

for (const [provider, key] of [['openai', 'openaiKey'], ['anthropic', 'anthropicKey'], ['openrouter', 'openrouterKey'], ['custom', 'customRpcKey']]) {
  test(`opening refusal names the missing ${key}`, async () => {
    const f = fixture();
    f.args.config.ai = { mode: provider, models: { fast: 'owner-fast-model' } };
    delete f.args.deps.proxyOpenAI;
    f.args.deps.getSessionSecrets = async () => ({ customRpcUrl: 'https://provider.example.test',
      ...(provider === 'openai' ? { anthropicKey: 'other-provider-key' } : { openaiKey: 'other-provider-key' }) });
    f.args.deps.fetch = async () => assert.fail('A missing key must not fall back to a different provider');
    f.args.deps.safeFetch = f.args.deps.fetch;
    await assert.rejects(resolveInterviewStarter(f.args), new RegExp(key));
  });
}
