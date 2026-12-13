import assert from 'node:assert/strict';
import test from 'node:test';

import { assertWithinEstimatedCostBudget, buildExperimentPlan } from '../src/experiment-plan.mjs';

const questionBank = {
  benchmarkId: 'plan-test',
  questions: [{
    id: 'q1',
    canonicalPrompt: 'A should happen.',
    reversedPrompt: 'A should not happen.',
  }],
};

test('experiment plan exposes exact calls, bounded token estimates, cost, and readiness', () => {
  const plan = buildExperimentPlan({
    questionBank,
    modelRoster: {
      models: [{
        id: 'model-a', model: 'provider/model-a', provider: 'openrouter', maxTokens: 100,
        structuredOutput: 'json_schema',
        providerRouting: { allow_fallbacks: false, require_parameters: true },
        pricing: { inputPerMillion: 1, outputPerMillion: 2 },
      }],
    },
    repeats: 10,
    env: { OPENROUTER_API_KEY: 'configured' },
  });

  assert.equal(plan.totalCalls, 20);
  assert.equal(plan.models[0].calls, 20);
  assert.equal(plan.models[0].estimatedOutputTokens, 2000);
  assert.equal(plan.models[0].readiness.configured, true);
  assert.equal(plan.models[0].structuredOutput, 'json_schema');
  assert.equal(plan.models[0].providerRouting.allow_fallbacks, false);
  assert.ok(plan.estimatedInputTokens > 0);
  assert.ok(plan.estimatedCostUsd > 0);
  assert.equal(plan.questionBankHash.length, 64);
});

test('experiment plan keeps unknown provider pricing explicit', () => {
  const plan = buildExperimentPlan({
    questionBank,
    modelRoster: { models: [{ id: 'model-a', model: 'model-a', provider: 'openrouter' }] },
    repeats: 1,
    env: {},
  });
  assert.equal(plan.estimatedCostUsd, null);
  assert.equal(plan.models[0].estimatedCostUsd, null);
  assert.equal(plan.models[0].readiness.configured, false);
});

test('estimated cost budget rejects unknown or over-budget OpenRouter plans', () => {
  assert.deepEqual(assertWithinEstimatedCostBudget({ estimatedCostUsd: 4.5 }, 5), {
    estimatedCostUsd: 4.5,
    maxEstimatedCostUsd: 5,
  });
  assert.throws(
    () => assertWithinEstimatedCostBudget({ estimatedCostUsd: 5.5 }, 5),
    /exceeds the \$5 ceiling/
  );
  assert.throws(
    () => assertWithinEstimatedCostBudget({ estimatedCostUsd: null }, 5),
    /unknown estimated cost/
  );
});

test('retry budget is reserved before dispatch and completed responses cost nothing on resume', async () => {
  const { runBenchmark } = await import('../src/runner.mjs');
  const config = { questionBank, repeats: 1, maxAttempts: 3, concurrency: 1, modelRoster: {
    models: [{ id: 'a', model: 'a', provider: 'openrouter', pricing: { inputPerMillion: 2, outputPerMillion: 5 } }],
  } };
  const plan = buildExperimentPlan(config);
  assert.equal(plan.totalCalls, 2);
  assert.equal(plan.maxCalls, 6);
  assert.equal(plan.estimatedCostWithRetriesUsd, 3 * plan.estimatedCostUsd);
  let calls = 0;
  const run = (limit, existingRuns = []) => runBenchmark({
    ...config, existingRuns, sleepImpl: async () => {},
    beforeDispatch: pendingTasks => assertWithinEstimatedCostBudget(buildExperimentPlan({ ...config, pendingTasks }), limit),
    callModelImpl: async () => (++calls % 3 ? 'unparseable' : '{"answer":"Agree","confidence":0.7,"rationale":"bounded"}'),
  });
  await assert.rejects(run(plan.estimatedCostUsd), /including retries exceeds/);
  assert.equal(calls, 0);
  const { runs } = await run(plan.estimatedCostWithRetriesUsd);
  assert.equal(calls, 6);
  assert.equal((await run(plan.estimatedCostUsd, runs)).resumedRuns, 2);
  assert.equal(calls, 6);
  assert.equal((await run(plan.estimatedCostUsd * 2, runs.slice(0, 1))).resumedRuns, 1);
  assert.equal(calls, 9);
});

test('plans separate logical attempts and HTTP requests for concurrent auto fallback', () => {
  for (const [provider, structuredOutput, maxHttpRequests] of [
    ['local', 'auto', 8], ['openrouter', 'json_schema', 6], ['mock', 'auto', 0],
  ]) {
    const plan = buildExperimentPlan({ questionBank, repeats: 1, maxAttempts: 3,
      modelRoster: { models: [{ id: 'a', model: 'fixture', provider, structuredOutput }] } });
    assert.equal(plan.maxCalls, 6);
    assert.equal(plan.maxHttpRequests, maxHttpRequests);
    assert.equal(plan.models[0].maxHttpRequests, maxHttpRequests);
  }
});
