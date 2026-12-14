import test from 'node:test';
import { dispatchResultsAnalysisArtifactRequest } from './resultsAnalysisArtifactDispatch.js';
import assert from 'node:assert/strict';

import { dispatchAdminResultsAnalysisStatusRequest as boundary } from './adminResultsAnalysisDispatch.js';

const dispatchAdminResultsAnalysisStatusRequest = (args) => boundary({
  ...args, deps: { ...args.deps, readCurrentSessionConfig: args.deps?.readCurrentSessionConfig || (async ({ env, slug }) => ({
    config: await args.deps?.getSessionConfig?.(env, slug), revision: 1,
  })) },
});

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const readJson = async (response) => JSON.parse(await response.text());

test('admin results-analysis status uses existing admin auth, accepts sessionSlug query, and disables cache', async () => {
  let authHeaderSlug = '';
  let validateAdminCalled = false;
  const response = await dispatchAdminResultsAnalysisStatusRequest({
    request: new Request('https://worker.example/admin/results-analysis/status?sessionSlug=session-a&includeDraft=false', {
      headers: { authorization: 'Bearer token' },
    }),
    env: {},
    baseHeaders: { 'Access-Control-Allow-Origin': 'https://admin.example' },
    slug: '',
    deps: {
      json,
      requireAuth: async ({ request }) => {
        authHeaderSlug = request.headers.get('x-session-slug') || '';
        return { ok: true, slug: authHeaderSlug, payload: { sub: '0xabc' } };
      },
      getSessionConfig: async () => ({
        slug: 'session-a',
        adminAddress: '0xabc',
        resultsAnalysis: { version: 1, generationMode: 'manual' },
      }),
      getCorsContext: async ({ baseHeaders }) => ({ ok: true, headers: baseHeaders }),
      validateAdmin: async () => {
        validateAdminCalled = true;
        return true;
      },
      readResultsAnalysisAdminStatus: async ({ includeDraft }) => ({ ok: true, includeDraft }),
    },
  });
  assert.equal(response.status, 200);
  assert.equal(authHeaderSlug, 'session-a');
  assert.equal(validateAdminCalled, true);
  assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(await readJson(response), { ok: true, includeDraft: false });
});

test('status and published artifact reads keep a transient failure distinct from idle, absence and recovery', async () => {
  const slug = 'session-a';
  const config = { slug, resultsAnalysis: { generationMode: 'automatic' } };
  let status;
  const deps = {
    json,
    requireAuth: async () => ({ ok: true, slug, payload: { sub: '0xabc' } }),
    getSessionConfig: async () => config,
    getCorsContext: async () => ({ ok: true, headers: {} }),
    validateAdmin: async () => true,
    evaluateResultsAnalysisViewerEligibility: () => ({ ok: true }),
    authorizeCloudflareStorageResourceRead: async () => ({ ok: true }),
    readCoordinatedResultsAnalysisStatus: async () => status,
  };
  const admin = () => dispatchAdminResultsAnalysisStatusRequest({
    request: new Request('https://worker.example/admin/results-analysis/status'), slug, env: {}, deps,
  });
  const viewer = () => dispatchResultsAnalysisArtifactRequest({
    request: new Request('https://worker.example/results-analysis/artifact'), slug, env: {}, config, deps,
  });
  for (const lastGood of [null, { draftId: 'saved', artifact: { kind: 'ce_session_results_analysis_artifact' } }]) {
    status = { ok: false, status: 503, error: 'Coordinator busy. Retry.', retryAfterMs: 2000 };
    for (const read of [admin, viewer]) {
      const response = await read();
      const body = await readJson(response);
      assert.equal(response.status, 503);
      assert.equal(response.headers.get('Cache-Control'), 'private, no-store');
      assert.equal(body.ok, false);
      assert.equal(body.error, status.error);
      assert.equal(body.retryAfterMs, 2000);
      assert.equal(body.state, undefined);
      assert.equal(body.jobState, undefined);
    }
    status = { ok: true, state: lastGood ? { jobState: 'succeeded', lastGood } : {} };
    const recovered = await admin();
    assert.equal(recovered.status, 200);
    assert.equal((await readJson(recovered)).state.jobState, lastGood ? 'succeeded' : 'idle');
    const artifact = await viewer();
    assert.equal(artifact.status, lastGood ? 200 : 404);
    if (lastGood) assert.equal((await readJson(artifact)).artifact.kind, lastGood.artifact.kind);
  }
});

test('admin status preserves the reason and exhaustion flag after automatic retries stop', async () => {
  const response = await dispatchAdminResultsAnalysisStatusRequest({
    request: new Request('https://worker.example/admin/results-analysis/status?sessionSlug=session-a'),
    env: {}, baseHeaders: {}, slug: 'session-a',
    deps: {
      json,
      requireAuth: async () => ({ ok: true, slug: 'session-a', payload: { sub: '0xabc' } }),
      getSessionConfig: async () => ({ slug: 'session-a', resultsAnalysis: { generationMode: 'automatic' } }),
      getCorsContext: async () => ({ ok: true, headers: {} }),
      validateAdmin: async () => true,
      readCoordinatedResultsAnalysisStatus: async () => ({ ok: true, state: {
        jobState: 'failed', queued: null,
        lastFailure: { trigger: 'automatic', status: 503, error: 'Provider failed.', retriesExhausted: true },
      } }),
    },
  });
  assert.equal(response.status, 200);
  const body = await readJson(response);
  assert.equal(body.state.jobState, 'failed');
  assert.equal(body.state.active, null);
  assert.equal(body.state.lastFailure.retriesExhausted, true);
  assert.equal(body.state.lastFailure.error, 'Provider failed.');
  assert.equal(body.state.lastFailure.nextAttemptAtMs, undefined);
});
