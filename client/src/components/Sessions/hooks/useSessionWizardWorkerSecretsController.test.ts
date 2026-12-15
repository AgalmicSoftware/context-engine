import { act, renderHook } from '@testing-library/react';
import { createWorkerAuthRemoteError } from '../../../utilities/worker/workerAuthRemoteError';
import { SIGN_IN_LIMIT_WINDOW_MS } from '../../../utilities/worker/signInLimitWait';
import {
  arweavePublishAdapter,
  workerAuthPublishAdapter,
} from '../../../domains/sessions/publish/sessionPublishAdapters.js';
import { setGlobalLitHooks } from '../../../utilities/crypto/litProtocol.js';
import { SPONSORED_FIELD_KEYS } from '../../../utilities/session/sponsoredFlags.js';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../../utilities/session/sessionModeProfile';
import type { WorkerSecretsLike } from '../../shellTypes';
import useSessionWizardWorkerSecretsController from './useSessionWizardWorkerSecretsController';

jest.mock('../../../domains/sessions/publish/sessionPublishAdapters.js', () => ({
  __esModule: true,
  arweavePublishAdapter: {
    resolveUploadOptions: jest.fn(async (input) => ({
      ...input,
      resolved: true,
    })),
  },
  workerAuthPublishAdapter: {
    normalizeWorkerUrl: jest.fn((value) =>
      String(value || '')
        .trim()
        .replace(/\/+$/, ''),
    ),
    buildSignedBootstrapAdminAuth: jest.fn(async (input) => ({
      kind: 'bootstrap',
      ...input,
    })),
    buildSignedAdminActionAuth: jest.fn(async (input) => ({
      kind: 'typed',
      ...input,
    })),
  },
}));

jest.mock('../../../utilities/crypto/litProtocol.js', () => {
  const state = { current: null as unknown };
  return {
    __esModule: true,
    createLitHooks: jest.fn((input) => ({ input })),
    getGlobalLitHooks: jest.fn(() => state.current),
    resolveLitChain: jest.fn(() => 'ethereum'),
    setGlobalLitHooks: jest.fn((next) => {
      state.current = next;
    }),
  };
});

const baseWorkerSecrets = (overrides: Partial<WorkerSecretsLike> = {}): WorkerSecretsLike => ({
  openaiKey: '',
  anthropicKey: '',
  openrouterKey: '',
  customRpcUrl: '',
  customRpcKey: '',
  arweaveJwk: '',
  faucetPrivateKey: '',
  litApiBase: '',
  litGroupId: '',
  litPkpId: '',
  litActionCid: '',
  litAuthorizationVersion: 'worker-signed-v1',
  litAuthorizationSigner: '0x00000000000000000000000000000000000000aa',
  litAccountApiKey: '',
  litUsageApiKey: '',
  ...overrides,
});

const baseDraft = (overrides: Record<string, unknown> = {}) => ({
  slug: 'demo',
  corsWorkerUrl: 'https://worker.example.test/',
  networkChainId: 11155420,
  ai: {
    providers: {
      openai: {
        apiKey: 'draft-openai',
        encryptedApiKey: 'draft-openai-encrypted',
      },
      anthropic: {
        apiKey: 'draft-anthropic',
        encryptedApiKey: 'draft-anthropic-encrypted',
      },
    },
  },
  rpc: {
    providers: {
      path: {
        apiKey: 'rpc-key',
        encryptedApiKey: 'rpc-key-encrypted',
        rpcUrl: 'https://rpc.example.test',
      },
    },
  },
  arweave: {
    jwk: 'draft-jwk',
    encryptedJwk: 'draft-jwk-encrypted',
  },
  faucet: {
    privateKey: 'faucet-private-key',
    encryptedPrivateKey: 'faucet-private-key-encrypted',
  },
  ...overrides,
});

const buildWorkerCanonicalLitProfile = () => {
  const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
  profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
  profile.encryption = { mode: 'lit' };
  profile.evm.registryChainId = 11155420;
  profile.storage.payloadAccessControl = {
    ...profile.storage.payloadAccessControl!,
    encryption: 'lit',
  };
  return profile;
};

const createControllerHarness = (overrides: Record<string, unknown> = {}) => {
  const {
    draft: draftOverride,
    draftFactory: draftFactoryOverride,
    workerSecrets: workerSecretsOverride,
    applyWorkerSecretsUpdate: applyWorkerSecretsUpdateOverride,
    updateDraftValue: updateDraftValueOverride,
    ...optionOverrides
  } = overrides;
  const workerSecrets = (workerSecretsOverride as WorkerSecretsLike | undefined) || baseWorkerSecrets();
  const applyWorkerSecretsUpdate = jest.fn();
  const updateDraftValue = jest.fn();
  const hook = renderHook(() =>
    useSessionWizardWorkerSecretsController({
      account: '0x00000000000000000000000000000000000000aa',
      provider: 'injected-provider',
      network: { id: 11155420 },
      draft:
        typeof draftFactoryOverride === 'function'
          ? draftFactoryOverride()
          : baseDraft((draftOverride as Record<string, unknown> | undefined) || {}),
      deployComplete: false,
      deployWorkerUrl: '',
      workerSecrets,
      workerSecretsEnabled: true,
      workerAllowOrigins: 'https://app.example.test, https://admin.example.test',
      provisionedSponsoredContext: null,
      registryChainId: 11155420,
      getCurrentWorkerSecrets: jest.fn(() => workerSecrets),
      getCurrentEnabledWorkerSecrets: jest.fn(() => workerSecrets),
      applyWorkerSecretsUpdate:
        (applyWorkerSecretsUpdateOverride as typeof applyWorkerSecretsUpdate | undefined) || applyWorkerSecretsUpdate,
      updateDraftValue: (updateDraftValueOverride as typeof updateDraftValue | undefined) || updateDraftValue,
      resolvedWalletAccountRef: {
        current: '0x00000000000000000000000000000000000000bb',
      },
      resolveChipotleHookConfig: jest.fn(() => null),
      ...optionOverrides,
    }),
  );

  return {
    ...hook,
    applyWorkerSecretsUpdate,
    updateDraftValue,
  };
};

describe('useSessionWizardWorkerSecretsController', () => {
  const mockedArweaveAdapter = arweavePublishAdapter as jest.Mocked<typeof arweavePublishAdapter>;
  const mockedWorkerAuthAdapter = workerAuthPublishAdapter as jest.Mocked<typeof workerAuthPublishAdapter>;
  const mockedSetGlobalLitHooks = setGlobalLitHooks as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports missing deploy secrets without owning deploy execution', () => {
    const { result } = createControllerHarness({
      network: { id: 0 },
      registryChainId: 0,
      draft: {
        networkChainId: 0,
        rpc: {
          providers: {},
        },
      },
      workerSecrets: baseWorkerSecrets({
        litApiBase: 'https://lit.example.test',
        litActionCid: 'lit-action-cid',
        litAuthorizationVersion: 'worker-signed-v1',
        litAuthorizationSigner: '0x00000000000000000000000000000000000000aa',
      }),
    });

    expect(result.current.getMissingWorkerSecretsForDeploy()).toEqual([
      'OpenAI key',
      'Arweave JWK',
      'Worker RPC URL',
      'Lit group ID',
      'Lit PKP ID',
    ]);
  });

  it('requires only the AI key for the default Cloudflare profile', () => {
    const { result } = createControllerHarness({
      network: { id: 0 },
      registryChainId: 0,
      draft: baseDraft({
        networkChainId: 0,
        rpc: { providers: {} },
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      }),
      workerSecrets: baseWorkerSecrets(),
    });

    expect(result.current.getMissingWorkerSecretsForDeploy()).toEqual(['OpenAI key']);
  });

  it('requires only the OpenRouter key when OpenRouter runs the models and voice interviews are off', () => {
    const draft = baseDraft({
      interviewModeEnabled: false,
      networkChainId: 0,
      rpc: { providers: {} },
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      ai: {
        models: {
          fast: { provider: 'openrouter', model: 'z-ai/glm-5.3' },
          thinking: { provider: 'openrouter', model: 'z-ai/glm-5.4' },
        },
      },
    });
    const missing = createControllerHarness({
      network: { id: 0 },
      registryChainId: 0,
      draft,
      workerSecrets: baseWorkerSecrets(),
    });
    const given = createControllerHarness({
      network: { id: 0 },
      registryChainId: 0,
      draft,
      workerSecrets: baseWorkerSecrets({ openrouterKey: 'sk-or-1' }),
    });

    expect(missing.result.current.getMissingWorkerSecretsForDeploy()).toEqual(['OpenRouter key']);
    expect(given.result.current.getMissingWorkerSecretsForDeploy()).toEqual([]);
    // Voice interviews run on OpenAI, so with them on its key is needed too.
    const voiced = createControllerHarness({
      network: { id: 0 },
      registryChainId: 0,
      draft: { ...draft, interviewModeEnabled: true },
      workerSecrets: baseWorkerSecrets({ openrouterKey: 'sk-or-1' }),
    });
    expect(voiced.result.current.getMissingWorkerSecretsForDeploy()).toEqual(['OpenAI key']);
  });

  it('requires a bootstrap key or a complete existing runtime for selected Lit encryption', () => {
    const commonDraft = baseDraft({
      sessionModeProfile: buildWorkerCanonicalLitProfile(),
    });
    const missing = createControllerHarness({
      draft: commonDraft,
      workerSecrets: baseWorkerSecrets({ openaiKey: 'sk-ai' }),
    });
    const bootstrap = createControllerHarness({
      draft: commonDraft,
      workerSecrets: baseWorkerSecrets({ openaiKey: 'sk-ai', litAccountApiKey: 'lit-account' }),
    });
    const existingRuntime = createControllerHarness({
      draft: commonDraft,
      workerSecrets: baseWorkerSecrets({
        openaiKey: 'sk-ai',
        litApiBase: 'https://api2.chipotle.litprotocol.com',
        litGroupId: 'group-1',
        litPkpId: 'pkp-1',
        litActionCid: 'bafy-action',
        litAuthorizationVersion: 'worker-signed-v1',
        litAuthorizationSigner: '0x00000000000000000000000000000000000000aa',
        litUsageApiKey: 'lit-usage',
      }),
    });

    expect(missing.result.current.getMissingWorkerSecretsForDeploy()).toContain(
      'Lit API key or complete Lit runtime credentials',
    );
    expect(bootstrap.result.current.getMissingWorkerSecretsForDeploy()).toEqual([]);
    expect(existingRuntime.result.current.getMissingWorkerSecretsForDeploy()).toEqual([]);
  });

  it.each(['anthropicKey', 'openrouterKey'])(
    'does not accept unselected %s for the default Cloudflare AI models',
    (key) => {
      const { result } = createControllerHarness({
        network: { id: 0 },
        registryChainId: 0,
        draft: baseDraft({
          networkChainId: 0,
          rpc: { providers: {} },
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        }),
        workerSecrets: baseWorkerSecrets({ [key]: 'provider-secret' }),
      });

      expect(result.current.getMissingWorkerSecretsForDeploy()).toEqual(['OpenAI key']);
    },
  );

  it.each([
    ['anthropic', 'anthropicKey'],
    ['openrouter', 'openrouterKey'],
  ])('accepts the selected %s provider key for worker-canonical AI models', (provider, key) => {
    const { result } = createControllerHarness({
      network: { id: 0 },
      registryChainId: 0,
      draft: baseDraft({
        networkChainId: 0,
        rpc: { providers: {} },
        ai: {
          models: {
            fast: { provider },
            thinking: { provider },
          },
        },
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      }),
      workerSecrets: baseWorkerSecrets({ [key]: 'provider-secret', openaiKey: 'transcription-secret' }),
    });

    expect(result.current.getMissingWorkerSecretsForDeploy()).toEqual([]);
  });

  it('requires every provider selected by mixed worker-canonical AI models', () => {
    const { result } = createControllerHarness({
      network: { id: 0 },
      registryChainId: 0,
      draft: baseDraft({
        networkChainId: 0,
        rpc: { providers: {} },
        ai: {
          models: {
            fast: { provider: 'openai' },
            thinking: { provider: 'anthropic' },
          },
        },
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      }),
      workerSecrets: baseWorkerSecrets({ anthropicKey: 'provider-secret' }),
    });

    expect(result.current.getMissingWorkerSecretsForDeploy()).toEqual(['OpenAI key']);
  });

  it('requires every provider selected by decentralized AI models', () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    const draft = baseDraft({
      ai: {
        models: {
          fast: { provider: 'anthropic' },
          thinking: { provider: 'openrouter' },
          transcription: { provider: 'openai' },
        },
      },
      sessionModeProfile,
    });
    const missing = createControllerHarness({
      draft,
      workerSecrets: baseWorkerSecrets({
        openaiKey: 'transcription-secret',
        arweaveJwk: '{"kty":"RSA"}',
        customRpcUrl: 'https://rpc.example.test',
      }),
    });
    const complete = createControllerHarness({
      draft,
      workerSecrets: baseWorkerSecrets({
        openaiKey: 'transcription-secret',
        anthropicKey: 'fast-secret',
        openrouterKey: 'thinking-secret',
        arweaveJwk: '{"kty":"RSA"}',
        customRpcUrl: 'https://rpc.example.test',
      }),
    });

    expect(missing.result.current.getMissingWorkerSecretsForDeploy()).toEqual(['Anthropic key', 'OpenRouter key']);
    expect(complete.result.current.getMissingWorkerSecretsForDeploy()).toEqual([]);
  });

  it('refreshes provider-aware readiness when the selected AI providers change', () => {
    let draft = baseDraft({
      networkChainId: 0,
      rpc: { providers: {} },
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    const { result, rerender } = createControllerHarness({
      network: { id: 0 },
      registryChainId: 0,
      draftFactory: () => draft,
      workerSecrets: baseWorkerSecrets({ openaiKey: 'provider-secret' }),
    });

    expect(result.current.getMissingWorkerSecretsForDeploy()).toEqual([]);

    draft = baseDraft({
      networkChainId: 0,
      rpc: { providers: {} },
      ai: {
        models: {
          fast: { provider: 'anthropic' },
          thinking: { provider: 'anthropic' },
        },
      },
      sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
    });
    rerender();

    expect(result.current.getMissingWorkerSecretsForDeploy()).toEqual(['Anthropic key']);
  });

  it('preserves sponsored fallback fields only for the current slug and worker URL', () => {
    const { result } = createControllerHarness({
      workerSecrets: baseWorkerSecrets(),
      provisionedSponsoredContext: {
        sessionSlug: 'demo',
        workerUrl: 'https://worker.example.test',
        fields: {
          [SPONSORED_FIELD_KEYS.ai]: '1',
          [SPONSORED_FIELD_KEYS.lit]: '1',
        },
      },
    });

    expect(result.current.buildSponsoredFlagFields()).toEqual(
      expect.objectContaining({
        [SPONSORED_FIELD_KEYS.ai]: '1',
        [SPONSORED_FIELD_KEYS.lit]: '1',
      }),
    );

    const mismatched = renderHook(() =>
      useSessionWizardWorkerSecretsController({
        account: '0x00000000000000000000000000000000000000aa',
        provider: 'injected-provider',
        network: { id: 11155420 },
        draft: baseDraft(),
        deployComplete: false,
        deployWorkerUrl: '',
        workerSecrets: baseWorkerSecrets(),
        workerSecretsEnabled: true,
        workerAllowOrigins: '',
        provisionedSponsoredContext: {
          sessionSlug: 'other-session',
          workerUrl: 'https://worker.example.test',
          fields: {
            [SPONSORED_FIELD_KEYS.ai]: '1',
            [SPONSORED_FIELD_KEYS.lit]: '1',
          },
        },
        registryChainId: 11155420,
        getCurrentWorkerSecrets: jest.fn(() => baseWorkerSecrets()),
        getCurrentEnabledWorkerSecrets: jest.fn(() => baseWorkerSecrets()),
        applyWorkerSecretsUpdate: jest.fn(),
        updateDraftValue: jest.fn(),
        resolvedWalletAccountRef: { current: '' },
        resolveChipotleHookConfig: jest.fn(() => null),
      }),
    );

    expect(mismatched.result.current.buildSponsoredFlagFields()).toEqual(
      expect.objectContaining({
        [SPONSORED_FIELD_KEYS.ai]: '0',
        [SPONSORED_FIELD_KEYS.lit]: '0',
      }),
    );
  });

  it('clears persisted draft secret fields for worker resources', () => {
    const { result, updateDraftValue } = createControllerHarness();

    act(() => {
      result.current.clearWorkerSecretFields();
    });

    expect(updateDraftValue).toHaveBeenCalledWith(['ai', 'providers', 'openai', 'apiKey'], '');
    expect(updateDraftValue).toHaveBeenCalledWith(['ai', 'providers', 'openai', 'encryptedApiKey'], '');
    expect(updateDraftValue).toHaveBeenCalledWith(['rpc', 'providers', 'path', 'apiKey'], '');
    expect(updateDraftValue).toHaveBeenCalledWith(['rpc', 'providers', 'path', 'encryptedApiKey'], '');
    expect(updateDraftValue).toHaveBeenCalledWith(['arweave', 'jwk'], '');
    expect(updateDraftValue).toHaveBeenCalledWith(['arweave', 'encryptedJwk'], '');
    expect(updateDraftValue).toHaveBeenCalledWith(['faucet', 'privateKey'], '');
    expect(updateDraftValue).toHaveBeenCalledWith(['faucet', 'encryptedPrivateKey'], '');
  });

  it('clears cached Arweave JWKs from worker secrets', () => {
    const { result, applyWorkerSecretsUpdate } = createControllerHarness();

    act(() => {
      result.current.clearCachedArweaveJwkAfterUpload();
    });

    expect(applyWorkerSecretsUpdate).toHaveBeenCalledTimes(1);
    expect(applyWorkerSecretsUpdate.mock.calls[0][0]({ arweaveJwk: 'cached-jwk', openaiKey: 'cached-openai' })).toEqual(
      {
        arweaveJwk: '',
        openaiKey: 'cached-openai',
      },
    );
  });

  it('shows the wait and retries the signed step only once after a sign-in limit', async () => {
    jest.useFakeTimers();
    try {
      const { result } = createControllerHarness();
      const sign = mockedWorkerAuthAdapter.buildSignedAdminActionAuth;
      sign.mockRejectedValueOnce(
        createWorkerAuthRemoteError({
          kind: 'admin_nonce',
          payload: { error: 'Too many nonce requests.' },
          status: 429,
        }),
      );
      let pending: Promise<unknown> | undefined;
      await act(async () => {
        pending = result.current.signTypedAdminAction({ action: 'groups/create', workerUrl: 'https://example.test' });
        await jest.advanceTimersByTimeAsync(0);
      });
      expect(result.current.signInLimitWaiting).toBe(true);
      expect(sign).toHaveBeenCalledTimes(1);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(SIGN_IN_LIMIT_WINDOW_MS);
        await pending;
      });
      expect(result.current.signInLimitWaiting).toBe(false);
      expect(sign).toHaveBeenCalledTimes(2);
      expect(sign.mock.calls[1]).toEqual(sign.mock.calls[0]);
    } finally {
      jest.useRealTimers();
    }
  });

  it('signs admin actions with normalized worker URL, slug, and account context', async () => {
    const { result } = createControllerHarness({
      draft: baseDraft({
        slug: ' fallback-slug ',
        networkChainId: 11155420,
      }),
    });

    await act(async () => {
      await result.current.signBootstrapAdminAction({
        statement: ' bootstrap ',
        targetSlug: ' target-slug ',
        workerUrl: ' https://worker.example.test/admin/ ',
      });
      await result.current.signTypedAdminAction({
        action: ' rotate-secret ',
        body: { ok: true },
        targetSlug: ' target-slug ',
        workerUrl: ' https://worker.example.test/admin/ ',
      });
    });

    expect(mockedWorkerAuthAdapter.buildSignedBootstrapAdminAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        slug: 'target-slug',
        workerUrl: 'https://worker.example.test/admin',
        statement: 'bootstrap',
        context: expect.objectContaining({
          account: '0x00000000000000000000000000000000000000bb',
          chainId: 11155420,
          providerLike: 'injected-provider',
        }),
      }),
    );
    expect(mockedWorkerAuthAdapter.buildSignedAdminActionAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'rotate-secret',
        slug: 'target-slug',
        body: { ok: true },
        workerUrl: 'https://worker.example.test/admin',
      }),
    );
  });

  it('delegates Arweave upload option auth through bootstrap signing', async () => {
    const { result } = createControllerHarness();

    await act(async () => {
      await result.current.buildSessionWizardPublishArweaveUploadOptions({
        arweaveJwk: '',
        workerUrl: 'https://worker.example.test',
        sessionSlug: 'demo',
        authAccount: '0x00000000000000000000000000000000000000cc',
      });
    });

    expect(mockedArweaveAdapter.resolveUploadOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        workerUrl: 'https://worker.example.test',
        preferDirectArweaveUpload: false,
        requireAdminAuthWithoutJwk: true,
        buildAdminAuth: expect.any(Function),
      }),
    );
  });

  it('keeps registry-canonical Arweave uploads off cached Worker transport', async () => {
    const { result } = createControllerHarness({
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
      },
    });

    await expect(
      result.current.buildSessionWizardPublishArweaveUploadOptions({
        arweaveJwk: '',
        workerUrl: 'https://stale-worker.example.test',
        sessionSlug: 'registry-session',
      }),
    ).rejects.toThrow('An Arweave JWK is required for registry-canonical metadata uploads.');
    expect(mockedArweaveAdapter.resolveUploadOptions).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.buildSessionWizardPublishArweaveUploadOptions({
        arweaveJwk: '{"kty":"RSA"}',
        workerUrl: 'https://stale-worker.example.test',
        sessionSlug: 'registry-session',
      });
    });

    expect(mockedArweaveAdapter.resolveUploadOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        arweaveJwk: '{"kty":"RSA"}',
        workerUrl: '',
        preferDirectArweaveUpload: true,
        requireAdminAuthWithoutJwk: false,
      }),
    );
  });

  it('installs and restores Chipotle Lit hooks through the existing global hook port', () => {
    const { unmount } = createControllerHarness({
      workerSecrets: baseWorkerSecrets({
        litApiBase: 'https://lit.example.test',
        litGroupId: 'lit-group',
        litPkpId: 'lit-pkp',
      }),
      resolveChipotleHookConfig: jest.fn(() => ({
        apiBase: 'https://lit.example.test',
        groupId: 'lit-group',
        pkpId: 'lit-pkp',
      })),
    });

    expect(mockedSetGlobalLitHooks).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          litNetwork: 'chipotle',
        }),
      }),
    );

    unmount();
    expect(mockedSetGlobalLitHooks).toHaveBeenLastCalledWith(null);
  });
});

test('requires a valid faucet key only when the hosted SBT faucet is enabled', () => {
  const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
  sessionModeProfile.preset = 'custom';
  sessionModeProfile.evm.registryChainId = 11155420;
  sessionModeProfile.encryption.accessConditions = {
    match: 'any',
    conditions: [
      {
        kind: 'sbt_onchain',
        chainId: 11155420,
        contract: '0x00000000000000000000000000000000000000bb',
        anyOrAll: 'any',
      },
    ],
  };
  const workerAuthority = { participantScopes: ['storage', 'faucet'] };
  const { result } = createControllerHarness({
    draft: { sessionModeProfile, workerAuthority },
    workerSecrets: baseWorkerSecrets({ openaiKey: 'fixture-key', faucetPrivateKey: 'invalid' }),
  });
  expect(result.current.getMissingWorkerSecretsForDeploy()).toContain('Valid faucet private key');
});
