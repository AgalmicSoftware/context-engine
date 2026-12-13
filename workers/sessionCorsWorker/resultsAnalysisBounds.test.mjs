import test from 'node:test';
import assert from 'node:assert/strict';
import { RESULTS_ANALYSIS_MAX_DRAFT_CHARS, SessionWriteCoordinator } from './sessionWriteCoordinator.js';
import { answerSlices, generateResultsAnalysisDraft, loadAdminSnapshotResultsAnalysisSource, loadWorkerCanonicalResultsAnalysisSource, maybeTriggerAutomaticResultsAnalysis, readResultsAnalysisAdminStatus, runQueuedAutomaticResultsAnalysisJob } from './resultsAnalysisGeneration.js';
import { buildIndexKey, buildPayloadKey, readStoredCloudflarePayloadsBulk, storageIndexPutOptions } from './storageRouteExecution.js';
import { RESULTS_ANALYSIS_SCAN_LIMITS, RESULTS_BUILD_PAYLOAD_BYTES } from './storageScanBudget.js';
import { countResultsScanRows } from './resultsScanRowCount.js';
import { isStoredVersionsDiagnostics } from '../../shared/sessionDiagnostics.mjs';

const config = {
  sessionId: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  sessionModeProfile: { authority: { mode: 'worker_canonical' }, storage: { backend: 'cloudflare' } },
  resultsAnalysis: { version: 1, generationMode: 'both', views: { circles: false, breakdown: true, riskMatrix: false }, autoAfter: { threshold: 2, unit: 'distinctParticipants' }, inputScope: 'submitted', publication: 'latest_success_visible' },
};
// More rows than one scan may read, so only the row cap can stop it.
const OVERSIZED_ROWS = RESULTS_ANALYSIS_SCAN_LIMITS.rows + 100;
const oversizedHistory = () => {
  let operations = 0;
  const row = (key) => JSON.stringify({ id: key.split(':').at(-1), encrypted: true });
  const index = {
    list: async ({ prefix, cursor = '', limit = 1000 }) => {
      operations += 1;
      if (!prefix.startsWith('ce-storage:session-a:responses:')) return { keys: [], list_complete: true };
      const offset = Number(cursor || 0);
      const end = Math.min(offset + limit, OVERSIZED_ROWS);
      return { keys: Array.from({ length: end - offset }, (_, i) => ({ name: `${prefix}${offset + i}` })), list_complete: end === OVERSIZED_ROWS, cursor: String(end) };
    },
    get: async (key) => { operations += 1; return Array.isArray(key) ? new Map(key.map((name) => [name, row(name)])) : row(key); },
  };
  return { index, get operations() { return operations; } };
};

test('canonical analysis fails clearly before an unbounded history scan completes', async () => {
  const history = oversizedHistory();
  const source = await loadWorkerCanonicalResultsAnalysisSource({ env: { CE_STORAGE_INDEX_KV: history.index }, slug: 'session-a', config });
  assert.equal(source.ok, false);
  assert.equal(source.status, 503);
  assert.match(source.error, /AI builds read at most 10,000 stored question and answer versions at once, and this session stores more\. No report was made/);
  assert.ok(history.operations <= 800);
  assert.equal(source.snapshot, undefined);
});

test('the stored-version count stops just past the build limit, and is exact below it', async () => {
  const history = oversizedHistory();
  const over = await countResultsScanRows({ env: { CE_STORAGE_INDEX_KV: history.index }, slug: 'session-a' });
  assert.deepEqual(over, { count: RESULTS_ANALYSIS_SCAN_LIMITS.rows + 1, limit: RESULTS_ANALYSIS_SCAN_LIMITS.rows, overLimit: true });
  assert.equal(isStoredVersionsDiagnostics(over), true);
  // Key lists only, never the rows themselves.
  assert.ok(history.operations <= 12, `operations: ${history.operations}`);
  const keys = { 'ce-storage:session-a:questions:': 2, 'ce-storage:session-a:responses:': 5, 'ce-storage-hidden:session-a:questions:': 1 };
  const index = { list: async ({ prefix }) => ({ keys: Array.from({ length: keys[prefix] || 0 }, (_, i) => ({ name: `${prefix}${i}` })), list_complete: true }) };
  assert.deepEqual(await countResultsScanRows({ env: { CE_STORAGE_INDEX_KV: index }, slug: 'session-a' }),
    { count: 8, limit: RESULTS_ANALYSIS_SCAN_LIMITS.rows, overLimit: false });
});

test('an oversized canonical source neither calls AI nor replaces the last good artifact', async () => {
  const values = new Map();
  const storage = { get: async (key) => structuredClone(values.get(key)), put: async (key, value) => values.set(key, structuredClone(value)),
    delete: async (key) => values.delete(key), transaction: async (callback) => callback(storage) };
  const env = {};
  const coordinator = new SessionWriteCoordinator({ storage }, env);
  env.CE_SESSION_COORDINATOR = { idFromName: (name) => name, get: () => ({ fetch: (url, init) => coordinator.fetch(new Request(url, init)) }) };
  const initial = await generateResultsAnalysisDraft({ env, slug: 'session-a', config,
    body: { requestId: 'initial', source: { kind: 'admin-snapshot', snapshot: { sessionSlug: 'session-a', sessionId: config.sessionId,
      questions: [{ id: 'q1', type: 'freeform', prompt: 'Thoughts?' }], responses: [1, 2, 3].map((id) => ({ participantId: `test-participant-${id}`, questionId: 'q1', answer: 'A view.' })) } } },
    deps: { generateAnalysisArtifact: async () => ({ ok: true, value: { breakdown: { summary: { overview: 'Last good synthesis.' } } } }) },
  });
  assert.equal(initial.ok, true, JSON.stringify(initial));
  env.CE_STORAGE_INDEX_KV = oversizedHistory().index;
  let providerCalls = 0;
  const result = await generateResultsAnalysisDraft({ env, slug: 'session-a', config, body: { requestId: 'too-large', source: { kind: 'worker-canonical' } },
    deps: { generateAnalysisArtifact: async () => { providerCalls += 1; return { ok: true }; } } });
  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
  assert.equal(providerCalls, 0);
  const status = await readResultsAnalysisAdminStatus({ env, slug: 'session-a', config });
  assert.deepEqual(status.state.lastGood.artifact, initial.draft.artifact);
});

for (const [label, raw] of [
  ['metadata bytes', JSON.stringify({ id: 'question-1', padding: 'x'.repeat(RESULTS_ANALYSIS_SCAN_LIMITS.metadataBytes) })],
  ['payload bytes', JSON.stringify({ id: 'question-1', size: RESULTS_BUILD_PAYLOAD_BYTES + 1 })],
]) {
  test(`canonical analysis bounds ${label} before reading a large payload`, async () => {
    let payloadReads = 0;
    const env = { CE_STORAGE_INDEX_KV: {
      list: async ({ prefix }) => ({ keys: prefix.startsWith('ce-storage:session-a:questions:') ? [{ name: `${prefix}question-1` }] : [], list_complete: true }),
      get: async (key) => (Array.isArray(key) ? new Map(key.map((name) => [name, raw])) : raw),
    }, CE_STORAGE_R2: { get: async () => { payloadReads += 1; throw new Error('must not read payload'); } } };
    const source = await loadWorkerCanonicalResultsAnalysisSource({ env, config, slug: 'session-a' });
    assert.equal(source.status, 503);
    assert.match(source.error, label === 'payload bytes'
      ? /research material included, are larger than the 32 MiB an AI build reads at once/
      : /too large for an AI build to read at once/);
    assert.equal(payloadReads, 0);
  });
}

test('committed responses cannot bypass the canonical snapshot row budget', async () => {
  const env = { CE_STORAGE_INDEX_KV: { list: async () => ({ keys: [], list_complete: true }), get: async () => null } };
  const source = await loadWorkerCanonicalResultsAnalysisSource({ env, config, slug: 'session-a',
    committedResponses: Array.from({ length: RESULTS_ANALYSIS_SCAN_LIMITS.rows + 1 }, () => ({ metadata: {}, payload: {} })) });
  assert.equal(source.status, 503);
  assert.equal(source.snapshot, undefined);
});

const readableHistory = (count = 3) => {
  const values = new Map();
  const stamps = new Map();
  let operations = 0;
  const put = (resource, id, payload, metadata = {}) => {
    const fullMetadata = { id, resource, contentType: 'application/json', createdAt: '2026-09-17T00:00:00.000Z', ...metadata };
    const key = buildIndexKey({ slug: 'session-a', resource, id });
    values.set(key, JSON.stringify(fullMetadata));
    if (fullMetadata.answerQuestionId) stamps.set(key, storageIndexPutOptions(fullMetadata));
    values.set(buildPayloadKey({ slug: 'session-a', id }), JSON.stringify({ metadata: fullMetadata, payloadBase64url: Buffer.from(JSON.stringify(payload)).toString('base64url') }));
  };
  const identity = { sessionSlug: 'session-a', sessionId: config.sessionId };
  put('questions', 'qmeta', { ...identity, questionId: 'q1', prompt: 'Question?', type: 'text' });
  for (let i = 0; i < count; i += 1) put('responses', `response-${String(i).padStart(4, '0')}`,
    { ...identity, questionId: 'q1', answer: `View ${i}` }, { responder: `0x${String(i + 1).padStart(40, '0')}` });
  const index = {
    // A key list is Cloudflare's bulk get: one operation, at most 100 keys.
    get: async (key) => {
      operations += 1;
      if (!Array.isArray(key)) return values.get(key) ?? null;
      assert.ok(key.length <= 100, `bulk get of ${key.length} keys`);
      return new Map(key.map((name) => [name, values.get(name) ?? null]));
    },
    list: async ({ prefix, cursor = '', limit = 1000 }) => {
      operations += 1;
      const keys = [...values.keys()].filter((key) => key.startsWith(prefix)).sort();
      const offset = Number(cursor || 0);
      const end = Math.min(offset + limit, keys.length);
      return { keys: keys.slice(offset, end).map((name) => ({ name, ...stamps.get(name) })), list_complete: end === keys.length, cursor: String(end) };
    },
  };
  return { index, put, identity, get operations() { return operations; } };
};

// Answers from the AI prefill and interviews carry research material that no
// build reads. A salon of 2,000 such answers, about 5 KB each stored.
const researchCarryingHistory = ({ answers, research = 4_500, comment = 0 }) => {
  const history = readableHistory(0);
  for (let i = 0; i < answers; i += 1) {
    history.put('responses', `answer-${String(i).padStart(5, '0')}`, {
      ...history.identity, questionId: 'q1', answer: `View ${i}`, additional: 'c'.repeat(comment),
      interviewProvenance: { prediction: 'p'.repeat(research), research: { notes: 'n'.repeat(100) } },
    }, { responder: `0x${(i + 1).toString(16).padStart(40, '0')}` });
  }
  return history;
};

test('a salon of research-carrying answers builds: research material is not counted', async () => {
  const history = researchCarryingHistory({ answers: 2_000 });
  const source = await loadWorkerCanonicalResultsAnalysisSource({ env: { CE_STORAGE_INDEX_KV: history.index }, slug: 'session-a', config });
  assert.equal(source.ok, true, source.error);
  assert.equal(source.snapshot.responses.length, 2_000);
  assert.ok(source.snapshot.responses.every((response) => !('interviewProvenance' in response)));
  assert.ok(history.operations <= 60, `operations: ${history.operations}`);
});

test('answers are read in slices of at most 500, or about 4 MiB by their stored size', () => {
  const rows = (count, size) => Array.from({ length: count }, () => ({ metadata: { size } }));
  assert.deepEqual(answerSlices(rows(1_200, 1_000)).map((slice) => slice.length), [500, 500, 200]);
  assert.deepEqual(answerSlices(rows(100, 100 * 1024)).map((slice) => slice.length), [40, 40, 20]);
  // One answer larger than a slice still gets one of its own.
  assert.deepEqual(answerSlices(rows(2, 5 * 1024 * 1024)).map((slice) => slice.length), [1, 1]);
  assert.deepEqual(answerSlices([]), []);
});

test('with R2 bound, answers spanning several byte-sized slices are read one by one and all kept', async () => {
  // About 20 KB each, so 300 answers make two slices of at most 4 MiB.
  const history = researchCarryingHistory({ answers: 300, research: 20_000 });
  let r2Reads = 0;
  const r2 = { get: async () => { r2Reads += 1; return null; } };
  const source = await loadWorkerCanonicalResultsAnalysisSource({ env: { CE_STORAGE_INDEX_KV: history.index, CE_STORAGE_R2: r2 }, slug: 'session-a', config });
  assert.equal(source.ok, true, source.error);
  assert.equal(source.snapshot.responses.length, 300);
  assert.ok(source.snapshot.responses.every((response) => !('interviewProvenance' in response)));
  assert.ok(r2Reads >= 300);
});

test('a build stops reading answers once a slice passes its budget, without reading the rest', async () => {
  // About 30 KB kept each: slices of about 136, and the budget is passed in the third.
  const history = researchCarryingHistory({ answers: 1_100, research: 10, comment: 30_000 });
  const get = history.index.get;
  const read = new Set();
  history.index.get = async (key) => {
    for (const name of [key].flat()) if (name.startsWith('ce-storage-payload:') && name.includes(':answer-')) read.add(name);
    return get(key);
  };
  const source = await loadWorkerCanonicalResultsAnalysisSource({ env: { CE_STORAGE_INDEX_KV: history.index }, slug: 'session-a', config });
  assert.equal(source.limit, 'answerBytes');
  assert.ok(read.size < 600, `answer payloads read: ${read.size}`);
});

test('answers holding more kept text than a build reads fail cleanly, naming that limit', async () => {
  const history = researchCarryingHistory({ answers: 1_100, research: 10, comment: 8_000 });
  const source = await loadWorkerCanonicalResultsAnalysisSource({ env: { CE_STORAGE_INDEX_KV: history.index }, slug: 'session-a', config });
  assert.equal(source.ok, false);
  assert.equal(source.status, 503);
  assert.equal(source.reason, 'results_analysis_snapshot_limit');
  assert.equal(source.limit, 'answerBytes');
  assert.match(source.error, /The answers an AI build reads for this session hold more than 8 MiB of text, the most it reads at once\. No report was made/);
  assert.equal(source.snapshot, undefined);
});

test('queued answers are counted as stored ones are: research material left out, text kept counted', async () => {
  const history = researchCarryingHistory({ answers: 1 });
  const env = { CE_STORAGE_INDEX_KV: history.index };
  const queued = (fields) => [{ metadata: { id: 'queued-1', responder: `0x${'f'.repeat(40)}`, createdAt: '2026-11-24T12:00:00.000Z' },
    payload: { ...history.identity, questionId: 'q1', answer: 'Queued view', ...fields } }];
  const research = await loadWorkerCanonicalResultsAnalysisSource({ env, slug: 'session-a', config,
    committedResponses: queued({ interviewProvenance: { prediction: 'p'.repeat(9 * 1024 * 1024) } }) });
  assert.equal(research.ok, true, research.error);
  const text = await loadWorkerCanonicalResultsAnalysisSource({ env, slug: 'session-a', config,
    committedResponses: queued({ additional: 'c'.repeat(9 * 1024 * 1024) }) });
  assert.equal(text.ok, false);
  assert.equal(text.limit, 'answerBytes');
});

test('stored answers larger than a build reads fail cleanly, naming that limit', async () => {
  const history = researchCarryingHistory({ answers: 2_000, research: 17_000 });
  const source = await loadWorkerCanonicalResultsAnalysisSource({ env: { CE_STORAGE_INDEX_KV: history.index }, slug: 'session-a', config });
  assert.equal(source.ok, false);
  assert.equal(source.limit, 'payloadBytes');
  assert.match(source.error, /research material included, are larger than the 32 MiB an AI build reads at once\. No report was made/);
});

const analysisFixture = (history, generateAnalysisArtifact) => {
  const env = { CE_STORAGE_INDEX_KV: history.index };
  const values = new Map();
  const storage = {
    get: async (key) => structuredClone(values.get(key)),
    put: async (key, value) => values.set(key, structuredClone(value)),
    delete: async (key) => values.delete(key),
    transaction: async (run) => run(storage),
  };
  const coordinator = new SessionWriteCoordinator({ storage }, env, {
    runResultsAnalysisAutoJob: (args) => runQueuedAutomaticResultsAnalysisJob({
      ...args, deps: { ...args.deps, getSessionConfig: async () => config, generateAnalysisArtifact },
    }),
  });
  const generate = (requestId) => generateResultsAnalysisDraft({
    env, config, slug: 'session-a', body: { requestId, refresh: true, source: { kind: 'worker-canonical' } },
    deps: {
      generateAnalysisArtifact,
      reserveCoordinatedResultsAnalysis: ({ reservation }) => coordinator.reserveResultsAnalysis(reservation),
      finalizeCoordinatedResultsAnalysis: ({ finalization }) => coordinator.finalizeResultsAnalysis(finalization),
    },
  });
  return { coordinator, env, generate };
};

test('AI Views applies imported choice and scale constraints before counting participants or calling the model', async () => {
  const options = ['A', 'B', 'C'];
  const scale = { min: 1, max: 5, step: 2 };
  for (const [fields, answers, expected] of [
    [{ type: 'multichoice', options, maxSelections: 1 }, [['A'], ['B'], ['A', 'B']], ['A', 'B']],
    [{ type: 'multichoice', options, maxSelections: '1' }, [['A'], ['B'], ['A', 'B']], ['A', 'B']],
    [{ questionType: 'single_select', choices: options }, [['A'], ['B'], ['C'], ['A', 'B']], options],
    [{ type: 'rating', scale }, [1, 3, 4], ['1', '3']],
    [{ type: 'linear_scale', rating_scale: scale }, [1, 3, 4], ['1', '3']],
    [{ type: 'number', ratingScale: scale }, [1, 3, 4], ['1', '3']],
  ]) {
    const history = readableHistory(0);
    const slug = history.identity.sessionSlug;
    const question = { ...history.identity, questionId: 'q1', prompt: 'Choose', ...fields };
    history.put('questions', 'qmeta', question);
    const responses = answers.map((answer, i) => {
      const responder = `0x${String(i + 1).padStart(40, '0')}`;
      const row = { ...history.identity, questionId: 'q1', answer, responder };
      history.put('responses', `resp${i}`, row, { responder });
      return row;
    });
    const calls = [];
    const { env, coordinator } = analysisFixture(history, async ({ source }) => {
      calls.push(source.aiSnapshot.responses.map(({ answer }) => answer).sort());
      return { ok: true, value: { breakdown: { summary: { overview: 'A synthesis.' } } } };
    });
    const stored = await loadWorkerCanonicalResultsAnalysisSource({ env, slug, config });
    const admin = await loadAdminSnapshotResultsAnalysisSource({ slug, config, body: { source: {
      snapshot: { ...history.identity, questions: [question], responses },
    } } });
    for (const source of [stored, admin]) {
      assert.equal(source.counts.participantCount, expected.length, JSON.stringify(fields));
      assert.deepEqual(source.aiSnapshot.responses.map(({ answer }) => answer).sort(), expected);
    }
    assert.deepEqual(stored.participantDigests, admin.participantDigests);
    await coordinator.enqueueResultsAnalysisAutoJob({ slug, requestId: 'auto-upload:resp2' });
    const result = await coordinator.runQueuedResultsAnalysisAutoJob();
    assert.equal(result.status, expected.length === 3 ? 200 : 422);
    assert.deepEqual(calls, expected.length === 3 ? [expected] : []);
  }
});

test('AI Views checks guaranteed overflow after reuse and still checks actual output at the ceiling', async () => {
  const history = readableHistory(0);
  let calls = 0;
  let overview = 'A synthesis.';
  const { coordinator, generate } = analysisFixture(history, async () => {
    calls++;
    return { ok: true, value: { breakdown: { summary: { overview } } } };
  });
  // Keep identities, timestamps and request ID lengths fixed, so every
  // added ASCII character increases the stored draft by exactly one.
  const people = 1200;
  const write = (extraChars) => {
    for (let i = 0; i < people; i++) {
      const extra = Math.floor(extraChars / people) + Number(i < extraChars % people);
      history.put('responses', `answer-${i}`, {
        ...history.identity, questionId: 'q1', answer: 'x'.repeat(3200 + extra),
      }, { responder: `person-${i}` });
    }
  };
  write(0);
  assert.equal((await generate('a')).ok, true);
  const before = await coordinator.readResultsAnalysisDraft();
  const room = RESULTS_ANALYSIS_MAX_DRAFT_CHARS - JSON.stringify(before).length;
  assert.ok(room > 0);
  write(room);
  calls = 0;
  const fits = await generate('b');
  assert.equal(fits.ok, true, fits.error);
  assert.equal(calls, 1);
  const stored = await coordinator.readResultsAnalysisDraft();
  assert.equal(JSON.stringify(stored).length, RESULTS_ANALYSIS_MAX_DRAFT_CHARS);

  overview += ' Another sentence.';
  const overAfterGeneration = await generate('c');
  assert.equal(overAfterGeneration.status, 413);
  assert.equal(calls, 2, 'only the actual output makes this draft too large');

  // The snapshot alone still fits. Its participant watermark and required
  // fields already push the draft over the limit before any model output.
  const minimum = JSON.stringify({ ...stored, artifact: {} }).length;
  const roomBeforeGeneration = room + RESULTS_ANALYSIS_MAX_DRAFT_CHARS - minimum;
  for (const [requestId, offset] of [['d', -1], ['e', 0], ['f', 1], ['g', 1000]]) {
    write(roomBeforeGeneration + offset);
    calls = 0;
    const result = await generate(requestId);
    if (offset <= 0) {
      assert.equal(calls, 1, 'an empty artifact could still fit');
      assert.equal(result.status, 413, 'the real output did not fit');
      continue;
    }
    assert.equal(result.status, 413);
    assert.equal(result.retryable, false);
    assert.match(result.error, /before generation/);
    assert.equal(calls, 0);
    const state = await coordinator.readResultsAnalysisStatus();
    assert.equal(state.active, null);
    assert.equal(state.lastFailure.status, 413);
    assert.equal(state.lastGood.draftId, fits.draft.draftId);
  }
  assert.equal((await generate('b')).draft.draftId, fits.draft.draftId, 'a completed request is still reusable');
  assert.equal(calls, 0);
});

test('an indexed queued answer costs one row at the exact limit and does not pause automatic jobs', async () => {
  const history = readableHistory(RESULTS_ANALYSIS_SCAN_LIMITS.rows - 1);
  const slug = 'session-a';
  let calls = 0;
  const { coordinator, env } = analysisFixture(history, async () => {
    calls++;
    return { ok: true, value: { breakdown: { summary: { overview: 'A synthesis.' } } } };
  });
  const revision = (id, createdAt, answer) => {
    const metadata = { id, createdAt, resource: 'responses', responder: `0x${'1'.padStart(40, '0')}`, answerQuestionId: 'q1', answerSessionId: config.sessionId };
    const payload = { ...history.identity, questionId: 'q1', answer };
    history.put('responses', id, payload, metadata);
    return { metadata, payload };
  };
  const old = revision('response-0000', '2026-09-17T00:00:00.000Z', 'Old');
  const updated = revision('replacement', '2026-09-17T00:01:00.000Z', 'Updated');
  const manual = await loadWorkerCanonicalResultsAnalysisSource({ env, slug, config });
  assert.equal(manual.ok, true, manual.error);
  assert.ok(manual.snapshot.responses.some(({ answer }) => answer === 'Updated'));
  const latestOnly = await loadWorkerCanonicalResultsAnalysisSource({ env, slug, config, committedResponses: [updated] });
  assert.deepEqual(latestOnly.snapshot, manual.snapshot);
  for (const entry of [old, updated]) {
    await coordinator.enqueueResultsAnalysisAutoJob({ slug, requestId: `auto-upload:${entry.metadata.id}`, committedResponses: [entry] });
  }
  const result = await coordinator.runQueuedResultsAnalysisAutoJob();
  assert.equal(result.ok, true, result.error);
  assert.equal(calls, 1);
  assert.deepEqual(result.draft.snapshot, manual.snapshot);
  await coordinator.enqueueResultsAnalysisAutoJob({ slug, requestId: 'auto-upload:next' });
  const next = await coordinator.runQueuedResultsAnalysisAutoJob();
  assert.equal(next.reason, 'threshold_not_met');
  assert.equal(calls, 1);

  const fresh = { ...updated, metadata: { ...updated.metadata, id: 'new-revision', createdAt: '2026-10-01T00:00:00Z' } };
  const over = await loadWorkerCanonicalResultsAnalysisSource({ env, slug, config, committedResponses: [fresh] });
  assert.equal(over.limit, 'rows', 'a new revision of the same answer is a distinct stored version');
});

test('a new queued revision fills a lagging listing until the full stored answer is visible', async () => {
  const history = readableHistory();
  const metadata = { id: 'new-revision', responder: `0x${'1'.padStart(40, '0')}`, createdAt: '2026-10-01T00:00:00Z' };
  const payload = { ...history.identity, questionId: 'q1', answer: 'Updated' };
  const load = () => loadWorkerCanonicalResultsAnalysisSource({
    env: { CE_STORAGE_INDEX_KV: history.index }, slug: 'session-a', config, committedResponses: [{ metadata, payload }],
  });
  const before = await load();
  assert.deepEqual(before.snapshot.responses.map(({ answer }) => answer).sort(), ['Updated', 'View 1', 'View 2']);
  history.put('responses', metadata.id, { ...payload, answer: 'Updated in full' }, metadata);
  const after = await load();
  assert.deepEqual(after.snapshot.responses.map(({ answer }) => answer).sort(), ['Updated in full', 'View 1', 'View 2']);
});

test('automatic analysis reuses one complete source and one scan budget through generation', async () => {
  const history = readableHistory(390);
  const env = { CE_STORAGE_INDEX_KV: history.index };
  assert.equal((await loadWorkerCanonicalResultsAnalysisSource({ env, slug: 'session-a', config })).ok, true);
  const singleScanOperations = history.operations;
  let operationsAtProvider = 0;
  const result = await maybeTriggerAutomaticResultsAnalysis({ env, slug: 'session-a', config, requestId: 'one-snapshot',
    deps: {
      readCoordinatedResultsAnalysisStatus: async () => ({ ok: true, state: {} }),
      reserveCoordinatedResultsAnalysis: async () => ({ kind: 'execute', attemptId: 'attempt-1' }),
      finalizeCoordinatedResultsAnalysis: async () => ({ ok: true }),
      generateAnalysisArtifact: async ({ source }) => {
        operationsAtProvider = history.operations - singleScanOperations;
        assert.equal(source.snapshot.responses.length, 390);
        return { ok: true, value: { breakdown: { summary: { overview: 'Synthesis.' } } } };
      },
    },
  });
  assert.equal(result.ok, true);
  assert.equal(operationsAtProvider, singleScanOperations);
  assert.ok(operationsAtProvider <= 800);
});

// About 80 people answering 30 questions, as at a salon, with a fifth of the
// answers changed once: each changed answer is stored twice.
test('a salon-sized session is read whole, in bulk, well inside the scan budget', async () => {
  const history = readableHistory(0);
  for (let question = 2; question <= 30; question += 1) {
    history.put('questions', `qmeta-${question}`, { ...history.identity, questionId: `q${question}`, prompt: `Question ${question}?`, type: 'text' });
  }
  let stored = 0;
  for (let person = 1; person <= 80; person += 1) {
    for (let question = 1; question <= 30; question += 1) {
      const versions = (person + question) % 5 === 0 ? 2 : 1;
      for (let version = 0; version < versions; version += 1) {
        stored += 1;
        history.put('responses', `answer-${String(stored).padStart(5, '0')}`,
          { ...history.identity, questionId: `q${question}`, answer: version ? 'Changed view.' : 'First view.' },
          { responder: `0x${person.toString(16).padStart(40, '0')}`, createdAt: `2026-11-24T1${version}:00:00.000Z` });
      }
    }
  }
  assert.equal(stored, 2880);
  const source = await loadWorkerCanonicalResultsAnalysisSource({ env: { CE_STORAGE_INDEX_KV: history.index }, slug: 'session-a', config });
  assert.equal(source.ok, true, source.error);
  assert.equal(source.counts.responseCount, 2400);
  assert.equal(source.counts.participantCount, 80);
  assert.equal(source.snapshot.responses.filter((response) => response.answer === 'Changed view.').length, 480);
  assert.ok(history.operations <= 100, `${history.operations} operations`);
});

test('bulk payload reads keep each reply under the bulk limit, and leave R2 to single reads', async () => {
  const gets = [];
  const index = { get: async (keys) => { gets.push(keys); return new Map(keys.map((key) => [key, null])); } };
  // A 7 MiB payload is about 9.3 MiB of base64url, so a bulk reply holds one beside small ones.
  const metadataList = [
    ...[0, 1, 2].map((i) => ({ id: `large-${i}`, size: 7 * 1024 * 1024 })),
    ...Array.from({ length: 150 }, (_, i) => ({ id: `small-${i}`, size: 120 })),
  ];
  const payloads = await readStoredCloudflarePayloadsBulk({ env: {}, index, slug: 'session-a', metadataList });
  assert.deepEqual(gets.map((keys) => keys.length), [1, 1, 100, 51]);
  assert.deepEqual(gets[0], [buildPayloadKey({ slug: 'session-a', id: 'large-0' })]);
  assert.equal(payloads.size, 153);
  assert.ok([...payloads.values()].every((bytes) => bytes === null));

  gets.length = 0;
  assert.equal((await readStoredCloudflarePayloadsBulk({ env: { CE_STORAGE_R2: {} }, index, slug: 'session-a', metadataList })).size, 0);
  // A payload larger than the scan may still read fails before any read.
  const budget = { operation: () => {}, payload: () => {}, remainingPayloadBytes: 1024 };
  await assert.rejects(readStoredCloudflarePayloadsBulk({ env: {}, index, slug: 'session-a', metadataList: [{ id: 'big', size: 1025 }], budget }),
    /synchronous read limit/);
  assert.deepEqual(gets, []);
});

test('automatic analysis checks its pause state before any storage scan', async () => {
  const history = readableHistory();
  const result = await maybeTriggerAutomaticResultsAnalysis({ env: { CE_STORAGE_INDEX_KV: history.index }, slug: 'session-a', config,
    deps: { readCoordinatedResultsAnalysisStatus: async () => ({ ok: true, state: { lastFailure: { trigger: 'automatic' } } }) } });
  assert.equal(result.reason, 'automatic_paused_after_failure');
  assert.equal(history.operations, 0);
});

test('automatic capacity failure is recorded and later uploads do not rescan or replace the last good report', async () => {
  const values = new Map();
  const storage = { get: async (key) => structuredClone(values.get(key)), put: async (key, value) => values.set(key, structuredClone(value)),
    list: async ({ prefix = '' } = {}) => new Map([...values].filter(([key]) => key.startsWith(prefix))),
    delete: async (key) => values.delete(key), transaction: async (callback) => callback(storage), setAlarm: async () => {} };
  const env = {};
  let providerCalls = 0;
  const coordinator = new SessionWriteCoordinator({ storage }, env, {
    runResultsAnalysisAutoJob: (args) => runQueuedAutomaticResultsAnalysisJob({ ...args,
      deps: { ...args.deps, getSessionConfig: async () => config, generateAnalysisArtifact: async () => { providerCalls += 1; return { ok: true, value: {} }; } } }),
  });
  env.CE_SESSION_COORDINATOR = { idFromName: (name) => name, get: () => ({ fetch: (url, init) => coordinator.fetch(new Request(url, init)) }) };
  const initial = await generateResultsAnalysisDraft({ env, slug: 'session-a', config,
    body: { requestId: 'initial', source: { kind: 'admin-snapshot', snapshot: { sessionSlug: 'session-a', sessionId: config.sessionId,
      questions: [{ id: 'q1', type: 'text', prompt: 'Question?' }], responses: [1, 2, 3].map((id) => ({ participantId: `fixture-${id}`, questionId: 'q1', answer: 'A view.' })) } } },
    deps: { generateAnalysisArtifact: async () => ({ ok: true, value: { breakdown: { summary: { overview: 'Last good.' } } } }) } });
  assert.equal(initial.ok, true);
  const history = oversizedHistory();
  env.CE_STORAGE_INDEX_KV = history.index;
  await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'over-capacity', committedResponses: [] });
  await coordinator.alarm();
  const failed = await coordinator.readResultsAnalysisStatus();
  assert.equal(failed.jobState, 'failed');
  assert.equal(failed.lastFailure.status, 503);
  assert.equal(failed.lastFailure.trigger, 'automatic');
  assert.equal(failed.lastFailure.requestId, 'over-capacity');
  assert.deepEqual(failed.lastGood.artifact, initial.draft.artifact);
  const operationsAfterFailure = history.operations;
  await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'later-upload', committedResponses: [] });
  await coordinator.alarm();
  assert.equal(history.operations, operationsAfterFailure);
  assert.equal(providerCalls, 0);
  assert.equal((await coordinator.readResultsAnalysisStatus()).lastFailure.requestId, 'over-capacity');
});

test('unreadable latest answer metadata cannot silently select the participant older answer', async () => {
  for (const failure of ['throw', 'missing', 'malformed']) {
    const history = readableHistory();
    history.put('responses', 'newest', { ...history.identity, questionId: 'q1', answer: 'Changed view.' }, {
      responder: `0x${'1'.padStart(40, '0')}`, createdAt: '2026-09-18T00:00:00.000Z',
    });
    const get = history.index.get;
    const newest = buildIndexKey({ slug: 'session-a', resource: 'responses', id: 'newest' });
    history.index.get = async (key) => {
      if (![key].flat().includes(newest)) return get(key);
      if (failure === 'throw') throw new Error('temporary read failure');
      const value = failure === 'missing' ? null : '{broken';
      return Array.isArray(key) ? new Map([...(await get(key))].map(([name, raw]) => [name, name === newest ? value : raw])) : value;
    };
    const source = await loadWorkerCanonicalResultsAnalysisSource({ env: { CE_STORAGE_INDEX_KV: history.index }, slug: 'session-a', config });
    assert.equal(source.ok, false, failure);
    assert.equal(source.status, 503);
    assert.equal(source.snapshot, undefined);
  }
});

test('missing latest payload blocks generation and keeps the last good draft until the read recovers', async () => {
  const slug = 'session-a';
  for (const storage of [{}, { CE_STORAGE_R2: { get: async () => null } }]) {
    const history = readableHistory();
    const stamp = { responder: '0x' + '1'.padStart(40, '0'), questionId: 'q1', sessionId: config.sessionId };
    const { get, list } = history.index;
    // As on upload, the listing lets the first pass leave the older answer unread.
    history.index.list = async (options) => {
      const page = await list(options);
      for (const item of page.keys) {
        if (/:(newest|response-0000)$/.test(item.name)) item.metadata = { ...stamp, createdAt: JSON.parse(await get(item.name)).createdAt };
      }
      return page;
    };
    const env = { ...storage, CE_STORAGE_INDEX_KV: history.index };
    const values = new Map();
    const durable = { get: async (key) => structuredClone(values.get(key)), put: async (key, value) => values.set(key, structuredClone(value)),
      delete: async (key) => values.delete(key), transaction: async (callback) => callback(durable) };
    const coordinator = new SessionWriteCoordinator({ storage: durable }, env);
    env.CE_SESSION_COORDINATOR = { idFromName: (name) => name, get: () => ({ fetch: (url, init) => coordinator.fetch(new Request(url, init)) }) };
    const calls = [];
    const build = (requestId) => generateResultsAnalysisDraft({ env, slug, config, body: { requestId, refresh: true },
      deps: { generateAnalysisArtifact: async ({ source }) => {
        calls.push(source.aiSnapshot.responses.map((row) => row.answer));
        return { ok: true, value: { breakdown: { summary: { overview: 'Saved.' } } } };
      } },
    });
    const initial = await build('initial');
    assert.equal(initial.ok, true);
    history.put('responses', 'newest', { ...history.identity, questionId: 'q1', answer: 'Updated answer' },
      { ...stamp, createdAt: '2026-09-18T00:00:00.000Z' });
    for (const id of ['newest', 'qmeta']) {
      const missing = buildPayloadKey({ slug, id });
      history.index.get = async (key) => {
        const result = await get(key);
        if (Array.isArray(key) && result.has(missing)) result.set(missing, null);
        return key === missing ? null : result;
      };
      const blocked = await build('refresh');
      assert.equal(blocked.status, 503);
      assert.equal(calls.length, 1);
      const { state } = await readResultsAnalysisAdminStatus({ env, slug, config });
      assert.equal(state.lastGood.draftId, initial.draft.draftId);
    }
    history.index.get = get;
    assert.equal((await build('refresh')).ok, true);
    assert.equal(calls.length, 2);
    assert.ok(calls[1].includes('Updated answer'));
    assert.ok(!calls[1].includes('View 0'));
  }
});

// With R2 bound, a payload R2 lacks is read from KV, where it was kept before.
test('a failed answer read fails the snapshot rather than dropping the answer', async () => {
  for (const storage of [{}, { CE_STORAGE_R2: { get: async () => null } }]) {
    const history = readableHistory();
    const get = history.index.get;
    const payload = buildPayloadKey({ slug: 'session-a', id: 'response-0001' });
    history.index.get = async (key) => {
      if ([key].flat().includes(payload)) throw new Error('temporary read failure');
      return get(key);
    };
    const source = await loadWorkerCanonicalResultsAnalysisSource({ env: { CE_STORAGE_INDEX_KV: history.index, ...storage }, slug: 'session-a', config });
    assert.equal(source.ok, false, Object.keys(storage).join() || 'KV only');
    assert.equal(source.reason, 'results_analysis_snapshot_unavailable');
    assert.equal(source.snapshot, undefined);
  }
});

// The KV projection can lag the durable authority. After an admin disables AI,
// a queued job must not reach the provider any more than a manual request can.
test('queued and manual analysis both honor the authoritative AI policy over a stale KV projection', async () => {
  const values = new Map();
  const storage = { get: async (key) => structuredClone(values.get(key)), put: async (key, value) => values.set(key, structuredClone(value)),
    list: async ({ prefix = '' } = {}) => new Map([...values].filter(([key]) => key.startsWith(prefix))),
    delete: async (key) => values.delete(key), transaction: async (callback) => callback(storage), setAlarm: async () => {} };
  const enabled = { ...config, slug: 'session-a' };
  values.set('session-config-authority', { schemaVersion: 1, slug: 'session-a', revision: 2, config: { ...enabled, scopes: { ai: false } }, projectionPending: false });
  const staleProjection = new Map([['session:session-a:config', JSON.stringify(enabled)]]);
  // Readable answers, so only the policy can keep the job from the provider.
  const env = { GROUP_KV: { get: async (key) => staleProjection.get(key) ?? null }, CE_STORAGE_INDEX_KV: readableHistory().index };
  let providerCalls = 0;
  const generateAnalysisArtifact = async () => { providerCalls += 1; return { ok: true, value: {} }; };
  const coordinator = new SessionWriteCoordinator({ storage }, env, {
    runResultsAnalysisAutoJob: (args) => runQueuedAutomaticResultsAnalysisJob({ ...args, deps: { ...args.deps, generateAnalysisArtifact } }),
  });

  const { config: authoritative } = await coordinator.readCurrentSessionConfig('session-a');
  const manual = await generateResultsAnalysisDraft({ env, slug: 'session-a', config: authoritative, trigger: 'manual',
    body: { requestId: 'manual', source: { kind: 'worker-canonical' } }, deps: { generateAnalysisArtifact } });
  assert.equal(manual.ok, false);
  await coordinator.enqueueResultsAnalysisAutoJob({ slug: 'session-a', requestId: 'queued', committedResponses: [] });
  const queued = await coordinator.runQueuedResultsAnalysisAutoJob();
  assert.equal(queued.reason, 'ai_scope_disabled');
  assert.equal(providerCalls, 0);
});

test('queued analysis fails closed without the coordinator config authority', async () => {
  const result = await runQueuedAutomaticResultsAnalysisJob({ env: {}, slug: 'session-a', job: { slug: 'session-a' }, deps: {} });
  assert.equal(result.ok, false);
  assert.equal(result.status, 503);
});

for (const type of ['multichoice', 'quadratic']) {
  for (const count of [24, 25]) test(`queued analysis preserves all ${count} ${type} options during index lag`, async () => {
    const history = readableHistory(3);
    const slug = history.identity.sessionSlug;
    const options = Array.from({ length: count }, (_, i) => 'choice' + (i + 1));
    history.put('questions', 'qmeta2', { ...history.identity, id: 'q2', prompt: 'Choose', type, options }, { resourceId: 'q2' });
    const metadata = { resource: 'responses', id: 'fresh', responder: '0x' + '7'.repeat(40), createdAt: '2026-10-01T00:00:00Z' };
    const value = type === 'quadratic' ? options.map((_, i) => Number(i === count - 1)) : options;
    const payload = { ...history.identity, questionID: 'q2', answer: { value } };
    const calls = [];
    const { coordinator, env } = analysisFixture(history, async ({ source }) => {
      calls.push(source);
      return { ok: true, value: { breakdown: { summary: { overview: 'Synthesis.' } } } };
    });
    const queued = await coordinator.enqueueResultsAnalysisAutoJob({
      slug, requestId: 'auto-upload:fresh', committedResponses: [{ metadata, payload }],
    });
    assert.equal(queued.queued, true);
    assert.equal((await coordinator.runQueuedResultsAnalysisAutoJob()).ok, true);
    history.put('responses', metadata.id, payload, metadata);
    const manual = await loadWorkerCanonicalResultsAnalysisSource({ env, slug, config });
    const selection = source => source.aiSnapshot.responses.find(row => row.questionId === 'q2')?.answer;
    assert.equal(calls.length, 1);
    assert.equal(calls[0].counts.participantCount, 4);
    assert.ok(selection(manual).includes(options.at(-1)));
    assert.equal(selection(calls[0]), selection(manual));
  });
}

test('analysis excludes a superseded response whose original type conflicts with the corrected question', async () => {
  const history = readableHistory(3);
  const slug = history.identity.sessionSlug;
  history.put('questions', 'qmeta2', { ...history.identity, id: 'q2', prompt: 'Choose', type: 'binary' }, { resourceId: 'q2' });
  const metadata = { resource: 'responses', id: 'fresh', responder: '0x' + '7'.repeat(40), createdAt: '2026-10-01T00:00:00Z' };
  const payload = { ...history.identity, questionID: 'q2', type: 'freeform', answer: { value: 'yes' } };
  history.put('responses', 'older', { ...payload, type: 'binary', answer: { value: 'Disagree' } }, { responder: metadata.responder });
  const calls = [];
  const { coordinator, env } = analysisFixture(history, async ({ source }) => {
    calls.push(source);
    return { ok: true, value: { breakdown: { summary: { overview: 'Synthesis.' } } } };
  });
  const queued = await coordinator.enqueueResultsAnalysisAutoJob({
    slug, requestId: 'auto-upload:fresh', committedResponses: [{ metadata, payload }],
  });
  assert.equal(queued.queued, true);
  assert.equal((await coordinator.runQueuedResultsAnalysisAutoJob()).ok, true);
  history.put('responses', metadata.id, payload, metadata);
  const load = () => loadWorkerCanonicalResultsAnalysisSource({ env, slug, config });
  const manual = await load();
  assert.equal(calls.length, 1);
  for (const source of [calls[0], manual]) {
    assert.equal(source.counts.participantCount, 3);
    assert.equal(source.aiSnapshot.responses.some(row => row.questionId === 'q2'), false);
  }
  history.put('responses', 'correction', { ...payload, type: 'boolean' }, { responder: metadata.responder, createdAt: '2026-10-02T00:00:00Z' });
  assert.equal((await load()).aiSnapshot.responses.find(row => row.questionId === 'q2').answer, 'Agree');
});

test('the automatic snapshot retains a long answer exactly as the indexed source does', async () => {
  const history = readableHistory(3);
  const slug = history.identity.sessionSlug;
  const metadata = { resource: 'responses', id: 'fresh', responder: '0x' + '7'.repeat(40), createdAt: '2026-10-01T00:00:00Z' };
  const payload = { ...history.identity, questionID: 'q1', type: 'freeform', answer: { value: 'Text'.repeat(850) } };
  const calls = [];
  const { coordinator, env } = analysisFixture(history, async ({ source }) => {
    calls.push(source);
    return { ok: true, value: { breakdown: { summary: { overview: 'Synthesis.' } } } };
  });
  const queued = await coordinator.enqueueResultsAnalysisAutoJob({
    slug, requestId: 'auto-upload:fresh', committedResponses: [{ metadata, payload }],
  });
  assert.equal(queued.queued, true);
  assert.equal((await coordinator.runQueuedResultsAnalysisAutoJob()).ok, true);
  history.put('responses', metadata.id, payload, metadata);
  const indexed = await loadWorkerCanonicalResultsAnalysisSource({ env, slug, config });
  const answers = source => source.snapshot.responses.map(row => row.answer);
  assert.ok(answers(calls[0]).includes(payload.answer.value));
  assert.deepEqual(answers(calls[0]), answers(indexed));
});

for (const large of [false, true]) test(`automatic builds never publish a partial burst during index lag (large=${large})`, async () => {
  const history = readableHistory(0);
  const slug = history.identity.sessionSlug;
  const seen = [];
  const { coordinator } = analysisFixture(history, async ({ source }) => {
    seen.push(source.counts.participantCount);
    return { ok: true, value: { breakdown: { summary: { overview: 'Synthesis.' } } } };
  });
  let time = Date.now();
  coordinator.now = () => time;
  const entries = Array.from({ length: 13 }, (_, i) => ({
    metadata: { id: 'burst-' + i, responder: '0x' + String(i + 1).padStart(40, '0'), createdAt: '2026-10-01T00:00:00Z' },
    payload: { ...history.identity, questionID: 'q1', type: 'freeform', answer: 'Answer ' + i + (large ? 'x'.repeat(3950) : '') },
  }));
  for (const entry of entries) {
    const result = await coordinator.enqueueResultsAnalysisAutoJob({
      slug, requestId: 'auto-upload:' + entry.metadata.id, committedResponses: [entry],
    });
    assert.equal(result.queued, true);
  }
  const run = await coordinator.runQueuedResultsAnalysisAutoJob();
  if (large) {
    assert.deepEqual(seen, [], 'do not bill for a report with missing participants');
    assert.equal(run.status, 503);
    for (const { metadata, payload } of entries) history.put('responses', metadata.id, payload, metadata);
    time += 60_000;
    assert.equal((await coordinator.runQueuedResultsAnalysisAutoJob()).ok, true);
  } else assert.equal(run.ok, true);
  assert.deepEqual(seen, [13]);
});

for (const resource of ['questions', 'responses']) test(`AI builds refuse a ${resource} index page with misfiled or missing rows`, async () => {
  const history = readableHistory();
  const slug = history.identity.sessionSlug;
  const originalId = resource === 'questions' ? 'qmeta' : 'response-0000';
  const latest = buildIndexKey({ slug, resource, id: 'latest' });
  const original = buildIndexKey({ slug, resource, id: originalId });
  history.put(resource, 'latest', { ...history.identity, questionId: 'q1', type: 'text', prompt: 'Updated?', answer: 'Updated.' },
    { createdAt: '2026-10-01T00:00:00Z', responder: '0x' + '1'.padStart(40, '0') });
  const { get, list } = history.index;
  const read = () => loadWorkerCanonicalResultsAnalysisSource({ env: { CE_STORAGE_INDEX_KV: history.index }, slug, config });
  assert.equal((await read()).ok, true);
  history.index.get = async keys => {
    const rows = await get(keys);
    if (rows?.has?.(latest)) rows.set(latest, await get(original));
    return rows;
  };
  assert.equal((await read()).status, 503, 'another revision cannot stand in for the listed id');
  history.index.get = get;
  history.index.list = async options => latest.startsWith(options.prefix) ? { list_complete: true } : list(options);
  assert.equal((await read()).status, 503, 'a malformed page does not mean this session is empty');
});
