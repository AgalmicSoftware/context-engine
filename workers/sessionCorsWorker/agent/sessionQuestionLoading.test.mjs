import test from 'node:test';
import assert from 'node:assert/strict';
import { loadWorkerCloudflareQuestions, withoutBlockedQuestions } from './sessionQuestionLoading.mjs';
import { loadWrappedQuestionSource } from './wrappedQuestionSource.mjs';

const envListing = (body) => ({
  AGENT_CONTEXT: { origin: 'https://worker.example' },
  AGENT_SERVICES: {
    current: async () => ({}),
    storage: async () => Response.json(body),
  },
});

test('a question page without listComplete fails closed instead of reading as the whole list', async () => {
  const item = { storageRef: { backend: 'cloudflare', id: 'q-1', resource: 'questions' }, metadata: {} };
  const loaded = await loadWorkerCloudflareQuestions({
    env: envListing({ items: [item] }),
    session: { sessionSlug: 'fixture-session' },
  });

  assert.equal(loaded.ok, false);
  assert.equal(loaded.reason, 'hosted_cloudflare_questions_list_failed');
  assert.equal(loaded.error, 'Worker question list cursor is missing or repeated.');
  assert.deepEqual(loaded.questions, []);
});

test('Wrapped reads a hosted catalog past 200 questions in full', async () => {
  const sessionId = `0x${'ab'.repeat(16)}`;
  const items = Array.from({ length: 201 }, (_, i) => ({
    storageRef: { backend: 'cloudflare', id: `ref-${i}`, resource: 'questions' },
    metadata: { resourceId: `q-${i}`, createdAt: new Date(1_700_000_000_000 + i).toISOString() },
  }));
  const env = {
    AGENT_CONTEXT: {
      origin: 'https://worker.example',
      slug: 'fixture',
      sessionId,
      now: () => Date.now(),
      config: { sessionModeProfile: { authority: { mode: 'worker_canonical' } } },
    },
    AGENT_SERVICES: {
      current: async () => ({}),
      storage: async (path) => {
        const url = new URL(path, 'https://worker.example');
        if (url.pathname === '/storage/list') {
          const start = Number(url.searchParams.get('cursor') || 0);
          const next = start + 100;
          return Response.json({
            items: items.slice(start, next),
            cursor: next < items.length ? String(next) : '',
            listComplete: next >= items.length,
          });
        }
        const i = Number(url.searchParams.get('id').slice('ref-'.length));
        return Response.json({ questionId: `q-${i}`, type: 'binary', prompt: `Statement ${i}?`, sessionSlug: 'fixture', sessionId });
      },
    },
  };

  const loaded = await loadWrappedQuestionSource({ env, sessionSlug: 'fixture', loadedConfig: { config: {} } });

  assert.equal(loaded.ok, true, loaded.reason);
  assert.equal(loaded.questions.length, 201);
});

test('a hidden question is never read, so a lost object cannot make the list incomplete', async () => {
  const sessionId = `0x${'ab'.repeat(16)}`;
  const items = ['q-1', 'q-2'].map((id, i) => ({
    storageRef: { backend: 'cloudflare', id: `ref-${id}`, resource: 'questions' },
    metadata: { resourceId: id, createdAt: new Date(1_700_000_000_000 + i).toISOString() },
  }));
  const reads = [];
  const env = {
    AGENT_CONTEXT: {
      origin: 'https://worker.example',
      slug: 'fixture',
      sessionId,
      now: () => Date.now(),
      config: { sessionModeProfile: { authority: { mode: 'worker_canonical' } }, BLOCKED_QUESTION_IDS: [' Q-1 '] },
    },
    AGENT_SERVICES: {
      current: async () => ({}),
      storage: async (path) => {
        const url = new URL(path, 'https://worker.example');
        if (url.pathname === '/storage/list') return Response.json({ items, cursor: '', listComplete: true });
        const id = url.searchParams.get('id');
        reads.push(id);
        if (id === 'ref-q-1') return Response.json({ error: 'Stored object is gone.' }, { status: 404 });
        return Response.json({ questionId: 'q-2', type: 'binary', prompt: 'Statement two?', sessionSlug: 'fixture', sessionId });
      },
    },
  };
  const loaded = await loadWorkerCloudflareQuestions({ env, session: { sessionSlug: 'fixture' } });
  assert.equal(loaded.complete, true);
  assert.equal(loaded.source, 'hosted_cloudflare_storage');
  assert.equal(loaded.reason, 'hosted_cloudflare_questions_loaded');
  assert.equal(loaded.questions[0].source, 'hosted_cloudflare_questions');
  assert.deepEqual(reads, ['ref-q-2']);
  assert.deepEqual(loaded.questions.map((question) => question.questionId), ['q-2']);
});

test('Wrapped leaves out the session hidden list, from canonical questions and agent proposals alike', async () => {
  const env = { AGENT_CONTEXT: { config: { BLOCKED_QUESTION_IDS: [' Q-1 '] } } };
  const questions = [{ questionId: 'q-1', prompt: 'Hidden?' }, { questionId: 'q-2', prompt: 'Kept?' }];
  const canonical = await loadWrappedQuestionSource({
    env,
    sessionSlug: 'fixture',
    loadedConfig: { config: {} },
    loadCanonicalQuestions: async () => ({ ok: true, questions }),
  });
  assert.deepEqual(canonical.questions.map(({ questionId }) => questionId), ['q-2']);
  const proposals = await loadWrappedQuestionSource({
    env,
    sessionSlug: 'fixture',
    loadedConfig: { config: { questionSourceMode: 'agent_only', enabledQuestionIds: ['q-1', 'q-2'] } },
    loadProposalQuestions: async () => questions,
  });
  assert.deepEqual(proposals.questions.map(({ questionId }) => questionId), ['q-2']);
  const allHidden = await loadWrappedQuestionSource({
    env: { AGENT_CONTEXT: { config: { BLOCKED_QUESTION_IDS: ['q-1', 'q-2'] } } },
    sessionSlug: 'fixture',
    loadedConfig: { config: {} },
    loadCanonicalQuestions: async () => ({ ok: true, questions }),
  });
  assert.equal(allHidden.reason, 'wrapped_canonical_questions_empty');
});

test('withoutBlockedQuestions clears payloadFailureCount and marks complete when only blocked questions failed', () => {
  const env = { AGENT_CONTEXT: { config: { BLOCKED_QUESTION_IDS: ['0xdead'] } } };
  const filtered = withoutBlockedQuestions(env, {
    ok: true,
    complete: false,
    scanTruncated: false,
    payloadFailureCount: 1,
    questionCount: 2,
    questions: [
      { questionId: '0xDEAD', payloadOk: false },
      { questionId: '0xbeef', payloadOk: true, prompt: 'Live question?' },
    ],
  });
  assert.equal(filtered.payloadFailureCount, 0);
  assert.equal(filtered.complete, true);
  assert.equal(filtered.questionCount, 1);
  assert.deepEqual(filtered.questions.map((q) => q.questionId), ['0xbeef']);
});

test('withoutBlockedQuestions preserves incomplete status for unblocked failures, unresolved scan ranges, and proposal caps', () => {
  const env = { AGENT_CONTEXT: { config: { BLOCKED_QUESTION_IDS: ['0xdead'] } } };

  // Registry payloadUnavailable on blocked question only -> becomes complete
  const registryBlockedOnly = withoutBlockedQuestions(env, {
    ok: true,
    complete: false,
    reason: 'live_questions_index_partial',
    unresolvedRanges: [],
    nextScanToBlock: null,
    scanWindow: { fromBlock: 10, toBlock: 20 },
    indexedFromBlock: 10,
    indexedToBlock: 20,
    payloadFailureCount: 1,
    questionCount: 2,
    questions: [
      { questionId: '0xDEAD', payloadUnavailable: true },
      { questionId: '0xbeef', prompt: 'Live question?' },
    ],
  });
  assert.equal(registryBlockedOnly.payloadFailureCount, 0);
  assert.equal(registryBlockedOnly.complete, true);
  assert.equal(registryBlockedOnly.reason, 'live_questions_indexed');

  // Registry payloadUnavailable on unblocked question -> stays incomplete
  const registryUnblockedFailure = withoutBlockedQuestions(env, {
    ok: true,
    complete: false,
    reason: 'live_questions_index_partial',
    unresolvedRanges: [],
    payloadFailureCount: 2,
    questionCount: 2,
    questions: [
      { questionId: '0xDEAD', payloadUnavailable: true },
      { questionId: '0xbeef', payloadUnavailable: true },
    ],
  });
  assert.equal(registryUnblockedFailure.payloadFailureCount, 1);
  assert.equal(registryUnblockedFailure.complete, false);

  // Hosted readErrors with unknown resourceId -> stays incomplete
  const hostedUnknownReadError = withoutBlockedQuestions(env, {
    ok: true,
    complete: false,
    payloadFailureCount: 1,
    readErrors: [{ id: 'ref-legacy', status: 500, reason: 'agent_storage_unavailable' }],
    questionCount: 2,
    questions: [
      { questionId: '0xDEAD', prompt: 'Hidden?' },
      { questionId: '0xbeef', prompt: 'Live?' },
    ],
  });
  assert.equal(hostedUnknownReadError.payloadFailureCount, 1);
  assert.equal(hostedUnknownReadError.complete, false);
  assert.equal(hostedUnknownReadError.readErrors.length, 1);

  // Unresolved log scan ranges or proposal cap -> stays incomplete even when blocked failure removed
  const unresolvedScan = withoutBlockedQuestions(env, {
    ok: true,
    complete: false,
    unresolvedRanges: [{ fromBlock: 12, toBlock: 15 }],
    payloadFailureCount: 1,
    questions: [{ questionId: '0xDEAD', payloadUnavailable: true }, { questionId: '0xbeef', prompt: 'Live?' }],
  });
  assert.equal(unresolvedScan.payloadFailureCount, 0);
  assert.equal(unresolvedScan.complete, false);

  const proposalCapped = withoutBlockedQuestions(env, {
    ok: true,
    complete: false,
    proposalsIncomplete: true,
    proposalsIncompleteReason: 'agent_proposals_capped',
    reason: 'live_questions_index_partial',
    payloadFailureCount: 1,
    questions: [{ questionId: '0xDEAD', payloadUnavailable: true }, { questionId: '0xbeef', prompt: 'Live?' }],
  });
  assert.equal(proposalCapped.payloadFailureCount, 0);
  assert.equal(proposalCapped.complete, false);
  assert.equal(proposalCapped.reason, 'agent_proposals_capped');
});
