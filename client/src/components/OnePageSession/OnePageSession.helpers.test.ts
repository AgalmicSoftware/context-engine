import { presentFixture, fixtureRecord } from '../../utilities/web3/web3.testUtils';
import { readCacheFixture, cacheFixtureArray } from '../../utilities/survey/survey.testUtils';
import {
  buildAggregatorFromLocalCache,
  computeAggregatorSourceSnapshotSignature,
  hasCachedCreateSbtForm,
} from './OnePageSession';
import {
  buildDemoFixtureAggregatorRows,
  buildOnePageSessionAggregatorCacheResult,
  mergeAggregatorResultRows,
  shouldUseBuiltInDemoAggregatorFallback,
} from './onePageSessionAggregatorCacheRuntime';
import { loadDemoSessionFixtures } from '../SurveyTool/demoSessionFixtureLoader';

describe('OnePageSession helpers', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  describe('hasCachedCreateSbtForm', () => {
    it('returns false when no cache exists', () => {
      expect(hasCachedCreateSbtForm('edge')).toBe(false);
    });

    it('migrates legacy cache to the group-aware key', () => {
      const legacyPayload = {
        sbtName: 'Alpha',
        sbtDescription: 'Legacy draft details',
      };
      sessionStorage.setItem('createSbtFormCache', JSON.stringify(legacyPayload));

      const found = hasCachedCreateSbtForm('edge');

      expect(found).toBe(true);
      expect(sessionStorage.getItem('createSbtFormCache')).toBeNull();
      expect(sessionStorage.getItem('dg:createSbtFormCache:edge')).toBe(JSON.stringify(legacyPayload));
    });

    it('detects cached tags or distribution data', () => {
      sessionStorage.setItem(
        'dg:createSbtFormCache:',
        JSON.stringify({
          sbtName: 'Alpha',
          tags: ['alpha'],
          sbtDistribution: { isLimited: true },
        }),
      );

      expect(hasCachedCreateSbtForm()).toBe(true);
    });
  });

  describe('buildAggregatorFromLocalCache', () => {
    it('retains supported readable responses and preserves invalid source entries', () => {
      const networkObj = {
        questions: {
          q1: { id: 'q1', type: 'binary' },
          q2: { id: 'q2', type: 'binary' },
        },
        questionResponses: {
          q1: {
            '0xA': JSON.stringify({
              type: 'binary',
              answer: { value: 'yes' },
            }),
            '0xB': JSON.stringify({
              type: 'rating',
              answer: { value: 5 },
            }),
          },
          q2: {
            '0xC': '{bad json',
            '0xD': JSON.stringify({
              type: 'binary',
              answer: { value: '*' },
            }),
            '0xE': JSON.stringify({
              type: 'binary',
              answer: { encrypted: true },
            }),
          },
        },
      };

      const { map, dirty } = buildAggregatorFromLocalCache(networkObj);

      expect(dirty).toBe(false);
      expect(map.q1).toHaveLength(2);
      expect(map.q1[0]).toMatchObject({
        responder: '0xA',
        questionId: 'q1',
      });
      expect(map.q2).toHaveLength(0);
      expect(networkObj.questionResponses.q2['0xC']).toBe('{bad json');
    });

    it('reuses parse memo across repeated aggregator builds', () => {
      const networkObj = {
        questions: {
          q1: { id: 'q1', type: 'binary' },
        },
        questionResponses: {
          q1: {
            '0xA': JSON.stringify({
              type: 'binary',
              answer: { value: 'yes' },
            }),
          },
        },
      };
      const parseMemo = new Map();
      const parseSpy = jest.spyOn(JSON, 'parse');
      try {
        buildAggregatorFromLocalCache(networkObj, { parseMemo });
        buildAggregatorFromLocalCache(networkObj, { parseMemo });

        expect(parseSpy).toHaveBeenCalledTimes(1);
      } finally {
        parseSpy.mockRestore();
      }
    });

    it('preserves raw string payload formatting for accepted binary responses', () => {
      const rawBinaryPayload = '{"type":"binary","answer":{"value":"yes"},"meta":{"order":[3,2,1]}}';
      const networkObj = {
        questions: {
          q1: { id: 'q1', type: 'binary' },
        },
        questionResponses: {
          q1: {
            '0xA': rawBinaryPayload,
          },
        },
      };

      const { map } = buildAggregatorFromLocalCache(networkObj);

      expect(map.q1).toHaveLength(1);
      expect(map.q1[0].response).toBe(rawBinaryPayload);
    });

    it('drops built-in Polis demo fixture rows from live aggregators', () => {
      const networkObj = {
        questions: {
          q1: { id: 'q1', type: 'binary' },
        },
        questionResponses: {
          q1: {
            '0xFixture': JSON.stringify({
              type: 'binary',
              answer: { value: 'Agree', encrypted: false },
              source: 'demo-polis-data',
            }),
            '0xLive': JSON.stringify({
              type: 'binary',
              answer: { value: 'Agree', encrypted: false },
            }),
          },
        },
      };

      const { map } = buildAggregatorFromLocalCache(networkObj);

      expect(map.q1).toHaveLength(1);
      expect(map.q1[0]).toMatchObject({
        responder: '0xLive',
        questionId: 'q1',
      });
      expect(JSON.stringify(map)).not.toContain('0xFixture');
      expect(JSON.stringify(map)).not.toContain('demo-polis-data');
    });

    it('requires visible question metadata to belong to the route session', () => {
      const leakedResponder = '0x02a2a289d5cde3c7d7b957c7f32299ca35d53526';
      const binaryResponse = {
        type: 'binary',
        answer: { value: 'yes', encrypted: false },
      };
      const networkObj = {
        questions: {
          qLocal: { id: 'qLocal', type: 'binary', sessionSlug: 'edge' },
          qLegacyBucket: {
            id: 'qLegacyBucket',
            type: 'binary',
            sessionSlug: 'demo',
            sessionSlugExplicit: false,
          },
          qForeignImplicit: { id: 'qForeignImplicit', type: 'binary', sessionSlug: 'demo' },
          qForeignExplicit: {
            id: 'qForeignExplicit',
            type: 'binary',
            sessionSlug: 'demo',
            sessionSlugExplicit: true,
          },
          qPending: {
            id: 'qPending',
            type: 'binary',
            __ceQuestionMetadataPending: true,
          },
        },
        questionResponses: {
          qLocal: { '0xLocal': binaryResponse },
          qLegacyBucket: { '0xLegacy': binaryResponse },
          qForeignImplicit: { [leakedResponder]: binaryResponse },
          qForeignExplicit: { [leakedResponder]: binaryResponse },
          qPending: { [leakedResponder]: binaryResponse },
        },
      };

      const { map } = buildAggregatorFromLocalCache(networkObj, { sessionSlug: 'edge' });

      expect(Object.keys(map).sort()).toEqual(['qLegacyBucket', 'qLocal']);
      expect(JSON.stringify(map).toLowerCase()).not.toContain(leakedResponder);
    });

    it('rejects explicitly foreign real response bindings from the demo aggregator', () => {
      const networkObj = {
        questions: {
          qDemo: {
            id: 'qDemo',
            type: 'binary',
            sessionSlug: 'demo',
            sessionSlugExplicit: true,
          },
        },
        questionResponses: {
          qDemo: {
            '0xDemo': JSON.stringify({
              type: 'binary',
              sessionSlug: 'demo',
              answer: { value: 'Agree', encrypted: false },
            }),
            '0xLegacyDemo': JSON.stringify({
              type: 'binary',
              answer: { value: 'Unsure', encrypted: false },
            }),
            '0xForeign': JSON.stringify({
              type: 'binary',
              sessionSlug: 'test-2',
              answer: { value: 'Disagree', encrypted: false },
            }),
          },
        },
      };

      const { map } = buildAggregatorFromLocalCache(networkObj, { sessionSlug: 'demo' });

      expect(map.qDemo.map((row) => row.responder).sort()).toEqual(['0xDemo', '0xLegacyDemo']);
      expect(JSON.stringify(map)).not.toContain('0xForeign');
      expect(JSON.stringify(map)).not.toContain('test-2');
    });
  });

  describe('computeAggregatorSourceSnapshotSignature', () => {
    it('changes when rating fields mutate on object-form responses', () => {
      const questionResponses = {
        q1: {
          '0xA': {
            type: 'binary',
            answer: { value: 'Agree', encrypted: false },
            conviction: 3,
          },
        },
      };

      const first = computeAggregatorSourceSnapshotSignature(questionResponses);
      questionResponses.q1['0xA'].conviction = 9;
      const second = computeAggregatorSourceSnapshotSignature(questionResponses);

      expect(second).not.toBe(first);
    });
  });

  describe('demo fixture aggregator support', () => {
    it('waits for the demo fixtures instead of building unscoped demo rows', () => {
      jest.isolateModules(() => {
        // A fresh runtime whose fixture chunk has not loaded yet.
        const runtime = jest.requireActual<typeof import('./onePageSessionAggregatorCacheRuntime')>(
          './onePageSessionAggregatorCacheRuntime',
        );
        const readQuestionsCache = jest.fn(() => ({ 84532: { questions: {}, questionResponses: {} } }));
        expect(runtime.buildDemoFixtureAggregatorRows('demo-2', 'demo-2')).toBeNull();
        const result = runtime.buildOnePageSessionAggregatorCacheResult({
          cacheScope: '84532',
          displaySlug: 'demo',
          isQuestionCacheReady: true,
          questionSourceSlug: '',
          readQuestionsCache,
          resolveQuestionPool: () => [],
          workerCacheIdentity: null,
          writeQuestionsCache: jest.fn(),
        });
        expect(result).toEqual({ map: {}, signature: '0:0:0', sourceSignature: 'demo||84532||demo-fixtures-loading' });
        expect(readQuestionsCache).not.toHaveBeenCalled();
      });
    });

    describe('once the demo fixtures have loaded', () => {
      beforeAll(() => loadDemoSessionFixtures());

      it('enables only the built-in or correctly scoped simulated demo sources', () => {
        expect(shouldUseBuiltInDemoAggregatorFallback('demo', '')).toBe(true);
        expect(shouldUseBuiltInDemoAggregatorFallback('demo', 'demo')).toBe(true);
        expect(shouldUseBuiltInDemoAggregatorFallback('demo-2', '')).toBe(true);
        expect(shouldUseBuiltInDemoAggregatorFallback('demo-2', 'demo-2')).toBe(true);
        expect(shouldUseBuiltInDemoAggregatorFallback('demo-2', 'demo-sh')).toBe(false);
        expect(shouldUseBuiltInDemoAggregatorFallback('demo-1', 'demo-1')).toBe(false);
      });

      it('builds typed demo-2 rows with fixture question ids and no rows for other slugs', () => {
        const rows = buildDemoFixtureAggregatorRows('demo-2', 'demo-2');

        expect(rows).not.toBeNull();
        expect(Object.keys(presentFixture(rows))).toHaveLength(40);
        expect(Object.values(presentFixture(rows)).flat().length).toBeGreaterThan(1000);
        expect(
          Object.values(presentFixture(rows))
            .flat()
            .every((row) => JSON.parse(row.response).source === 'demo-polis-data'),
        ).toBe(true);
        expect(buildDemoFixtureAggregatorRows('demo-sh', 'demo-sh')).toBeNull();
        expect(buildDemoFixtureAggregatorRows('demo-2', 'demo-sh')).toBeNull();
      });

      it('lets live rows replace simulated rows from the same responder only', () => {
        const target = {
          q1: [
            { responder: '0xA', questionId: 'q1', response: 'fixture-a' },
            { responder: '0xB', questionId: 'q1', response: 'fixture-b' },
          ],
        };

        mergeAggregatorResultRows(
          target,
          { q1: [{ responder: '0xa', questionId: 'q1', response: 'live-a' }] },
          { sourceWinsResponderCollisions: true },
        );

        expect(target.q1).toEqual([
          { responder: '0xB', questionId: 'q1', response: 'fixture-b' },
          { responder: '0xa', questionId: 'q1', response: 'live-a' },
        ]);
      });

      it('returns demo-2 fixture rows without a cache scope and overlays live cache rows by responder', () => {
        const fixtureRows = buildDemoFixtureAggregatorRows('demo-2', 'demo-2');
        const questionId = Object.keys(presentFixture(fixtureRows))[0];
        const fixtureResponder = presentFixture(fixtureRows)[questionId][0].responder;
        const readQuestionsCache = jest.fn(() => ({
          84532: {
            questions: {
              [questionId]: {
                id: questionId,
                type: 'binary',
                sessionSlug: 'demo-2',
                sessionSlugExplicit: true,
              },
            },
            questionResponses: {
              [questionId]: {
                [fixtureResponder]: {
                  type: 'binary',
                  sessionSlug: 'demo-2',
                  answer: { value: 'Disagree', encrypted: false },
                },
              },
            },
          },
        }));
        const baseParams = {
          displaySlug: 'demo-2',
          questionSourceSlug: 'demo-2',
          parseMemo: new Map(),
          resolveQuestionPool: () => [],
          workerCacheIdentity: null,
          writeQuestionsCache: jest.fn(),
        };

        const fixtureOnly = buildOnePageSessionAggregatorCacheResult({
          ...baseParams,
          cacheScope: '',
          isQuestionCacheReady: false,
          readQuestionsCache,
        });
        expect(Object.keys(fixtureOnly.map)).toHaveLength(40);
        expect(readQuestionsCache).not.toHaveBeenCalled();

        const withLiveResponse = buildOnePageSessionAggregatorCacheResult({
          ...baseParams,
          cacheScope: '84532',
          isQuestionCacheReady: true,
          readQuestionsCache,
        });
        const responderRows = withLiveResponse.map[questionId].filter(
          (row) => row.responder.toLowerCase() === fixtureResponder.toLowerCase(),
        );
        expect(responderRows).toHaveLength(1);
        expect(JSON.parse(responderRows[0].response).answer.value).toBe('Disagree');
        expect(baseParams.writeQuestionsCache).not.toHaveBeenCalled();
      });
    });
  });
});
