import { fixtureRecord, readFixturePath, presentFixture, fixtureString } from './web3.testUtils';
import { partialEthers } from './web3.testUtils';
export {};
const mockFetchLogsSmartWithProvider = jest.fn();
const mockGetReadProviderForChain = jest.fn();
const mockGetReadProviderForGroup = jest.fn();
const mockSessionReadProvider = { name: 'mock-session-provider' };

jest.mock('../logging.js', () => ({
  createLogger: () => ({
    log: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  }),
  shouldLog: jest.fn(() => false),
}));

jest.mock('./rpcSmartLogFetch.js', () => {
  const actual = jest.requireActual<typeof import('./rpcSmartLogFetch.js')>('./rpcSmartLogFetch.js');
  return {
    ...actual,
    createFetchLogsSmartWithProvider: jest.fn(() => mockFetchLogsSmartWithProvider),
  };
});

jest.mock('./rpcProviders.js', () => {
  const actual = jest.requireActual<typeof import('./rpcProviders.js')>('./rpcProviders.js');
  return {
    ...actual,
    getReadProviderForChain: mockGetReadProviderForChain,
    getReadProviderForGroup: mockGetReadProviderForGroup,
  };
});

const { ethers }: typeof import('ethers') = require('ethers');
const contractScriptsBarrel: typeof import('./chainGateway.js') = require('./chainGateway.js');

const contractScripts = contractScriptsBarrel.default;
const { isRetryableSurveyResponseReadError } = contractScriptsBarrel.__test__contractScriptsErrors;

const GROUP_CFG = {
  slug: 'fetch-all-survey-responses-session',
  networkChainId: 84532,
  blockLimits: {
    start: 1,
    end: null,
  },
  contracts: {
    surveys: {
      address: '0x1111111111111111111111111111111111111111',
      chainId: 84532,
    },
  },
};

const SURVEY_ID = ethers.utils.id('fetch-all-survey-responses');
const QUESTION_ID = ethers.utils.id('fetch-all-survey-question');
const RESPONSES_SUBMITTED_IFACE = new ethers.utils.Interface([
  'event ResponsesSubmitted(address indexed responder,bytes32[] questionIds,bytes32 indexed surveyId)',
]);
const SURVEY_ADDED_IFACE = new ethers.utils.Interface(require('../../contractsABI/SURVEYS_ABI.json'));
const makeSurveyAddedLog = (surveyId: string, blockNumber: number) => ({
  ...SURVEY_ADDED_IFACE.encodeEventLog(SURVEY_ADDED_IFACE.getEvent('SurveyAdded'), [
    '0x00000000000000000000000000000000000000aa',
    surveyId,
  ]),
  blockNumber,
});

const makeResponsesSubmittedLog = (responder: string, blockNumber: number, logIndex = 0, transactionIndex = 0) => {
  const encoded = RESPONSES_SUBMITTED_IFACE.encodeEventLog(RESPONSES_SUBMITTED_IFACE.getEvent('ResponsesSubmitted'), [
    responder,
    [QUESTION_ID],
    SURVEY_ID,
  ]);
  return {
    address: GROUP_CFG.contracts.surveys.address,
    blockNumber,
    logIndex,
    transactionIndex,
    topics: encoded.topics,
    data: encoded.data,
  };
};

const makeResponseReadError = (
  message: string,
  extra: Record<string, unknown> & { arweaveFailure?: Record<string, unknown> } = {},
) => {
  const error: Error & { arweaveFailure?: Record<string, unknown> } = new Error(message);
  Object.assign(error, extra);
  if (extra.arweaveFailure && typeof extra.arweaveFailure === 'object') {
    error.arweaveFailure = {
      message,
      ...extra.arweaveFailure,
    };
  }
  return error;
};

describe('isRetryableSurveyResponseReadError', () => {
  it.each([402, 408, 429, 500, 502, 503, 504])('treats status %s as retryable', (status) => {
    expect(isRetryableSurveyResponseReadError(makeResponseReadError(`status ${status}`, { status }))).toBe(true);
  });

  it.each([401, 403])('treats status %s as terminal', (status) => {
    expect(isRetryableSurveyResponseReadError(makeResponseReadError(`status ${status}`, { status }))).toBe(false);
  });

  it.each([402, 'NETWORK_ERROR', 'TIMEOUT', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT'])(
    'treats code %s as retryable',
    (code) => {
      expect(isRetryableSurveyResponseReadError(makeResponseReadError(`code ${code}`, { code }))).toBe(true);
    },
  );

  it('treats nested error.code 503 as retryable', () => {
    expect(
      isRetryableSurveyResponseReadError(
        makeResponseReadError('', {
          error: { code: 503 },
        }),
      ),
    ).toBe(true);
  });

  it('treats nested error.statusCode 429 as retryable', () => {
    expect(
      isRetryableSurveyResponseReadError(
        makeResponseReadError('', {
          error: { statusCode: 429 },
        }),
      ),
    ).toBe(true);
  });

  it.each(['ECONNREFUSED', 'connection refused', 'connection reset', 'socket hang up'])(
    'treats %s messages as retryable',
    (message) => {
      expect(isRetryableSurveyResponseReadError(makeResponseReadError(message))).toBe(true);
    },
  );

  it.each([
    ['reason socket hang up', { reason: 'socket hang up' }, true],
    ['reason connection refused', { reason: 'connection refused' }, true],
    ['nested error.message connection reset', { error: { message: 'connection reset' } }, true],
    ['nested error.message quota exceeded', { error: { message: 'quota exceeded' } }, true],
    ['reason invalid response data', { reason: 'invalid response data' }, false],
  ])('treats %s according to the nested error shape', (_label, extra, expected) => {
    expect(isRetryableSurveyResponseReadError(makeResponseReadError('', extra))).toBe(expected);
  });

  it('treats Arweave cooldown metadata as retryable', () => {
    expect(
      isRetryableSurveyResponseReadError(
        makeResponseReadError('Arweave cooldown active', {
          arweaveFailure: {
            kind: 'cooldown',
          },
        }),
      ),
    ).toBe(true);
  });

  it('treats AbortError as terminal', () => {
    expect(
      isRetryableSurveyResponseReadError(
        makeResponseReadError('request aborted', {
          name: 'AbortError',
        }),
      ),
    ).toBe(false);
  });
});

describe('contractScripts survey event reads', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchLogsSmartWithProvider.mockReset();
    mockGetReadProviderForChain.mockReset();
    mockGetReadProviderForChain.mockReturnValue({ name: 'mock-provider' });
    mockGetReadProviderForGroup.mockReset();
    mockGetReadProviderForGroup.mockReturnValue(mockSessionReadProvider);

    jest.spyOn(partialEthers(ethers), 'Contract').mockImplementation(function MockContract() {
      return {
        address: GROUP_CFG.contracts.surveys.address,
        filters: {
          SurveyAdded: jest.fn(() => ({ address: GROUP_CFG.contracts.surveys.address })),
          ResponsesSubmitted: jest.fn((_responder, _questionIds, surveyId) => ({
            address: GROUP_CFG.contracts.surveys.address,
            topics: ['0xtopic', surveyId],
          })),
        },
      };
    });

    jest.spyOn(contractScripts, 'getRelevantBlockWindowForFilter').mockResolvedValue({
      fromBlock: 1,
      toBlock: 30,
    });
    jest.spyOn(contractScripts, 'getBlockWithCaching').mockResolvedValue({
      timestamp: 1712345678,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('keeps the raw creation block from an ABI-encoded SurveyAdded event', async () => {
    mockFetchLogsSmartWithProvider.mockResolvedValue([makeSurveyAddedLog(SURVEY_ID, 5)]);
    await expect(contractScripts.fetchUserSubmittedSurveyIDs('none', 1, 30, GROUP_CFG)).resolves.toEqual([
      { surveyId: SURVEY_ID, creationBlock: 5 },
    ]);
  });

  it('keeps the earliest creation block when survey logs repeat out of order', async () => {
    mockFetchLogsSmartWithProvider.mockResolvedValue([
      makeSurveyAddedLog(SURVEY_ID, 9),
      makeSurveyAddedLog(SURVEY_ID, 5),
      makeSurveyAddedLog(SURVEY_ID, 7),
    ]);
    await expect(contractScripts.fetchUserSubmittedSurveyIDs('none', 1, 30, GROUP_CFG)).resolves.toEqual([
      { surveyId: SURVEY_ID, creationBlock: 5 },
    ]);
  });

  it.each(['survey', 'question'])(
    'reads later-edited %s answers at the end, unchanged ones at a proven block',
    async (kind) => {
      const edited = '0x00000000000000000000000000000000000000aa';
      const unchanged = '0x00000000000000000000000000000000000000bb';
      const cfg = { ...GROUP_CFG, blockLimits: { start: 1, end: 20 } };
      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 1, toBlock: 20 });
      const head = jest.spyOn(contractScripts, 'getLatestBlockNumber').mockResolvedValue(100);
      mockFetchLogsSmartWithProvider.mockImplementation(async (_provider, _filter, from) =>
        from > 20
          ? [makeResponsesSubmittedLog(edited, 25)]
          : [makeResponsesSubmittedLog(edited, 15), makeResponsesSubmittedLog(unchanged, 16)],
      );
      const read = jest
        .spyOn(contractScripts, kind === 'survey' ? 'getSurveyResponse' : 'getResponse')
        .mockImplementation(async (_p, responder, _id, _cfg, options) => ({
          answer: responder === edited && fixtureRecord(options).blockTag !== 20 ? 'Disagree' : 'Agree',
        }));
      const scan = async (config: Record<string, unknown>) => {
        if (kind === 'survey')
          return (await contractScripts.fetchAllSurveyResponses('none', SURVEY_ID, 1, 'latest', config)).responses;
        const partial = jest.fn();
        await contractScripts.getQuestionResponsesChunkedWithCallback('none', 1, 'latest', null, partial, config);
        return partial.mock.calls[0][0][QUESTION_ID];
      };
      const rows = await scan(cfg);
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ responder: edited, blockNumber: 15, response: { answer: 'Agree' } }),
          expect.objectContaining({ responder: unchanged, response: { answer: 'Agree' } }),
        ]),
      );
      expect(readFixturePath(presentFixture(read.mock.calls.find((call) => call[1] === edited)), [4, 'blockTag'])).toBe(
        20,
      );
      // Never latest, which could return an edit made after the scan: a few blocks below the scanned head.
      expect(
        readFixturePath(presentFixture(read.mock.calls.find((call) => call[1] === unchanged)), [4, 'blockTag']),
      ).toBe(84);
      expect(mockFetchLogsSmartWithProvider).toHaveBeenCalledTimes(2);
      read.mockClear();
      mockFetchLogsSmartWithProvider.mockClear();
      head.mockClear();
      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 1, toBlock: 30 });
      mockFetchLogsSmartWithProvider.mockResolvedValue([makeResponsesSubmittedLog(edited, 25)]);
      expect((await scan(GROUP_CFG))[0]).toMatchObject({ blockNumber: 25, response: { answer: 'Disagree' } });
      expect(mockFetchLogsSmartWithProvider).toHaveBeenCalledTimes(1);
      expect(head).not.toHaveBeenCalled();
    },
  );

  it('bounds reads when the chain has just reached the end block, and stays open before it', async () => {
    const cfg = { ...GROUP_CFG, blockLimits: { start: 1, end: 20 } };
    const head = jest.spyOn(contractScripts, 'getLatestBlockNumber').mockResolvedValue(20);
    mockFetchLogsSmartWithProvider.mockClear();
    await expect(contractScripts.getBoundedResponseReadWindow(cfg, { _resolvedCfg: cfg })).resolves.toEqual({
      blockTag: 20,
      laterPairs: new Set(),
      unchangedBlockTag: 20,
    });
    expect(mockFetchLogsSmartWithProvider).not.toHaveBeenCalled();
    head.mockResolvedValue(19);
    await expect(contractScripts.getBoundedResponseReadWindow(cfg, { _resolvedCfg: cfg })).resolves.toBeNull();
    // Close to the end the proven block never falls below it.
    head.mockResolvedValue(25);
    mockFetchLogsSmartWithProvider.mockResolvedValue([]);
    await expect(contractScripts.getBoundedResponseReadWindow(cfg, { _resolvedCfg: cfg })).resolves.toMatchObject({
      unchangedBlockTag: 20,
    });
  });

  it.each(['survey', 'question'])(
    'reports an unavailable historical %s answer without a later payload',
    async (kind) => {
      const responder = '0x00000000000000000000000000000000000000aa';
      const cfg = { ...GROUP_CFG, blockLimits: { start: 1, end: 20 } };
      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 1, toBlock: 20 });
      jest.spyOn(contractScripts, 'getLatestBlockNumber').mockResolvedValue(30);
      mockFetchLogsSmartWithProvider.mockImplementation(async (_p, _f, from) => [
        makeResponsesSubmittedLog(responder, from > 20 ? 25 : 15),
      ]);
      jest
        .spyOn(contractScripts, kind === 'survey' ? 'getSurveyResponse' : 'getResponse')
        .mockImplementation(async (_p, _r, _id, _cfg, options) => {
          if (fixtureRecord(options).blockTag === 20) {
            throw makeResponseReadError('missing trie node', { code: 'RESPONSE_HISTORY_UNAVAILABLE' });
          }
          return { answer: 'Disagree' };
        });
      const partial = jest.fn();
      const result =
        kind === 'survey'
          ? await contractScripts.fetchAllSurveyResponses('none', SURVEY_ID, 1, 'latest', cfg)
          : await contractScripts.getQuestionResponsesChunkedWithCallback('none', 1, 'latest', null, partial, cfg);
      expect(result).toMatchObject({
        hadPartialFailure: true,
        lowestFailedBlock: 15,
        failedResponses: [
          expect.objectContaining({ responder, blockTag: 20, reason: expect.stringContaining('missing trie node') }),
        ],
      });
      if (kind === 'survey') expect(result.responses).toEqual([]);
      else expect(partial).toHaveBeenCalledWith({}, 14);
    },
  );

  it.each(['survey', 'question'])(
    'lets a bad %s payload in an ended session go instead of rescanning for it on every load',
    async (kind) => {
      const responder = '0x00000000000000000000000000000000000000aa';
      const cfg = { ...GROUP_CFG, blockLimits: { start: 1, end: 20 } };
      contractScripts.getRelevantBlockWindowForFilter.mockResolvedValue({ fromBlock: 1, toBlock: 20 });
      jest.spyOn(contractScripts, 'getLatestBlockNumber').mockResolvedValue(100);
      mockFetchLogsSmartWithProvider.mockImplementation(async (_p, _f, from) =>
        from > 20 ? [] : [makeResponsesSubmittedLog(responder, 15)],
      );
      jest
        .spyOn(contractScripts, kind === 'survey' ? 'getSurveyResponse' : 'getResponse')
        .mockImplementation(async () => {
          throw makeResponseReadError('Invalid response JSON for tx bad-payload', {
            arweaveFailure: { retryable: false, state: 'terminal_invalid', kind: 'invalid' },
          });
        });
      const partial = jest.fn();
      const result =
        kind === 'survey'
          ? await contractScripts.fetchAllSurveyResponses('none', SURVEY_ID, 1, 'latest', cfg)
          : await contractScripts.getQuestionResponsesChunkedWithCallback('none', 1, 'latest', null, partial, cfg);
      expect(result).toMatchObject({ hadPartialFailure: false, lowestFailedBlock: null });
      if (kind === 'question') expect(partial).toHaveBeenCalledWith({}, 20);
    },
  );

  it('returns successful responses without a partial-failure signal when all reads succeed', async () => {
    const responderA = '0x00000000000000000000000000000000000000aa';
    const responderB = '0x00000000000000000000000000000000000000bb';
    mockFetchLogsSmartWithProvider.mockResolvedValue([
      makeResponsesSubmittedLog(responderA, 7, 0),
      makeResponsesSubmittedLog(responderB, 9, 1),
    ]);

    jest.spyOn(contractScripts, 'getSurveyResponse').mockImplementation(async (_providerName, responder) => ({
      answer: fixtureString(responder).slice(-4),
    }));

    const result = await contractScripts.fetchAllSurveyResponses('none', SURVEY_ID, 1, 30, GROUP_CFG);

    expect(mockGetReadProviderForGroup).toHaveBeenCalledWith(
      expect.objectContaining({ slug: GROUP_CFG.slug }),
      expect.objectContaining({ contractKey: 'surveys' }),
    );
    expect(mockGetReadProviderForChain).not.toHaveBeenCalled();
    expect(mockFetchLogsSmartWithProvider).toHaveBeenCalledWith(
      mockSessionReadProvider,
      expect.objectContaining({
        address: GROUP_CFG.contracts.surveys.address,
      }),
      1,
      30,
    );
    expect(result.hadPartialFailure).toBe(false);
    expect(result.lowestFailedBlock).toBeNull();
    expect(result.responses).toHaveLength(2);
    expect(result.responses).toEqual([
      expect.objectContaining({
        responder: responderA,
        surveyId: SURVEY_ID,
        response: { answer: '00aa' },
        blockNumber: 7,
        logIndex: 0,
        timestamp: 1712345678,
      }),
      expect.objectContaining({
        responder: responderB,
        surveyId: SURVEY_ID,
        response: { answer: '00bb' },
        blockNumber: 9,
        logIndex: 1,
        timestamp: 1712345678,
      }),
    ]);
  });

  it('preserves transaction ordering metadata for the latest same-block responder event', async () => {
    const responder = '0x00000000000000000000000000000000000000aa';
    mockFetchLogsSmartWithProvider.mockResolvedValue([
      makeResponsesSubmittedLog(responder, 7, 1, 1),
      makeResponsesSubmittedLog(responder, 7, 3, 2),
    ]);
    jest.spyOn(contractScripts, 'getSurveyResponse').mockResolvedValue({ answer: 'latest' });

    const result = await contractScripts.fetchAllSurveyResponses('none', SURVEY_ID, 1, 30, GROUP_CFG);

    expect(result.responses).toEqual([
      expect.objectContaining({
        responder,
        response: { answer: 'latest' },
        blockNumber: 7,
        transactionIndex: 2,
        logIndex: 3,
      }),
    ]);
  });

  it('holds the question-response watermark before the earliest retryable payload failure', async () => {
    const responderA = '0x00000000000000000000000000000000000000aa';
    const responderB = '0x00000000000000000000000000000000000000bb';
    mockFetchLogsSmartWithProvider.mockResolvedValue([
      makeResponsesSubmittedLog(responderA, 9),
      makeResponsesSubmittedLog(responderB, 7),
    ]);
    let available = false;
    const getResponseSpy = jest
      .spyOn(contractScripts, 'getResponse')
      .mockImplementation(async (_provider, _responder, _question, _session, options) => {
        if (available) return { answer: 'recovered' };
        if (fixtureRecord(options).throwOnError) throw makeResponseReadError('Service unavailable', { status: 503 });
        return null;
      });
    const onPartialData = jest.fn();
    await contractScripts.getQuestionResponsesChunkedWithCallback('none', 1, 30, null, onPartialData, GROUP_CFG);
    expect(onPartialData).toHaveBeenLastCalledWith({}, 6);
    expect(getResponseSpy.mock.calls.every((call) => readFixturePath(call, [4, 'throwOnError']) === true)).toBe(true);

    available = true;
    await contractScripts.getQuestionResponsesChunkedWithCallback('none', 7, 30, null, onPartialData, GROUP_CFG);
    expect(onPartialData).toHaveBeenLastCalledWith(
      {
        [QUESTION_ID.toLowerCase()]: expect.arrayContaining([
          expect.objectContaining({ responder: responderB, response: { answer: 'recovered' } }),
        ]),
      },
      30,
    );
  });

  it('does not hold the question-response watermark for an invalid payload', async () => {
    const responder = '0x00000000000000000000000000000000000000aa';
    mockFetchLogsSmartWithProvider.mockResolvedValue([makeResponsesSubmittedLog(responder, 7)]);
    jest.spyOn(contractScripts, 'getResponse').mockRejectedValue(
      makeResponseReadError('Invalid response JSON', {
        retryable: false,
        state: 'terminal_invalid',
        kind: 'invalid',
      }),
    );
    const onPartialData = jest.fn();
    await contractScripts.getQuestionResponsesChunkedWithCallback('none', 1, 30, null, onPartialData, GROUP_CFG);
    expect(onPartialData).toHaveBeenLastCalledWith({}, 30);
  });

  it('threads forced Arweave recovery into chunked question response reads', async () => {
    const responder = '0x00000000000000000000000000000000000000aa';
    mockFetchLogsSmartWithProvider.mockResolvedValue([makeResponsesSubmittedLog(responder, 7, 0)]);

    const getResponseSpy = jest.spyOn(contractScripts, 'getResponse').mockResolvedValue({
      answer: 'recovered',
    });
    const onPartialData = jest.fn();

    await contractScripts.getQuestionResponsesChunkedWithCallback('none', 1, 30, null, onPartialData, GROUP_CFG, {
      forceArweaveFetch: true,
    });

    expect(getResponseSpy).toHaveBeenCalledWith(
      'none',
      responder,
      QUESTION_ID.toLowerCase(),
      GROUP_CFG,
      expect.objectContaining({
        _resolvedCfg: expect.objectContaining({ slug: GROUP_CFG.slug }),
        forceArweaveFetch: true,
      }),
    );
    expect(onPartialData).toHaveBeenCalledWith(
      expect.objectContaining({
        [QUESTION_ID.toLowerCase()]: [
          expect.objectContaining({
            responder,
            response: { answer: 'recovered' },
            blockNumber: 7,
          }),
        ],
      }),
      30,
    );
  });

  it('drops terminal read failures without setting a partial-failure signal', async () => {
    const responderA = '0x00000000000000000000000000000000000000aa';
    const responderB = '0x00000000000000000000000000000000000000bb';
    mockFetchLogsSmartWithProvider.mockResolvedValue([
      makeResponsesSubmittedLog(responderA, 7, 0),
      makeResponsesSubmittedLog(responderB, 9, 1),
    ]);

    const getSurveyResponseSpy = jest
      .spyOn(contractScripts, 'getSurveyResponse')
      .mockImplementation(async (_providerName, responder) => {
        if (responder === responderB) {
          throw makeResponseReadError('Invalid response JSON for tx bad-payload', {
            retryable: false,
            state: 'terminal_invalid',
            kind: 'invalid',
            arweaveFailure: {
              retryable: false,
              state: 'terminal_invalid',
              kind: 'invalid',
            },
          });
        }
        return { answer: 'kept' };
      });

    const result = await contractScripts.fetchAllSurveyResponses('none', SURVEY_ID, 1, 30, GROUP_CFG);

    expect(getSurveyResponseSpy).toHaveBeenCalledWith('none', responderB, SURVEY_ID, GROUP_CFG, { throwOnError: true });
    expect(result.responses).toEqual([
      expect.objectContaining({
        responder: responderA,
        response: { answer: 'kept' },
        blockNumber: 7,
      }),
    ]);
    expect(result.hadPartialFailure).toBe(false);
    expect(result.lowestFailedBlock).toBeNull();
  });

  it('drops AbortError response reads without setting a partial-failure signal', async () => {
    const responderA = '0x00000000000000000000000000000000000000aa';
    const responderB = '0x00000000000000000000000000000000000000bb';
    mockFetchLogsSmartWithProvider.mockResolvedValue([
      makeResponsesSubmittedLog(responderA, 7, 0),
      makeResponsesSubmittedLog(responderB, 9, 1),
    ]);

    const getSurveyResponseSpy = jest
      .spyOn(contractScripts, 'getSurveyResponse')
      .mockImplementation(async (_providerName, responder) => {
        if (responder === responderB) {
          throw makeResponseReadError('request aborted', {
            name: 'AbortError',
          });
        }
        return { answer: 'kept' };
      });

    const result = await contractScripts.fetchAllSurveyResponses('none', SURVEY_ID, 1, 30, GROUP_CFG);

    expect(getSurveyResponseSpy).toHaveBeenCalledWith('none', responderB, SURVEY_ID, GROUP_CFG, { throwOnError: true });
    expect(result.responses).toEqual([
      expect.objectContaining({
        responder: responderA,
        response: { answer: 'kept' },
        blockNumber: 7,
      }),
    ]);
    expect(result.hadPartialFailure).toBe(false);
    expect(result.lowestFailedBlock).toBeNull();
  });

  it('tracks the earliest retryable failed response block while keeping successful responses', async () => {
    const responderA = '0x00000000000000000000000000000000000000aa';
    const responderB = '0x00000000000000000000000000000000000000bb';
    const responderC = '0x00000000000000000000000000000000000000cc';
    mockFetchLogsSmartWithProvider.mockResolvedValue([
      makeResponsesSubmittedLog(responderA, 11, 0),
      makeResponsesSubmittedLog(responderB, 14, 1),
      makeResponsesSubmittedLog(responderC, 12, 2),
    ]);

    jest.spyOn(contractScripts, 'getSurveyResponse').mockImplementation(async (_providerName, responder) => {
      if (responder === responderB || responder === responderC) {
        throw new Error('network timeout while fetching survey response');
      }
      return { answer: 'kept' };
    });

    const result = await contractScripts.fetchAllSurveyResponses('none', SURVEY_ID, 1, 30, GROUP_CFG);

    expect(result.responses).toEqual([
      expect.objectContaining({
        responder: responderA,
        response: { answer: 'kept' },
        blockNumber: 11,
      }),
    ]);
    expect(result.hadPartialFailure).toBe(true);
    expect(result.lowestFailedBlock).toBe(12);
  });

  it('only lets retryable failures clamp the watermark when terminal and retryable reads are mixed', async () => {
    const responderA = '0x00000000000000000000000000000000000000aa';
    const responderB = '0x00000000000000000000000000000000000000bb';
    const responderC = '0x00000000000000000000000000000000000000cc';
    mockFetchLogsSmartWithProvider.mockResolvedValue([
      makeResponsesSubmittedLog(responderA, 10, 0),
      makeResponsesSubmittedLog(responderB, 8, 1),
      makeResponsesSubmittedLog(responderC, 12, 2),
    ]);

    jest.spyOn(contractScripts, 'getSurveyResponse').mockImplementation(async (_providerName, responder) => {
      if (responder === responderB) {
        throw makeResponseReadError('Invalid response JSON for tx terminal', {
          retryable: false,
          state: 'terminal_invalid',
          kind: 'invalid',
          arweaveFailure: {
            retryable: false,
            state: 'terminal_invalid',
            kind: 'invalid',
          },
        });
      }
      if (responder === responderC) {
        throw new Error('network timeout while fetching survey response');
      }
      return { answer: 'kept' };
    });

    const result = await contractScripts.fetchAllSurveyResponses('none', SURVEY_ID, 1, 30, GROUP_CFG);

    expect(result.responses).toEqual([
      expect.objectContaining({
        responder: responderA,
        response: { answer: 'kept' },
        blockNumber: 10,
      }),
    ]);
    expect(result.hadPartialFailure).toBe(true);
    expect(result.lowestFailedBlock).toBe(12);
  });

  it('treats 402 quota-exhausted response reads as retryable so the watermark clamps', async () => {
    const responderA = '0x00000000000000000000000000000000000000aa';
    const responderB = '0x00000000000000000000000000000000000000bb';
    mockFetchLogsSmartWithProvider.mockResolvedValue([
      makeResponsesSubmittedLog(responderA, 10, 0),
      makeResponsesSubmittedLog(responderB, 12, 1),
    ]);

    jest.spyOn(contractScripts, 'getSurveyResponse').mockImplementation(async (_providerName, responder) => {
      if (responder === responderB) {
        throw makeResponseReadError('payment required: quota exhausted for survey response read', {
          status: 402,
        });
      }
      return { answer: 'kept' };
    });

    const result = await contractScripts.fetchAllSurveyResponses('none', SURVEY_ID, 1, 30, GROUP_CFG);

    expect(result.responses).toEqual([
      expect.objectContaining({
        responder: responderA,
        response: { answer: 'kept' },
        blockNumber: 10,
      }),
    ]);
    expect(result.hadPartialFailure).toBe(true);
    expect(result.lowestFailedBlock).toBe(12);
  });
});
