import {
  readOnePageSessionOpenLink,
  readOnePageSessionReportIntent,
  resolveOnePageSessionAggregatorCacheScope,
  resolveOnePageSessionRouteUiState,
  removeOnePageSessionInterviewIntent,
} from './onePageSessionRouteRuntime';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';

const buildWorkerHybridProfile = (kind: 'sbt' | 'lit') => {
  const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
  profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
  profile.evm.registryChainId = 11155420;
  if (kind === 'sbt') {
    profile.encryption.accessConditions = {
      match: 'any',
      conditions: [
        {
          kind: 'sbt_onchain',
          chainId: 11155420,
          contract: '0x1111111111111111111111111111111111111111',
          anyOrAll: 'any',
        },
      ],
    };
  } else {
    profile.encryption = { mode: 'lit' };
    profile.storage.payloadAccessControl!.encryption = 'lit';
  }
  return profile;
};

describe('onePageSessionRouteRuntime', () => {
  it('matches only the owning session and exact Report hash under the public base path', () => {
    const priorBase = process.env.PUBLIC_URL;
    process.env.PUBLIC_URL = '/ce/';
    try {
      expect(
        readOnePageSessionReportIntent(
          { slug: 'Edge Session' },
          { pathname: '/ce/session/edge%20session', hash: '#report' },
        ),
      ).toBe('/ce/session/edge%20session#report');
      expect(readOnePageSessionReportIntent({ slug: '' }, { pathname: '/ce/session', hash: '#report' })).toBe(
        '/ce/session#report',
      );
      expect(
        readOnePageSessionReportIntent({ slug: 'edge' }, { pathname: '/ce/session/second', hash: '#report' }),
      ).toBe('');
      expect(
        readOnePageSessionReportIntent({ slug: 'edge' }, { pathname: '/ce/session/edge', hash: '#questions' }),
      ).toBe('');
      expect(
        readOnePageSessionReportIntent(
          { slug: 'edge' },
          { pathname: '/ce/session/edge/questions/results', hash: '#report' },
        ),
      ).toBe('');
    } finally {
      if (priorBase === undefined) delete process.env.PUBLIC_URL;
      else process.env.PUBLIC_URL = priorBase;
    }
  });

  it('uses the Worker cache partition for a pure Worker profile despite stale top-level chain metadata', () => {
    expect(
      resolveOnePageSessionAggregatorCacheScope({
        network: { id: 84532 },
        networkChainId: 11155420,
        sessionConfig: {
          slug: 'demo-sh',
          networkChainId: 11155420,
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        },
      }),
    ).toBe('worker');
  });

  it('uses the validated profile chain instead of wallet or top-level chain metadata', () => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);

    expect(
      resolveOnePageSessionAggregatorCacheScope({
        network: { id: 10 },
        networkChainId: 84532,
        sessionConfig: {
          slug: 'registry-session',
          networkChainId: 84532,
          sessionModeProfile: profile,
        },
      }),
    ).toBe('11155420');
  });

  it.each(['sbt', 'lit'] as const)(
    'keeps a Worker/%s hybrid aggregator on Worker-owned question and response storage',
    (kind) => {
      expect(
        resolveOnePageSessionAggregatorCacheScope({
          network: { id: 84532 },
          networkChainId: 84532,
          slug: 'worker-hybrid',
          sessionConfig: {
            slug: 'worker-hybrid',
            networkChainId: 84532,
            sessionModeProfile: buildWorkerHybridProfile(kind),
          },
        }),
      ).toBe('worker');
    },
  );

  it('fails closed for an invalid concrete profile', () => {
    expect(
      resolveOnePageSessionAggregatorCacheScope({
        network: { id: 84532 },
        networkChainId: 11155420,
        sessionConfig: {
          slug: 'broken-session',
          sessionModeProfile: { profileVersion: 1, preset: 'custom' },
        },
      }),
    ).toBe('');
  });

  it('fails closed for a concrete session whose capability profile is missing', () => {
    expect(
      resolveOnePageSessionAggregatorCacheScope({
        network: { id: 84532 },
        networkChainId: 11155420,
        slug: 'missing-profile',
        sessionConfig: {
          slug: 'missing-profile',
          networkChainId: 11155420,
        },
      }),
    ).toBe('');
  });

  it('keeps route result state derived from explicit route flags', () => {
    expect(resolveOnePageSessionRouteUiState({ routeAutoOpenResults: true })).toEqual({
      showQuestions: true,
      autoOpenResults: true,
    });
  });
});

describe('the address a section toggle restores', () => {
  it('holds no prefill or transcript code, so neither reopens or sits in the address', () => {
    expect(removeOnePageSessionInterviewIntent('/session/a?mode=interview&x=1#claim=ab12.0.1.data&other=1')).toBe(
      '/session/a?x=1#other=1',
    );
    expect(removeOnePageSessionInterviewIntent('/session/a#prefill=abc')).toBe('/session/a');
    expect(removeOnePageSessionInterviewIntent('/session/a#prefillz=abc&other=1')).toBe('/session/a#other=1');
    expect(removeOnePageSessionInterviewIntent('/session/a?x=1#other=1')).toBe('/session/a?x=1#other=1');
  });
});

describe('a link that opens a section', () => {
  const read = (search: string, hash = '') => readOnePageSessionOpenLink({ search, hash });

  it('reads each section and leaves the rest of the query', () => {
    expect(read('?open=context')).toEqual({ section: 'context', groupId: '', search: '' });
    expect(read('?worker=https%3A%2F%2Fw.example&open=agent')).toEqual({
      section: 'agent',
      groupId: '',
      search: '?worker=https%3A%2F%2Fw.example',
    });
    expect(read('?open=Groups&group=Table-3')).toEqual({ section: 'groups', groupId: 'table-3', search: '' });
    expect(read('?open=report&filter=x')).toEqual({ section: 'report', groupId: '', search: '?filter=x' });
    expect(read('?open=atlas')).toEqual({ section: 'atlas', groupId: '', search: '' });
  });

  it('opens nothing for an unknown, repeated or empty value, and still leaves the address', () => {
    expect(read('?open=results&x=1')).toEqual({ section: '', groupId: '', search: '?x=1' });
    expect(read('?open=context&open=groups')).toEqual({ section: '', groupId: '', search: '' });
    expect(read('?open=')).toEqual({ section: '', groupId: '', search: '' });
  });

  it('takes a group only with open=groups, and only a valid single one', () => {
    expect(read('?open=context&group=a')).toEqual({ section: 'context', groupId: '', search: '' });
    expect(read('?open=groups&group=a&group=b')).toEqual({ section: 'groups', groupId: '', search: '' });
    expect(read('?open=groups&group=%20')).toEqual({ section: 'groups', groupId: '', search: '' });
    expect(read('?open=groups&group=../x')).toEqual({ section: 'groups', groupId: '', search: '' });
  });

  it('leaves a link without open as it is, group included', () => {
    expect(read('?group=a&x=1')).toBeNull();
    expect(read('')).toBeNull();
  });

  it('lets a join, voice, atlas or Report link win, and still drops open and group', () => {
    expect(read('?open=groups&group=a&joinGroup=b')).toEqual({ section: '', groupId: '', search: '?joinGroup=b' });
    expect(read('?mode=interview&open=agent')).toEqual({ section: '', groupId: '', search: '?mode=interview' });
    expect(read('?mode=groupRecording&open=context')).toEqual({
      section: '',
      groupId: '',
      search: '?mode=groupRecording',
    });
    // The older group recorder sits beside the pile, so it opens with the section.
    expect(read('?mode=listening&open=groups')).toEqual({ section: 'groups', groupId: '', search: '?mode=listening' });
    expect(read('?atlas=node-1&open=report')).toEqual({ section: '', groupId: '', search: '?atlas=node-1' });
    expect(read('?open=atlas', '#report')).toEqual({ section: '', groupId: '', search: '' });
    expect(read('?mode=other&open=context')).toEqual({ section: 'context', groupId: '', search: '?mode=other' });
  });
});
