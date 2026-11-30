import type { SessionMetaRefreshHost, SessionMetaRefreshController } from './sessionMetaController';
import { requireError, presentFixture } from './session.testUtils';
import {
  createSessionMetaRefreshController,
  refreshSessionInfoForSlug,
  refreshSessionMetaFieldsForSlug,
} from './sessionMetaController.js';

const ACCOUNT = '0x00000000000000000000000000000000000000aa';
const OTHER_ACCOUNT = '0x00000000000000000000000000000000000000bb';
const GROUP_CFG = {
  networkChainId: 84532,
  slug: 'edge',
};

describe('sessionMetaController', () => {
  it('decrypts session info overrides and returns the next attempt key', async () => {
    const decryptEnvelopeValue = jest.fn().mockResolvedValue('Private session info');
    const getKey = jest.fn();

    const result = await refreshSessionInfoForSlug({
      slug: 'edge',
      cfg: {
        ...GROUP_CFG,
        sessionInfoEncrypted: 'session-info-env',
      },
      account: ACCOUNT,
      providerLike: 'wagmi',
      getKey,
      decryptEnvelopeValue,
    });

    expect(decryptEnvelopeValue).toHaveBeenCalledWith('session-info-env', {
      account: ACCOUNT,
      chainId: 84532,
      providerLike: 'wagmi',
      litOpts: { getKey },
    });
    expect(result).toEqual({
      attemptKey: `edge|${ACCOUNT}|session-info-env`,
      nextValue: 'Private session info',
      shouldUpdate: true,
    });
  });

  it('skips repeated session info decrypt attempts for the same slug/account/envelope', async () => {
    const decryptEnvelopeValue = jest.fn();
    const getKey = jest.fn();
    const attemptKey = `edge|${ACCOUNT}|session-info-env`;

    const result = await refreshSessionInfoForSlug({
      slug: 'edge',
      cfg: {
        ...GROUP_CFG,
        sessionInfoEncrypted: 'session-info-env',
      },
      account: ACCOUNT,
      providerLike: 'wagmi',
      getKey,
      lastAttemptKey: attemptKey,
      decryptEnvelopeValue,
    });

    expect(result).toEqual({
      attemptKey,
      nextValue: '',
      shouldUpdate: false,
    });
    expect(decryptEnvelopeValue).not.toHaveBeenCalled();
  });

  it('builds session name and header patches from encrypted metadata fields', async () => {
    const decryptEnvelopeValue = jest.fn().mockImplementation(async (encrypted) => {
      if (encrypted === 'name-env') return 'Private Session Name';
      if (encrypted === 'header-env') return 'ar://private-header';
      throw new Error(`Unexpected envelope: ${encrypted}`);
    });

    const result = await refreshSessionMetaFieldsForSlug({
      slug: 'edge',
      cfg: {
        ...GROUP_CFG,
        encryptedFields: {
          sessionName: 'name-env',
          sessionHeader: 'header-env',
        },
      },
      account: ACCOUNT,
      providerLike: 'wagmi',
      getKey: jest.fn(),
      decryptEnvelopeValue,
    });

    expect(result.errors).toEqual([]);
    expect(result.patches).toEqual({
      sessionNameOverrides: {
        edge: 'Private Session Name',
      },
      sessionHeaderOverrides: {
        edge: 'ar://private-header',
      },
    });
    expect(Object.keys(result.attempts)).toEqual([
      `edge|${ACCOUNT}|sessionName|name-env`,
      `edge|${ACCOUNT}|sessionHeader|header-env`,
    ]);
  });

  it('keeps successful metadata decrypts when a sibling field fails', async () => {
    const decryptEnvelopeValue = jest.fn().mockImplementation(async (encrypted) => {
      if (encrypted === 'name-env') {
        throw new Error('not authorized');
      }
      if (encrypted === 'header-env') return 'ar://private-header';
      throw new Error(`Unexpected envelope: ${encrypted}`);
    });

    const result = await refreshSessionMetaFieldsForSlug({
      slug: 'edge',
      cfg: {
        ...GROUP_CFG,
        encryptedFields: {
          sessionName: 'name-env',
          sessionHeader: 'header-env',
        },
      },
      account: ACCOUNT,
      providerLike: 'wagmi',
      getKey: jest.fn(),
      decryptEnvelopeValue,
    });

    expect(result.patches).toEqual({
      sessionHeaderOverrides: {
        edge: 'ar://private-header',
      },
    });
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0].fieldKey).toBe('sessionName');
    expect(result.errors[0].error).toBeInstanceOf(Error);
    expect(requireError(result.errors[0].error).message).toBe('not authorized');
  });

  it('refresh controller applies session info once per slug/account/envelope and resets on destroy', async () => {
    const getKey = jest.fn();
    const decryptEnvelopeValue = jest.fn().mockResolvedValue('Private session info');
    let state = {
      sessionInfoOverrides: {
        other: 'Existing info',
      },
    };
    const host = {
      getActiveSessionSlug: jest.fn(() => 'edge'),
      getSessionConfigBySlugOrDefault: jest.fn(() => ({
        ...GROUP_CFG,
        sessionInfoEncrypted: 'session-info-env',
      })),
      getGlobalLitHooks: jest.fn(() => ({ getKey })),
      getAccount: jest.fn(() => ACCOUNT),
      getProviderLike: jest.fn(() => 'wagmi'),
      decryptEnvelopeValue,
      setState: jest.fn((updater) => {
        const patch = updater(state);
        state = {
          ...state,
          ...patch,
        };
      }),
      warn: jest.fn(),
    };

    const controller = createSessionMetaRefreshController(host);

    await controller.refreshSessionInfo();
    await controller.refreshSessionInfo();

    expect(decryptEnvelopeValue).toHaveBeenCalledTimes(1);
    expect(host.setState).toHaveBeenCalledTimes(1);
    expect(state.sessionInfoOverrides).toEqual({
      other: 'Existing info',
      edge: 'Private session info',
    });
    expect(host.warn).not.toHaveBeenCalled();

    controller.destroy();
    await controller.refreshSessionInfo();

    expect(decryptEnvelopeValue).toHaveBeenCalledTimes(2);
  });

  it('refresh controller merges metadata patches and preserves field attempt state', async () => {
    const getKey = jest.fn();
    const decryptEnvelopeValue = jest.fn().mockImplementation(async (encrypted) => {
      if (encrypted === 'name-env') {
        throw new Error('not authorized');
      }
      if (encrypted === 'header-env') return 'ar://private-header';
      throw new Error(`Unexpected envelope: ${encrypted}`);
    });
    let state = {
      sessionHeaderOverrides: {
        other: 'ar://existing-header',
      },
    };
    const host = {
      getActiveSessionSlug: jest.fn(() => 'edge'),
      getSessionConfigBySlugOrDefault: jest.fn(() => ({
        ...GROUP_CFG,
        encryptedFields: {
          sessionName: 'name-env',
          sessionHeader: 'header-env',
        },
      })),
      getGlobalLitHooks: jest.fn(() => ({ getKey })),
      getAccount: jest.fn(() => ACCOUNT),
      getProviderLike: jest.fn(() => 'wagmi'),
      decryptEnvelopeValue,
      setState: jest.fn((updater) => {
        const patch = updater(state);
        state = {
          ...state,
          ...patch,
        };
      }),
      warn: jest.fn(),
    };

    const controller = createSessionMetaRefreshController(host);

    await controller.refreshSessionMetaFields();
    await controller.refreshSessionMetaFields();

    expect(decryptEnvelopeValue).toHaveBeenCalledTimes(2);
    expect(host.setState).toHaveBeenCalledTimes(1);
    expect(state).toEqual({
      sessionHeaderOverrides: {
        other: 'ar://existing-header',
        edge: 'ar://private-header',
      },
    });
    expect(host.warn).toHaveBeenCalledTimes(1);
    expect(host.warn.mock.calls[0][0]).toBe('MainSite: fallback');
    expect(host.warn.mock.calls[0][1]).toBeInstanceOf(Error);
  });
});

describe('sessionMetaController account changes', () => {
  const ENCRYPTED_CFG = {
    ...GROUP_CFG,
    sessionInfoEncrypted: 'session-info-env',
    encryptedFields: { sessionName: 'name-env', sessionHeader: 'header-env' },
  };
  const DECRYPTED: Record<string, string> = {
    'session-info-env': 'Private session info',
    'name-env': 'Private Session Name',
    'header-env': 'ar://private-header',
  };

  type DecryptMock = jest.MockedFunction<SessionMetaRefreshHost['decryptEnvelopeValue']>;
  type Harness = {
    account: string;
    state: {
      sessionInfoOverrides: Record<string, string>;
      sessionNameOverrides: Record<string, string>;
      sessionHeaderOverrides: Record<string, string>;
    };
    decryptEnvelopeValue: DecryptMock;
    controller?: SessionMetaRefreshController;
    refresh?: () => Promise<void>;
  };

  const createHarness = ({
    decryptEnvelopeValue = jest.fn(async (encrypted: unknown) => DECRYPTED[String(encrypted)]),
  }: { decryptEnvelopeValue?: DecryptMock } = {}) => {
    const harness: Harness = {
      account: ACCOUNT,
      state: { sessionInfoOverrides: {}, sessionNameOverrides: {}, sessionHeaderOverrides: {} },
      decryptEnvelopeValue,
    };
    harness.controller = createSessionMetaRefreshController({
      getActiveSessionSlug: () => 'edge',
      getSessionConfigBySlugOrDefault: () => ENCRYPTED_CFG,
      getGlobalLitHooks: () => ({ getKey: jest.fn() }),
      getAccount: () => harness.account,
      getProviderLike: () => 'passkey_eoa',
      decryptEnvelopeValue,
      setState: (updater) => {
        harness.state = { ...harness.state, ...(updater(harness.state) || {}) };
      },
      warn: jest.fn(),
    });
    harness.refresh = async () => {
      await presentFixture(harness.controller).refreshSessionInfo();
      await presentFixture(harness.controller).refreshSessionMetaFields();
    };
    if (!harness.controller || !harness.refresh) throw new Error('Expected an initialized controller harness');
    return Object.assign(harness, { controller: harness.controller, refresh: harness.refresh });
  };

  it('clears decrypted session name, info, and header after logout', async () => {
    const harness = createHarness();
    await harness.refresh();
    expect(harness.state).toEqual({
      sessionInfoOverrides: { edge: 'Private session info' },
      sessionNameOverrides: { edge: 'Private Session Name' },
      sessionHeaderOverrides: { edge: 'ar://private-header' },
    });

    harness.account = '';
    await harness.refresh();

    expect(harness.state).toEqual({ sessionInfoOverrides: {}, sessionNameOverrides: {}, sessionHeaderOverrides: {} });
  });

  it('decrypts again for the next account instead of showing the previous one', async () => {
    const harness = createHarness();
    await harness.refresh();
    harness.decryptEnvelopeValue.mockRejectedValue(new Error('not authorized'));

    harness.account = OTHER_ACCOUNT;
    await harness.refresh();

    expect(harness.state).toEqual({ sessionInfoOverrides: {}, sessionNameOverrides: {}, sessionHeaderOverrides: {} });
    expect(harness.decryptEnvelopeValue).toHaveBeenCalledTimes(6);

    harness.decryptEnvelopeValue.mockImplementation(async (encrypted) => DECRYPTED[String(encrypted)]);
    harness.account = ACCOUNT;
    await harness.refresh();

    expect(harness.state.sessionNameOverrides).toEqual({ edge: 'Private Session Name' });
  });

  it('drops a decrypt that finishes after the account changed', async () => {
    let finishDecrypt: () => void = () => undefined;
    const decryptEnvelopeValue = jest.fn(
      (encrypted: unknown) =>
        new Promise<unknown>((resolve) => {
          finishDecrypt = () => resolve(DECRYPTED[String(encrypted)]);
        }),
    );
    const harness = createHarness({ decryptEnvelopeValue });

    const pending = presentFixture(harness.controller).refreshSessionInfo();
    harness.account = '';
    finishDecrypt();
    await pending;

    expect(harness.state.sessionInfoOverrides).toEqual({});
  });
});
