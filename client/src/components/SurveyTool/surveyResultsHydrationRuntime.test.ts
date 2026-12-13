import {
  fetchSurveyResultsQuestionModeResponses,
  fetchSurveyResultsSurveyModeResponses,
  type SurveyResultsHydrationInstance,
  type SurveyResultsHydrationPorts,
} from './surveyResultsHydrationRuntime';
import { runSurveyResultsQuestionNetworkAsyncReadController } from './surveyResultsQuestionNetworkReadController';
import { buildSurveyResultsHtmlReportAnswersForExport } from './surveyResultsHtmlReportDataModel';
import { buildSimulatedDemoResultsNetworkData } from './surveyPolisDemoResultsData';
import type { SurveyResultsProps, SurveyResultsState } from './SurveyResults';

type PatchCall = {
  afterApply?: () => void;
  patch: Record<string, unknown>;
};

const createInstance = (): SurveyResultsHydrationInstance => ({
  _surveyModeSourceCacheNonce: 0,
  _surveyModeSourceCoarseSignature: '',
  _surveyModeSourcePayloadRefSignature: '',
  _surveyModeSourceSignature: '',
  _surveysCacheChangeNonce: 0,
});

const createProps = (patch: Record<string, unknown> = {}): SurveyResultsProps =>
  ({
    isQuestionCacheReady: true,
    network: { id: 11155420 },
    networkChainId: 11155420,
    ...patch,
  }) as SurveyResultsProps;

const createState = (patch: Record<string, unknown> = {}): SurveyResultsState =>
  ({
    filteredQuestionsCount: 0,
    filteredResponsesCount: 0,
    isFilterActive: false,
    sbtFilteredAggregatorQuestionResponses: {},
    surveyId: '',
    viewMode: 'questions',
    ...patch,
  }) as SurveyResultsState;

const parseResponse = <T>(responseData: T): T | Record<string, unknown> | null => {
  if (typeof responseData !== 'string') return responseData;
  return JSON.parse(responseData) as Record<string, unknown>;
};

const createPorts = ({
  props = createProps(),
  state = createState(),
  surveyCache = {},
  questionNetworkData = { questions: {}, questionResponses: {} },
  effectiveSlug = 'session-one',
}: {
  props?: SurveyResultsProps;
  state?: SurveyResultsState;
  surveyCache?: Record<string, unknown>;
  questionNetworkData?: Record<string, unknown>;
  effectiveSlug?: string;
} = {}) => {
  const patchCalls: PatchCall[] = [];
  const reapplyQuestionFilters = jest.fn();
  const ports: SurveyResultsHydrationPorts = {
    applyStatePatch: (patch, afterApply) => {
      patchCalls.push({ patch: patch as Record<string, unknown>, afterApply });
      if (afterApply) afterApply();
    },
    getEffectiveSlug: () => effectiveSlug,
    getHiddenQuestionIds: () => new Set<string>(),
    getNetworkQuestionsForCurrentContext: () => ({
      q1: { id: 'q1', type: 'text' },
      q2: { id: 'q2', type: 'text' },
    }),
    getProps: () => props,
    getScopedQuestionNetworkData: async () => questionNetworkData as never,
    getState: () => state,
    logWarn: jest.fn(),
    parseResponse,
    readSurveyCache: async () => surveyCache,
    readSurveyCacheSync: () => surveyCache,
    reapplyQuestionFilters,
  };
  return {
    patchCalls,
    ports,
    reapplyQuestionFilters,
  };
};

describe('surveyResultsHydrationRuntime', () => {
  it.each([{ slugs: ['latest', 'older'] }, { slugs: ['older', 'latest'] }, { slugs: ['latest'] }])(
    'keeps a newer withdrawal through hydration, counting and export %j',
    async ({ slugs }) => {
      const { result } = await runSurveyResultsQuestionNetworkAsyncReadController({
        netIdStr: '11155420',
        questionReadSlugs: slugs,
        ports: {
          readQuestionBucket: (slug) => ({
            questions: { q1: { type: 'binary', sessionSlug: 'latest', sessionSlugExplicit: true } },
            questionResponses: {
              q1: {
                participant: JSON.stringify({ answer: { value: slug === 'latest' ? '' : 'Agree' } }),
              },
            },
            questionResponsesMeta: { q1: { participant: { bn: slug === 'latest' ? 200 : 100 } } },
          }),
        },
      });
      const { ports, patchCalls } = createPorts({ effectiveSlug: slugs[0], questionNetworkData: result });
      await fetchSurveyResultsQuestionModeResponses({ instance: createInstance(), ports });
      const { totalResponsesCount, aggregatorQuestionResponses } = patchCalls[0].patch;
      expect(totalResponsesCount).toBe(0);
      expect(aggregatorQuestionResponses).toMatchObject({ q1: [{ response: { answer: { value: '' } } }] });
      expect(
        buildSurveyResultsHtmlReportAnswersForExport({
          networkQuestions: result.questions,
          aggregatorQuestionResponses,
        }),
      ).toEqual([]);
    },
  );

  it('hydrates survey-mode cache once per source signature', async () => {
    const instance = createInstance();
    const state = createState({
      surveyId: '0xABC',
      viewMode: 'survey',
    });
    const surveyCache = {
      11155420: {
        surveyResponses: {
          '0xabc': {
            '0xResponder': JSON.stringify({
              responses: [
                {
                  answer: { value: 'Yes' },
                  questionID: 'Q1',
                  timeStamp: 123,
                },
              ],
            }),
          },
        },
        surveyResponsesLatestBlock: {
          '0xabc': 12,
        },
        surveys: {
          '0xabc': {
            documentURLs: ['https://example.test/doc'],
            questionIDs: ['Q1', 'Q2'],
            title: 'Session pulse',
          },
        },
        surveysLatestBlock: 15,
      },
    };
    const harness = createPorts({ state, surveyCache });

    await fetchSurveyResultsSurveyModeResponses({
      instance,
      ports: harness.ports,
    });
    await fetchSurveyResultsSurveyModeResponses({
      instance,
      ports: harness.ports,
    });

    expect(harness.patchCalls).toHaveLength(1);
    expect(harness.patchCalls[0].patch).toMatchObject({
      filteredResponsesCount: 1,
      surveyDocumentURLs: ['https://example.test/doc'],
      surveyResultsHydrated: true,
      surveyTitle: 'Session pulse',
      totalQuestionsCount: 2,
      totalResponsesCount: 1,
    });
    expect(harness.patchCalls[0].patch.aggregateQuestionResponses).toHaveProperty('q1');
    expect(harness.patchCalls[0].patch.aggregateQuestionResponses).toHaveProperty('q2');
    expect(instance._surveyModeSourceSignature).toContain('0xabc');
  });

  it('clears the last reader’s survey once when this reader has nothing cached', async () => {
    const instance = createInstance();
    instance._surveyModeSourceSignature = 'session-one|11155420|0xabc|reader-a';
    const harness = createPorts({ state: createState({ surveyId: '0xabc', viewMode: 'survey' }) });

    await fetchSurveyResultsSurveyModeResponses({ instance, ports: harness.ports });
    await fetchSurveyResultsSurveyModeResponses({ instance, ports: harness.ports });

    expect(harness.patchCalls).toHaveLength(1);
    expect(harness.patchCalls[0].patch).toMatchObject({
      aggregateQuestionResponses: {},
      responses: [],
      surveyDocumentURLs: [],
      surveyResultsHydrated: false,
      surveyTitle: '',
      totalResponsesCount: 0,
    });
  });

  it('leaves a hydration that finished while the cache was read', async () => {
    const instance = createInstance();
    const harness = createPorts({ state: createState({ surveyId: '0xabc', viewMode: 'survey' }) });

    await fetchSurveyResultsSurveyModeResponses({
      instance,
      ports: {
        ...harness.ports,
        readSurveyCache: async () => {
          instance._surveyModeSourceSignature = 'session-one|11155420|0xabc|newer';
          return {};
        },
      },
    });

    expect(harness.patchCalls).toHaveLength(0);
    expect(instance._surveyModeSourceSignature).toBe('session-one|11155420|0xabc|newer');
  });

  it('keeps only string document URLs and titles from uploaded survey metadata', async () => {
    const state = createState({ surveyId: '0xabc', viewMode: 'survey' });
    const surveyCache = {
      11155420: {
        surveyResponses: { '0xabc': {} },
        surveys: {
          '0xabc': {
            documentURLs: ['https://example.test/doc', { href: 'https://example.test/object' }, 42, '   '],
            questionIDs: ['Q1'],
            title: { text: 'Not a title' },
          },
        },
      },
    };
    const harness = createPorts({ state, surveyCache });

    await fetchSurveyResultsSurveyModeResponses({ instance: createInstance(), ports: harness.ports });

    expect(harness.patchCalls[0].patch).toMatchObject({
      surveyDocumentURLs: ['https://example.test/doc'],
      surveyTitle: '',
    });
  });

  it('applies question-mode patch before reapplying active filters', async () => {
    const state = createState({
      filteredQuestionsCount: 1,
      filteredResponsesCount: 1,
      isFilterActive: true,
      sbtFilteredAggregatorQuestionResponses: { q1: [{ responder: '0xOld' }] },
      viewMode: 'questions',
    });
    const harness = createPorts({
      state,
      questionNetworkData: {
        questions: {
          Q1: { id: 'Q1', prompt: 'Question one' },
        },
        questionResponses: {
          Q1: {
            '0xResponder': JSON.stringify({
              answer: { value: 'Yes' },
              sessionSlug: 'session-one',
              timeStamp: 9,
            }),
          },
        },
      },
    });

    await fetchSurveyResultsQuestionModeResponses({
      instance: createInstance(),
      ports: harness.ports,
    });

    expect(harness.patchCalls).toHaveLength(1);
    expect(harness.patchCalls[0].patch).toMatchObject({
      filteredQuestionsCount: 1,
      filteredResponsesCount: 1,
      questionResultsHydrated: true,
      totalQuestionsCount: 1,
      totalResponsesCount: 1,
    });
    expect(harness.reapplyQuestionFilters).toHaveBeenCalledTimes(1);
  });

  it('uses the latest filter state after async question cache reads', async () => {
    let currentState = createState({
      isFilterActive: false,
      viewMode: 'questions',
    });
    const activeState = createState({
      filteredQuestionsCount: 1,
      filteredResponsesCount: 1,
      isFilterActive: true,
      sbtFilteredAggregatorQuestionResponses: { q1: [{ responder: '0xFiltered' }] },
      viewMode: 'questions',
    });
    const questionNetworkData = {
      questions: {
        Q1: { id: 'Q1', prompt: 'Question one' },
      },
      questionResponses: {
        Q1: {
          '0xResponder': JSON.stringify({
            answer: { value: 'Yes' },
            sessionSlug: 'session-one',
            timeStamp: 9,
          }),
        },
      },
    };
    const harness = createPorts({
      state: currentState,
      questionNetworkData,
    });

    await fetchSurveyResultsQuestionModeResponses({
      instance: createInstance(),
      ports: {
        ...harness.ports,
        getScopedQuestionNetworkData: async () => {
          currentState = activeState;
          return questionNetworkData as never;
        },
        getState: () => currentState,
      },
    });

    expect(harness.patchCalls).toHaveLength(1);
    expect(harness.patchCalls[0].patch).toMatchObject({
      filteredQuestionsCount: 1,
      filteredResponsesCount: 1,
      questionResultsHydrated: true,
      sbtFilteredAggregatorQuestionResponses: activeState.sbtFilteredAggregatorQuestionResponses,
      totalQuestionsCount: 1,
      totalResponsesCount: 1,
    });
    expect(harness.reapplyQuestionFilters).toHaveBeenCalledTimes(1);
  });

  it('strips cache-sourced demo rows outside simulated demo sessions', async () => {
    const harness = createPorts({
      questionNetworkData: {
        questions: {
          q1: { id: 'q1', prompt: 'Question one' },
        },
        questionResponses: {
          q1: {
            '0xdemo': {
              answer: { value: 'Agree' },
              source: 'demo-polis-data',
            },
            '0xlive': {
              answer: { value: 'Yes' },
              sessionSlug: 'session-one',
            },
          },
        },
      },
    });

    await fetchSurveyResultsQuestionModeResponses({
      instance: createInstance(),
      ports: harness.ports,
    });

    const patch = harness.patchCalls[0].patch;
    const rows = (patch.aggregatorQuestionResponses as Record<string, Array<{ responder: string }>>).q1;
    expect(rows.map((row) => row.responder)).toEqual(['0xlive']);
    expect(patch.questionResponses).toEqual({
      q1: {
        '0xlive': {
          answer: { value: 'Yes' },
          sessionSlug: 'session-one',
        },
      },
    });
  });

  it('adds demo-2 responses to display copies while live rows win without losing numeric zero', async () => {
    const simulated = buildSimulatedDemoResultsNetworkData('demo-2');
    expect(simulated).not.toBeNull();
    const [questionId, fixtureResponders] = Object.entries(simulated?.questionResponses || {}).find(
      ([, responders]) => Object.keys(responders || {}).length > 0,
    ) as [string, Record<string, unknown>];
    const [fixtureResponder] = Object.keys(fixtureResponders);
    const liveResponderKey = fixtureResponder.toUpperCase();
    const staleQuestionId = '0xstale-cache-question';
    const questionNetworkData = {
      questions: {
        [questionId]: {
          id: questionId,
          prompt: 'Live metadata wins',
          sessionSlug: 'demo-2',
          sessionSlugExplicit: true,
          type: 'rating',
        },
        [staleQuestionId]: {
          id: staleQuestionId,
          prompt: 'Stale fixture metadata',
          source: 'demo-polis-data',
        },
      },
      questionResponses: {
        [questionId]: {
          [liveResponderKey]: {
            answer: { encrypted: false, value: 0 },
            questionId,
            sessionSlug: 'demo-2',
            timeStamp: 0,
            type: 'rating',
          },
          '0xstale-cache-responder': {
            answer: { value: 'Disagree' },
            source: 'demo-polis-data',
          },
        },
        [staleQuestionId]: {
          '0xstale-only': {
            answer: { value: 'Agree' },
            source: 'demo-polis-data',
          },
        },
      },
    };
    const cacheSnapshot = JSON.parse(JSON.stringify(questionNetworkData));
    const harness = createPorts({
      effectiveSlug: 'demo-2',
      questionNetworkData,
    });

    await fetchSurveyResultsQuestionModeResponses({
      instance: createInstance(),
      ports: harness.ports,
    });

    expect(questionNetworkData).toEqual(cacheSnapshot);
    expect(Object.keys(questionNetworkData.questions)).toHaveLength(2);

    const patch = harness.patchCalls[0].patch;
    expect(patch.totalQuestionsCount).toBe(Object.keys(simulated?.questions || {}).length);
    const questionResponses = patch.questionResponses as Record<string, Record<string, unknown>>;
    expect(questionResponses[questionId]).toHaveProperty(liveResponderKey);
    expect(questionResponses[questionId]).not.toHaveProperty('0xstale-cache-responder');
    expect(questionResponses).not.toHaveProperty(staleQuestionId);

    const aggregator = patch.aggregatorQuestionResponses as Record<
      string,
      Array<{ responder: string; response: { answer?: { value?: unknown }; source?: unknown } }>
    >;
    const liveRows = aggregator[questionId].filter((row) => row.responder === fixtureResponder.toLowerCase());
    expect(liveRows).toHaveLength(1);
    expect(liveRows[0].response.answer?.value).toBe(0);
    expect(liveRows[0].response.source).not.toBe('demo-polis-data');
    expect(
      Object.values(aggregator)
        .flat()
        .some((row) => row.responder === '0xstale-cache-responder'),
    ).toBe(false);
    expect(aggregator).not.toHaveProperty(staleQuestionId);
  });
});

it('discards late cache reads after switching the Results route', async () => {
  const state = createState({ surveyId: '0xabc', viewMode: 'survey' });
  const harness = createPorts({ state });
  const instance = createInstance();
  const survey = fetchSurveyResultsSurveyModeResponses({
    instance,
    ports: {
      ...harness.ports,
      readSurveyCache: async () => ({ 11155420: { surveys: { '0xabc': { title: 'Prior survey' } } } }),
    },
  });
  state.viewMode = 'questions';
  state.surveyId = '';
  await survey;
  expect(harness.patchCalls).toEqual([]);

  const questions = fetchSurveyResultsQuestionModeResponses({ instance, ports: harness.ports });
  state.viewMode = 'survey';
  state.surveyId = '0xabc';
  await questions;
  expect(harness.patchCalls).toEqual([]);
});

it('does not publish every survey row while an active responder selection is being reapplied', async () => {
  const state = createState({
    surveyId: '0xabc',
    viewMode: 'survey',
    filterState: { sbtFilter: { selectedSBTGroupsResponder: [{ address: '0x1' }] } },
  });
  const surveyCache = {
    11155420: {
      surveys: { '0xabc': { questionIDs: ['q1'] } },
      surveyResponses: { '0xabc': { '0xa': { responses: [{ questionID: 'q1', answer: { value: 'Yes' } }] } } },
    },
  };
  const harness = createPorts({ state, surveyCache });
  await fetchSurveyResultsSurveyModeResponses({ instance: createInstance(), ports: harness.ports });
  expect(harness.patchCalls[0].patch).toMatchObject({
    totalResponsesCount: 1,
    filteredResponsesCount: 0,
    filteredQuestionsCount: 0,
    sbtFilteredResponses: [],
    sbtFilteredAggregatorQuestionResponses: {},
  });
  expect(harness.patchCalls[0].patch.responses).toHaveLength(1);
});
