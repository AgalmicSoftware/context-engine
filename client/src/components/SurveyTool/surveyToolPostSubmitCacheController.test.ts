import { readCache, removeCache, writeCache } from '../../utilities/cache/cacheScripts';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import {
  resolveWorkerCanonicalCacheIdentity,
  withWorkerCanonicalCacheIdentity,
} from '../../utilities/survey/workerCanonicalCacheIdentity';
import { isPendingQuestionMetadataPlaceholder } from './surveyQuestionMetadataPlaceholders';
import { createSurveyQuestionsDataRuntime } from './surveyQuestionsDataRuntime';
import { publishSurveyQuestionPoolIfCurrent } from './surveyQuestionsTypes';
import { readCacheFixture } from './surveyTool.testUtils';
import { writeSubmittedResponsesToLocalCaches } from './surveyToolPostSubmitCacheController';
import { buildQuestionIdScopeSignature, normalizeQuestionIdKey } from './surveyToolSignatures';
import { filterChangedResponsesForSubmit } from './surveyToolSubmitTransactionController';

it.each(['worker', '11155420'])('retains survey order through partial edits, clear and remount on %s', async (net) => {
  const slug = 'partial-survey';
  const account = '0xabc';
  const surveyId = 'survey';
  const questionIDs = ['q3', 'q2', 'q1'];
  const definition = { id: surveyId, questionIDs, title: 'Published title' };
  const sessionConfig =
    net === 'worker'
      ? {
          slug,
          sessionId: '0x00112233445566778899aabbccddeeff',
          corsWorkerUrl: 'https://ordering.example.test',
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
          storageProfile: { backend: 'cloudflare', resources: { questions: 'active', surveys: 'active' } },
        }
      : undefined;
  const seed = { surveys: { [surveyId]: definition } };
  const bucket = sessionConfig
    ? withWorkerCanonicalCacheIdentity(seed, resolveWorkerCanonicalCacheIdentity({ sessionConfig, sessionSlug: slug }))
    : seed;
  await writeCache('surveysCache', slug, { [net]: bucket });
  try {
    for (const [index, value] of ['Agree', 'Disagree', ''].entries()) {
      const payload = filterChangedResponsesForSubmit({
        data: {
          responses: questionIDs.map((questionID) => ({
            questionID,
            answer: { value: questionID === 'q2' ? value : '' },
          })),
        },
        changedSet: new Set(['q2']),
        singleQuestionMode: false,
        isStandalone: false,
        HashZero: 'zero',
        surveyId,
      });
      expect(payload.questionIds).toEqual(['q2']);
      const receipt = sessionConfig
        ? {
            workerCanonicalSubmission: true,
            questionResponseRefs: [
              {
                questionId: 'q2',
                storageRef: { id: 'ref-' + index, createdAt: new Date(1700000000000 + index).toISOString() },
              },
            ],
          }
        : { blockNumber: 10 + index };
      const written = await writeSubmittedResponsesToLocalCaches(
        { ...payload, receipt },
        {
          account,
          effectiveDraftSlug: slug,
          singleQuestionMode: false,
          isStandalone: false,
          deepClone: (data) => JSON.parse(JSON.stringify(data)),
          resolveSubmittedCacheWriteContext: () => ({ sessionConfig, sessionSlug: slug, networkIdStr: net }),
        },
      );
      expect(written).toEqual({ questionCacheWritten: true, surveyCacheWritten: true });
      const cache = await readCache('surveysCache', slug);
      expect(readCacheFixture(cache, [net, 'surveys', surveyId])).toEqual(definition);
      expect(readCacheFixture(cache, [net, 'surveyResponses', surveyId, account, 'responses'])).toEqual([
        expect.objectContaining({ questionID: 'q2', answer: { value } }),
      ]);
    }
    const cache = await readCache('surveysCache', slug);
    const ensureQuestionCached = jest.fn();
    const runtime = createSurveyQuestionsDataRuntime({
      inst: { _isMounted: true },
      propsRef: { current: { surveyId, ensureQuestionCached } },
      resolveSlugForIds: () => slug,
      resolveQuestionReadCacheContext: () => ({ sessionSlug: slug, networkIdStr: net }),
      readSurveysCache: () => cache,
      readQuestionsCache: () => ({}),
      getBlockedQuestionIdsSet: () => new Set(),
      surveyLog: { warn: jest.fn() },
      setState: jest.fn(),
      publishSurveyQuestionPoolIfCurrent,
      isPendingQuestionMetadataPlaceholder,
      normalizeQuestionIdKey,
      buildQuestionIdScopeSignature,
    });
    await runtime.fetchQuestionPool();
    expect(ensureQuestionCached.mock.calls.map(([id]) => id)).toEqual(questionIDs);
  } finally {
    await removeCache('surveysCache', slug);
    await removeCache('questionsCache', slug);
  }
});
