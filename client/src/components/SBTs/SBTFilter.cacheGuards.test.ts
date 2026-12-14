import { cachePeekFixture, type CachePeek as MockCachePeek } from './filterFixtures.testUtils';
import { filterFixture } from './filterFixtures.testUtils';
import { createElement, type ComponentProps } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import SBTFilter from './SBTFilter';
import contractScripts, { getSessionChainId, getSessionSlugByName } from '../../utilities/web3/chainGateway.js';
import { normalizeSessionSlug } from '../../utilities/session/sessionNaming.js';
import * as cacheScripts from '../../utilities/cache/cacheScripts.js';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import {
  resolveWorkerCanonicalCacheIdentity,
  WORKER_CANONICAL_CACHE_IDENTITY_FIELD,
} from '../../utilities/survey/workerCanonicalCacheIdentity';

jest.mock('./SBTSelector', () => () => null);

jest.mock('../../utilities/web3/chainGateway.js', () => ({
  __esModule: true,
  default: {
    getSbtMintBurnCountsByAddress: jest.fn(),
  },
  getSessionChainId: jest.fn(() => null),
  getSessionSlugByName: jest.fn(() => ''),
}));

jest.mock('../../utilities/session/sessionNaming.js', () => ({
  __esModule: true,
  normalizeSessionSlug: jest.fn((value: unknown) =>
    String(value || '')
      .trim()
      .toLowerCase(),
  ),
}));

jest.mock('../../utilities/cache/cacheScripts.js', () => {
  type MockCacheApi = typeof import('../../utilities/cache/cacheScripts');
  const peekCacheSync: jest.MockedFunction<MockCachePeek> = jest.fn();
  const writeCache: jest.MockedFunction<MockCacheApi['writeCache']> = jest.fn(() => Promise.resolve(true));
  return {
    peekCacheSync,
    writeCache,
    updateCacheAtomic: jest.fn(
      async (
        namespace: Parameters<MockCacheApi['updateCacheAtomic']>[0],
        slug: Parameters<MockCacheApi['updateCacheAtomic']>[1],
        updater: Parameters<MockCacheApi['updateCacheAtomic']>[2],
      ) => {
        if (!updater) throw new Error('Expected a cache updater');
        const next = await updater(peekCacheSync(namespace, slug));
        await writeCache(namespace, slug, next);
        return next;
      },
    ),
  };
});

const createSubject = (
  props: Partial<ComponentProps<typeof SBTFilter>> = {},
  stateOverrides: Partial<SBTFilter['state']> = {},
) => {
  const mergedProps: ComponentProps<typeof SBTFilter> = {
    items: [],
    mode: 'addresses',
    provider: 'mock',
    network: { id: 84532 },
    sessionSlug: 'edge',
    isQuestionCacheReady: true,
    isSBTCacheReady: true,
    onFilter: jest.fn(),
    setFilterLoading: jest.fn(),
    ...props,
  };
  const subject = new SBTFilter(mergedProps);
  subject._isMounted = true;
  subject.setState = jest.fn((next, cb) => {
    const patch = typeof next === 'function' ? next(subject.state, subject.props) : next;
    subject.state = { ...subject.state, ...(patch || {}) };
    if (typeof cb === 'function') cb();
    return patch;
  });
  subject.state = {
    ...subject.state,
    ...stateOverrides,
  };
  return filterFixture(subject);
};

describe('SBTFilter holder cache guards', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('bounds holder memo growth and evicts oldest entries', () => {
    const subject = createSubject();

    for (let i = 0; i < 520; i += 1) {
      subject.setHolderSetMemo(`rev-${i}`, new Set([`0x${i.toString(16)}`]));
    }

    expect(subject._holderSetMemo.size).toBeLessThanOrEqual(500);
    expect(subject._holderSetMemo.has('rev-0')).toBe(false);
    expect(subject._holderSetMemo.has('rev-519')).toBe(true);
  });

  it('invalidates holder memo when sbtCacheRevision changes', async () => {
    const sbtCache = {
      84532: {
        sbtList: {
          '0xsbt': {
            mintedAddresses: ['0xAA'],
            burnedAddresses: [],
            countsLoaded: true,
            creationBlock: 1,
          },
        },
      },
    };
    jest.mocked(cachePeekFixture(cacheScripts).peekCacheSync).mockImplementation((namespace) => {
      if (namespace !== 'sbtCache') return {};
      return sbtCache;
    });

    const onFilter = jest.fn();
    const subject = createSubject(
      {
        items: ['0xaa', '0xbb'],
        onFilter,
        sbtCacheRevision: 1,
      },
      {
        selectedSBTGroups: [{ address: '0xSBT', sessionSlug: 'edge', chainId: 84532 }],
      },
    );

    await subject.runApplyFilter('rev1');
    expect(onFilter).toHaveBeenLastCalledWith(['0xaa'], expect.any(Object));

    sbtCache['84532'].sbtList['0xsbt'].mintedAddresses = ['0xBB'];
    subject.props = {
      ...subject.props,
      sbtCacheRevision: 2,
    };

    await subject.runApplyFilter('rev2');
    expect(onFilter).toHaveBeenLastCalledWith(['0xbb'], expect.any(Object));
  });

  it('ignores legacy-keyed caches without mutating them', async () => {
    const sbtCache = {
      '084532': {
        sbtList: {
          '0xsbt': {
            mintedAddresses: ['0xcreator'],
            burnedAddresses: [],
            countsLoaded: true,
            creationBlock: 1,
          },
        },
      },
    };
    const questionsCache = {
      '084532': {
        questions: {
          q1: {
            id: 'q1',
            creator: '0xcreator',
            prompt: 'Question 1',
            type: 'freeform',
          },
        },
        questionResponses: {
          q1: {
            '0xresponder': '{"answer":{"value":"yes"}}',
          },
        },
      },
    };
    jest.mocked(cachePeekFixture(cacheScripts).peekCacheSync).mockImplementation((namespace) => {
      if (namespace === 'sbtCache') return sbtCache;
      if (namespace === 'questionsCache') return questionsCache;
      return {};
    });
    jest.mocked(contractScripts.getSbtMintBurnCountsByAddress).mockResolvedValue({
      mintedCountByAddress: {},
      burnedCountByAddress: {},
    });

    const onFilter = jest.fn();
    const subject = createSubject(
      {
        mode: 'creatorAndResponder',
        items: [{ id: 'q1', creator: '0xcreator' }],
        onFilter,
      },
      {
        selectedSBTGroupsCreator: [{ address: '0xSBT', sessionSlug: 'edge', chainId: 84532 }],
      },
    );

    await subject.runApplyFilter('legacy-cache');

    expect(Object.prototype.hasOwnProperty.call(sbtCache, '84532')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(questionsCache, '84532')).toBe(false);
    expect(Object.keys(sbtCache)).toEqual(['084532']);
    expect(Object.keys(questionsCache)).toEqual(['084532']);
    expect(contractScripts.getSbtMintBurnCountsByAddress).toHaveBeenCalledTimes(1);
    expect(onFilter).toHaveBeenCalledWith(
      { filteredQuestions: [], filteredResponsesByQuestion: {} },
      expect.any(Object),
    );
  });

  it('keeps unresolved non-general selected SBT slugs scoped to their explicit cache bucket and fetch slug', async () => {
    jest.mocked(getSessionChainId).mockImplementation((slug) => (slug === '' ? 84532 : null));
    jest.mocked(getSessionSlugByName).mockReturnValue('');
    jest.mocked(normalizeSessionSlug).mockImplementation((value) =>
      String(value || '')
        .trim()
        .toLowerCase(),
    );
    jest.mocked(cachePeekFixture(cacheScripts).peekCacheSync).mockImplementation((namespace) => {
      if (namespace !== 'sbtCache') return {};
      return {};
    });
    jest.mocked(contractScripts.getSbtMintBurnCountsByAddress).mockResolvedValue({
      mintedCountByAddress: { '0xa': 1 },
      burnedCountByAddress: {},
      scannedToBlock: 99,
    });

    const onFilter = jest.fn();
    const subject = createSubject(
      {
        sessionSlug: '',
        mode: 'addresses',
        items: ['0xa', '0xb'],
        network: { id: 84532 },
        onFilter,
      },
      {
        selectedSBTGroups: [
          {
            address: '0xSBT',
            sessionSlug: 'edge',
            sessionName: 'Context Engine',
          },
        ],
      },
    );

    await subject.runApplyFilter('strict-unresolved-sbt-slug');

    expect(getSessionSlugByName).not.toHaveBeenCalled();
    expect(contractScripts.getSbtMintBurnCountsByAddress).toHaveBeenCalledWith('none', '0xsbt', 0, 'latest', 'edge');
    expect(cacheScripts.peekCacheSync).toHaveBeenCalledWith('sbtCache', 'edge', { clone: false });
    expect(
      jest
        .mocked(cachePeekFixture(cacheScripts).peekCacheSync)
        .mock.calls.some(([namespace, slug]) => namespace === 'sbtCache' && slug === ''),
    ).toBe(false);
    expect(cacheScripts.writeCache).toHaveBeenCalledWith(
      'sbtCache',
      'edge',
      expect.objectContaining({
        84532: expect.objectContaining({
          sbtList: expect.objectContaining({
            '0xsbt': expect.objectContaining({
              mintedAddresses: ['0xa'],
              burnedAddresses: [],
              mintedCountByAddress: { '0xa': 1 },
              burnedCountByAddress: {},
              mintedEventCount: 1,
              burnedEventCount: 0,
              blockNumber: 99,
              countsLoaded: true,
              historySummary: expect.objectContaining({
                totalMinted: '1',
                totalBurned: '0',
                activeSupply: '1',
                currentHolderCount: '1',
                historicalHolderCount: '1',
              }),
            }),
          }),
        }),
      }),
    );
    expect(onFilter).toHaveBeenCalledWith(['0xa'], expect.any(Object));
  });

  it('withholds an unresolved exclusion and retries the same selection before updating results', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const scan = jest.mocked(contractScripts.getSbtMintBurnCountsByAddress);
    jest.mocked(cachePeekFixture(cacheScripts).peekCacheSync).mockReturnValue({});
    scan
      .mockResolvedValueOnce({ ok: false, mintedCountByAddress: {}, burnedCountByAddress: {} })
      .mockResolvedValueOnce({ ok: true, mintedCountByAddress: { '0xholder': 1 }, burnedCountByAddress: {} });
    const items = [{ responder: '0xholder' }, { responder: '0xother' }];
    const onFilter = jest.fn();
    const setFilterLoading = jest.fn();
    const setHolderLookupPending = jest.fn();
    const selection = { excludedSBTGroupsResponder: [{ address: '0xsbt', sessionSlug: 'edge', chainId: 84532 }] };
    try {
      render(
        createElement(SBTFilter, {
          mode: 'responder',
          items,
          onFilter,
          network: { id: 84532 },
          sessionSlug: 'edge',
          setFilterLoading,
          setHolderLookupPending,
          externalSBTFilterState: selection,
          isSBTCacheReady: true,
        }),
      );
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not check badge holders. The filter was not applied.',
      );
      expect(onFilter).not.toHaveBeenCalled();
      expect(setFilterLoading).toHaveBeenLastCalledWith(false);
      expect(cacheScripts.writeCache).not.toHaveBeenCalled();
      expect(setHolderLookupPending).toHaveBeenLastCalledWith(true);
      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(onFilter).toHaveBeenCalledTimes(1));
      expect(scan).toHaveBeenCalledTimes(2);
      expect(onFilter).toHaveBeenLastCalledWith([items[1]], expect.objectContaining(selection));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(setHolderLookupPending).toHaveBeenLastCalledWith(false);
      expect(setFilterLoading).toHaveBeenLastCalledWith(false);
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('does not mark holder counts loaded when the count scan fails', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.mocked(cachePeekFixture(cacheScripts).peekCacheSync).mockImplementation((namespace) => {
      if (namespace !== 'sbtCache') return {};
      return {
        84532: {
          sbtList: {
            '0xsbt': {
              creationBlock: 1,
            },
          },
        },
      };
    });
    jest.mocked(contractScripts.getSbtMintBurnCountsByAddress).mockResolvedValue({
      mintedCountByAddress: {},
      burnedCountByAddress: {},
      ok: false,
    });

    const onFilter = jest.fn();
    const subject = createSubject(
      {
        items: ['0xa'],
        onFilter,
      },
      {
        selectedSBTGroups: [{ address: '0xSBT', sessionSlug: 'edge', chainId: 84532 }],
      },
    );

    try {
      await subject.runApplyFilter('failed-holder-scan');

      expect(cacheScripts.writeCache).not.toHaveBeenCalled();
      expect(onFilter).not.toHaveBeenCalled();
      expect(subject.state.lastAppliedFilterSnapshot).toBeNull();
      subject.state = { ...subject.state, selectedSBTGroups: [] };
      await subject.runApplyFilter('clear');
      expect(subject.state.failedHolderSnapshot).toBeNull();
      expect(onFilter).toHaveBeenCalledWith(['0xa'], expect.objectContaining({ selectedSBTGroups: [] }));
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        '[sbt]',
        'Error fetching SBT holders:',
        expect.objectContaining({
          message: 'SBT holder count scan failed',
        }),
      );
    } finally {
      consoleErrorSpy.mockRestore();
    }
  });

  it('reads answers from the worker cache bucket on Worker-canonical sessions with on-chain SBT groups', async () => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    profile.evm.registryChainId = 84532;
    profile.encryption.accessConditions = {
      match: 'any',
      conditions: [
        {
          kind: 'sbt_onchain',
          chainId: 84532,
          contract: '0x1111111111111111111111111111111111111111',
          anyOrAll: 'any',
        },
      ],
    };
    const sessionConfig = {
      slug: 'edge',
      corsWorkerUrl: 'https://worker.example.test',
      sessionId: '0x' + 'ab'.repeat(16),
      networkChainId: 84532,
      sessionModeProfile: profile,
    };
    const identity = resolveWorkerCanonicalCacheIdentity({ sessionConfig, sessionSlug: 'edge' });
    const sbtCache = {
      84532: {
        sbtList: {
          '0xsbt': {
            mintedAddresses: ['0xholder'],
            burnedAddresses: [],
            countsLoaded: true,
            creationBlock: 1,
          },
        },
      },
    };
    const questionsCache = {
      worker: {
        [WORKER_CANONICAL_CACHE_IDENTITY_FIELD]: identity,
        questions: {
          q1: { id: 'q1', creator: '0xcreator', prompt: 'Worker question', type: 'binary' },
        },
        questionResponses: {
          q1: {
            '0xholder': { answer: { value: 'Agree' } },
            '0xoutsider': { answer: { value: 'Disagree' } },
          },
        },
      },
    };
    jest.mocked(cachePeekFixture(cacheScripts).peekCacheSync).mockImplementation((namespace) => {
      if (namespace === 'sbtCache') return sbtCache;
      if (namespace === 'questionsCache') return questionsCache;
      return {};
    });

    const onFilter = jest.fn();
    const subject = createSubject(
      {
        mode: 'creatorAndResponder',
        items: [{ id: 'q1', creator: '0xcreator' }],
        sessionConfig,
        onFilter,
      },
      {
        selectedSBTGroupsResponder: [{ address: '0xSBT', sessionSlug: 'edge', chainId: 84532 }],
      },
    );

    await subject.runApplyFilter('worker-canonical-sbt');

    expect(onFilter).toHaveBeenCalledWith(
      {
        filteredQuestions: [{ id: 'q1', creator: '0xcreator' }],
        filteredResponsesByQuestion: {
          q1: [
            {
              responder: '0xholder',
              questionId: 'q1',
              response: { answer: { value: 'Agree' } },
            },
          ],
        },
      },
      expect.any(Object),
    );
  });

  it('clears holderLookupPending and filterLoading if SBTFilter unmounts mid-lookup', async () => {
    let resolveScan = (_value: {
      ok: boolean;
      mintedCountByAddress: Record<string, number>;
      burnedCountByAddress: Record<string, number>;
    }): void => {};
    jest.mocked(cachePeekFixture(cacheScripts).peekCacheSync).mockReturnValue({});
    jest.mocked(contractScripts.getSbtMintBurnCountsByAddress).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveScan = resolve;
        }),
    );
    const setFilterLoading = jest.fn();
    const setHolderLookupPending = jest.fn();
    const view = render(
      createElement(SBTFilter, {
        mode: 'responder',
        items: [{ responder: '0xholder' }],
        onFilter: jest.fn(),
        network: { id: 84532 },
        sessionSlug: 'edge',
        setFilterLoading,
        setHolderLookupPending,
        externalSBTFilterState: {
          selectedSBTGroupsResponder: [{ address: '0xsbt', sessionSlug: 'edge', chainId: 84532 }],
        },
        isSBTCacheReady: true,
      }),
    );

    await waitFor(() => expect(setHolderLookupPending).toHaveBeenLastCalledWith(true));
    view.unmount();

    expect(setHolderLookupPending).toHaveBeenLastCalledWith(false);
    expect(setFilterLoading).toHaveBeenLastCalledWith(false);
    resolveScan({ ok: true, mintedCountByAddress: {}, burnedCountByAddress: {} });
  });
});
