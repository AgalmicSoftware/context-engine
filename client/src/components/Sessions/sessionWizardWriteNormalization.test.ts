import { DEFAULT_INTERVIEW_SETTINGS } from '../../../../shared/interviewSettings.mjs';
import { withoutNewInterviewDefaults } from '../../utilities/session/interviewModeWrite';

// Interview defaults as saved: newer keys are left out at their defaults.
const SAVED_INTERVIEW_DEFAULTS = withoutNewInterviewDefaults({
  ...DEFAULT_INTERVIEW_SETTINGS,
  researchEnabled: false,
  shareDraftChangesByDefault: false,
});
import { DEFAULT_RESULTS_ANALYSIS_SETTINGS } from '../../../../shared/resultsAnalysisSettings.mjs';
import { ethers } from 'ethers';
import { DEFAULT_CHAIN_ID } from '../../variables/appConfig.js';

jest.mock('../../utilities/crypto/cryptography.js', () => ({
  cryptoUtils: {
    _getProvider: jest.fn((providerLike) => providerLike || null),
    encryptEnvelopeValue: jest.fn(),
  },
}));

import { getSessionRegistryAddress } from '../../variables/chains.js';
import { cryptoUtils } from '../../utilities/crypto/cryptography.js';
import { setSessionFieldsOnChain } from '../../utilities/web3/sessionRegistry.js';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../utilities/session/sessionModeProfile';
import {
  buildSessionWizardRegistrySessionFields,
  buildSessionWizardWorkerConfigPayload,
  sanitizeSessionWizardMetadataPayload,
} from './sessionWizardWriteNormalization.js';
import { resolveSessionWizardEnabledWorkerSecrets } from './sessionWizardWorkerSecretSupport';
import { buildSessionWizardDefaultTemplate } from './sessionWizardDraftState';
import { buildSessionWizardMetadataPayloadBuilder } from './sessionWizardMetadataPayloadBuilder';
import { buildSessionWizardWorkerVerificationConfig } from './sessionWizardWorkerVerificationConfig';

const DEFAULT_CONFIG_CHAIN_ID = DEFAULT_CHAIN_ID;

describe('sessionWizardWriteNormalization', () => {
  beforeEach(() => {
    const getProviderMock = cryptoUtils._getProvider as jest.Mock;
    getProviderMock.mockReset();
    getProviderMock.mockImplementation((providerLike: any) => providerLike || null);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test.each([
    ['fresh decentralized draft', () => buildSessionWizardDefaultTemplate()],
    [
      'Cloudflare/custom draft switched to decentralized',
      () => ({
        sessionEndsAt: '2099-01-02T03:04:00Z',
        sessionDirectory: 'listed',
        defaultGroupTags: 'worker-only-group-defaults',
        defaultSbtTags: 'on-chain-group-defaults',
        defaultFeaturedSBTs: ['0x0000000000000000000000000000000000000001'],
        autoFeatureSBTsBySessionSlug: false,
        workerAuthority: {
          version: 1,
          participantScopes: ['ai', 'storage'],
          anonymousScopes: [],
        },
      }),
    ],
  ])('allowlists mode fields in outbound payloads for a %s', async (_label, makeDraft) => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    const draft = {
      ...makeDraft(),
      slug: 'decentralized-boundary',
      sessionName: 'Decentralized Boundary',
      sessionModeProfile,
      storageProfile: undefined,
      networkChainId: DEFAULT_CONFIG_CHAIN_ID,
      sessionEndsAt: '2099-01-02T03:04:00Z',
      defaultGroupTags: 'worker-only-group-defaults',
      defaultSbtTags: 'on-chain-group-defaults',
      defaultFeaturedSBTs: ['0x0000000000000000000000000000000000000001'],
      autoFeatureSBTsBySessionSlug: false,
      blockLimits: { start: 100, end: 120 },
      faucet: { amountEth: '0.0002', balanceThresholdEth: '0.001' },
      contracts: {
        surveys: { address: '0x0000000000000000000000000000000000000010', chainId: DEFAULT_CONFIG_CHAIN_ID },
        sbtFactory: { address: '0x0000000000000000000000000000000000000020', chainId: DEFAULT_CONFIG_CHAIN_ID },
        sessionRegistry: {
          address: '0x0000000000000000000000000000000000000030',
          chainId: DEFAULT_CONFIG_CHAIN_ID,
        },
      },
      agentSessionWrapped: {
        enabled: true,
        agentUrl: 'https://wrapped.example.test',
      },
    };
    const buildMetadataPayload = buildSessionWizardMetadataPayloadBuilder({
      allEncryptionGates: [],
      buildSessionWizardPublishArweaveUploadOptions: async () => ({}),
      buildSponsoredFlagFields: () => ({}),
      defaultGateId: '',
      draft,
      encryptedFieldGates: {},
      gateSelections: {},
      getCurrentWorkerSecrets: () => ({}),
      getGateById: () => null,
      latestChainBlock: 500,
      registryChainId: DEFAULT_CONFIG_CHAIN_ID,
      resolveWorkerBaseUrl: () => 'https://worker.example',
      resolvedWalletAccountRef: { current: '' },
      sessionHeaderMode: 'url',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      setSessionHeaderStatus: jest.fn(),
      workerSecretsEnabled: true,
    });

    const { metadata: outboundArweaveMetadata } = await buildMetadataPayload();
    const outboundWorkerConfig = buildSessionWizardWorkerConfigPayload({
      slug: 'decentralized-boundary',
      draft,
      deployPayload: {
        faucet: { amountEth: '0.0002', balanceThresholdEth: '0.001' },
      },
      registryChainId: DEFAULT_CONFIG_CHAIN_ID,
      latestChainBlock: 500,
      workerUrl: 'https://worker.example',
      getContractDefaults: () => ({}),
    });
    const outboundVerificationConfig = buildSessionWizardWorkerVerificationConfig({
      runtime: {
        account: '',
        draft,
        registryChainId: DEFAULT_CONFIG_CHAIN_ID,
      },
      workerUrl: 'https://worker.example',
    });

    expect(outboundArweaveMetadata).not.toHaveProperty('sessionEndsAt');
    expect(outboundArweaveMetadata).not.toHaveProperty('sessionDirectory');
    expect(outboundArweaveMetadata).not.toHaveProperty('defaultGroupTags');
    expect(outboundArweaveMetadata).not.toHaveProperty('agentSessionWrapped');
    expect(outboundArweaveMetadata).not.toHaveProperty('workerAuthority');
    expect(outboundArweaveMetadata).toEqual(
      expect.objectContaining({
        defaultSbtTags: 'on-chain-group-defaults',
        defaultFeaturedSBTs: ['0x0000000000000000000000000000000000000001'],
        autoFeatureSBTsBySessionSlug: false,
        blockLimits: { start: 100, end: 120 },
        contracts: expect.objectContaining({
          surveys: expect.any(Object),
          sbtFactory: expect.any(Object),
          sessionRegistry: expect.any(Object),
        }),
      }),
    );
    expect(outboundWorkerConfig).not.toHaveProperty('sessionEndsAt');
    expect(outboundWorkerConfig).not.toHaveProperty('sessionDirectory');
    expect(outboundWorkerConfig).not.toHaveProperty('defaultGroupTags');
    expect(outboundWorkerConfig).not.toHaveProperty('agentSessionWrapped');
    expect(outboundWorkerConfig).not.toHaveProperty('workerAuthority');
    expect(outboundVerificationConfig).not.toHaveProperty('agentSessionWrapped');
    expect(outboundVerificationConfig).not.toHaveProperty('workerAuthority');
    expect(outboundWorkerConfig).not.toHaveProperty('defaultSbtTags');
    expect(outboundWorkerConfig).not.toHaveProperty('defaultFeaturedSBTs');
    expect(outboundWorkerConfig).not.toHaveProperty('autoFeatureSBTsBySessionSlug');
    expect(outboundWorkerConfig).toEqual(
      expect.objectContaining({
        blockLimits: { start: 100, end: 120 },
        faucet: { amountEth: '0.0002', balanceThresholdEth: '0.001' },
        contracts: expect.objectContaining({
          surveys: expect.any(Object),
          sbtFactory: expect.any(Object),
          sessionRegistry: expect.any(Object),
        }),
      }),
    );
  });

  test('keeps Wrapped capability evidence when the selected profile enables agent HTTP', () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    sessionModeProfile.surfaces.agentHttp = true;
    const agentSessionWrapped = {
      enabled: true,
      agentUrl: 'https://wrapped.example.test',
    };

    expect(
      buildSessionWizardWorkerVerificationConfig({
        draft: {
          slug: 'wrapped-boundary',
          sessionModeProfile,
          agentSessionWrapped,
        },
        workerUrl: 'https://worker.example',
      }),
    ).toEqual(expect.objectContaining({ agentSessionWrapped }));
  });

  test('filters stale hidden-field gates before outbound metadata encryption', async () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    const staleGate = {
      id: 'gate-stale-worker-field',
      label: 'Stale Worker field gate',
      mode: 'any',
      sbts: [{ address: '0x0000000000000000000000000000000000000001' }],
    };
    const buildMetadataPayload = buildSessionWizardMetadataPayloadBuilder({
      allEncryptionGates: [staleGate],
      buildSessionWizardPublishArweaveUploadOptions: async () => ({}),
      buildSponsoredFlagFields: () => ({}),
      defaultGateId: '',
      draft: {
        slug: 'decentralized-gate-boundary',
        sessionName: 'Decentralized Gate Boundary',
        sessionModeProfile,
        networkChainId: DEFAULT_CONFIG_CHAIN_ID,
        blockLimits: { start: 100, end: 120 },
        sessionEndsAt: '2099-01-02T03:04:00Z',
        defaultGroupTags: 'worker-only-group-defaults',
      },
      encryptedFieldGates: {
        sessionEndsAt: staleGate.id,
        defaultGroupTags: staleGate.id,
      },
      gateSelections: {},
      getCurrentWorkerSecrets: () => ({}),
      getGateById: (gateId) => (gateId === staleGate.id ? staleGate : null),
      latestChainBlock: 500,
      registryChainId: DEFAULT_CONFIG_CHAIN_ID,
      resolveWorkerBaseUrl: () => 'https://worker.example',
      resolvedWalletAccountRef: { current: '' },
      sessionHeaderMode: 'url',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      setSessionHeaderStatus: jest.fn(),
      workerSecretsEnabled: true,
    });

    const { metadata } = await buildMetadataPayload();

    expect(cryptoUtils.encryptEnvelopeValue).not.toHaveBeenCalled();
    expect(metadata).not.toHaveProperty('sessionEndsAt');
    expect(metadata).not.toHaveProperty('defaultGroupTags');
    expect(metadata).not.toHaveProperty('encryptedFields.sessionEndsAt');
    expect(metadata).not.toHaveProperty('encryptedFields.defaultGroupTags');
    expect(metadata).not.toHaveProperty('encryptedFieldGates.sessionEndsAt');
    expect(metadata).not.toHaveProperty('encryptedFieldGates.defaultGroupTags');
  });

  test('sanitizeSessionWizardMetadataPayload strips worker-only fields from Arweave metadata', () => {
    const metadata = sanitizeSessionWizardMetadataPayload(
      {
        slug: 'edge',
        sessionName: '  Edge Session  ',
        sessionInfo: '  Session info  ',
        sessionHeader: ' https://images.example/header.png ',
        corsWorkerUrl: 'https://worker.example',
        corsWorkerURL: 'https://worker-alias.example',
        allowOrigins: ['https://app.example'],
        limits: { perWalletPerDay: 10 },
        rpcEndpoint: 'https://rpc.example',
        embeddedDeployHelperEnabled: false,
        rpcUrl: 'https://rpc-worker-alias.example',
        rpcUrlsByChainId: { 84532: ['https://rpc-chain.example'] },
        scopes: { ai: true },
        sponsored: { gate: 'registry-only' },
        sponsoredSbtAddress: '0x123',
        faucet: {
          rpcUrl: 'https://faucet-rpc.example',
          amountEth: '0.0002',
          privateKey: '0xpriv',
          encryptedPrivateKey: 'enc',
        },
        contracts: {
          surveys: { address: '0x111', chainId: 84532 },
          reputation: { address: '0x999', chainId: 84532 },
        },
        blockLimits: { start: '100', end: '120', startDefault: { chainId: DEFAULT_CONFIG_CHAIN_ID, blockNumber: 100 } },
      },
      {
        fieldOrder: ['slug', 'sessionName', 'sessionInfo', 'sessionHeaderImg', 'faucet', 'contracts', 'blockLimits'],
      },
    );

    expect(metadata).toEqual({
      slug: 'edge',
      sessionName: 'Edge Session',
      sessionInfo: 'Session info',
      sessionHeaderImg: 'https://images.example/header.png',
      faucet: { amountEth: '0.0002' },
      contracts: {
        surveys: { address: '0x111', chainId: 84532 },
      },
      blockLimits: { start: 100, end: 120 },
    });
  });

  test('sanitizeSessionWizardMetadataPayload writes profile-only mode metadata', () => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    profile.surfaces.telegram = true;
    profile.surfaces.miniApp = true;

    const metadata = sanitizeSessionWizardMetadataPayload({
      slug: 'profile-session',
      sessionName: 'Profile Session',
      sessionModeProfile: profile,
    });

    expect(metadata.sessionModeProfile).toEqual({
      ...profile,
      surfaces: { ...profile.surfaces, telegram: false, miniApp: false },
    });
    expect(metadata.storageProfile).toEqual(
      expect.objectContaining({
        backend: 'cloudflare',
        payloadAccessControl: expect.objectContaining({ mode: 'worker_sbt_gate' }),
      }),
    );
  });

  test('sanitizeSessionWizardMetadataPayload preserves public interview model configuration', () => {
    const metadata = sanitizeSessionWizardMetadataPayload(
      {
        slug: 'interview-session',
        interviewModeEnabled: true,
        interviewMode: {
          enabled: true,
          provider: 'openai',
          realtimeModel: 'gpt-realtime-2',
        },
      },
      { fieldOrder: ['slug', 'interviewModeEnabled', 'interviewMode'] },
    );

    expect(metadata).toEqual({
      slug: 'interview-session',
      interviewModeEnabled: true,
      interviewMode: {
        enabled: true,
        provider: 'openai',
        realtimeModel: 'gpt-realtime-2',
      },
    });
  });

  test('publication normalization rejects invalid profiles before compiling storage metadata', () => {
    const malformedProfile = {
      profileVersion: 1,
      preset: 'custom',
      authority: { mode: 'worker_canonical' },
    };

    expect(() =>
      sanitizeSessionWizardMetadataPayload({
        slug: 'invalid-profile',
        sessionModeProfile: malformedProfile,
        storageProfile: { backend: 'cloudflare' },
      }),
    ).toThrow(/requires a reachable session mode profile/i);

    expect(() =>
      buildSessionWizardWorkerConfigPayload({
        slug: 'invalid-profile',
        draft: {
          sessionModeProfile: malformedProfile,
          storageProfile: { backend: 'cloudflare' },
        },
      }),
    ).toThrow(/requires a reachable session mode profile/i);
  });

  test.each([false, true])('writes retired surfaces off while preserving explicit HTTP access %s', (agentHttp) => {
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    profile.surfaces = { ...profile.surfaces, telegram: true, miniApp: true, agentHttp };
    const metadata = sanitizeSessionWizardMetadataPayload({ slug: 'agent-session', sessionModeProfile: profile });
    const worker = buildSessionWizardWorkerConfigPayload({
      slug: 'agent-session',
      draft: { sessionModeProfile: profile },
    });
    for (const payload of [metadata, worker]) {
      expect(payload.sessionModeProfile.surfaces).toMatchObject({ telegram: false, miniApp: false, agentHttp });
    }
    expect(profile.surfaces).toMatchObject({ telegram: true, miniApp: true, agentHttp });
  });

  test('buildSessionWizardRegistrySessionFields keeps compatibility mirrors and sponsored flags only', () => {
    expect(
      buildSessionWizardRegistrySessionFields({
        onChainFields: {
          corsWorkerUrl: ' https://worker.example ',
          rpcUrl: ' https://rpc.example ',
          unexpectedField: 'should-not-pass-through',
        },
        sponsoredFields: {
          sponsored_ai: '1',
          sponsored_rpc: '',
          sponsored_arweave: '0',
        },
      }),
    ).toEqual({
      corsWorkerUrl: 'https://worker.example',
      rpcUrl: 'https://rpc.example',
      sponsored_ai: '1',
      sponsored_arweave: '0',
    });
  });

  test('buildSessionWizardRegistrySessionFields keeps worker-private RPC out of public registry fields', () => {
    expect(
      buildSessionWizardRegistrySessionFields({
        onChainFields: {
          rpcUrl: 'https://draft-rpc.example',
        },
        sponsoredFields: {
          sponsored_rpc: '1',
        },
      }),
    ).toEqual({
      rpcUrl: 'https://draft-rpc.example',
      sponsored_rpc: '1',
    });
  });

  test('buildSessionWizardRegistrySessionFields omits RPC when no public registry field exists', () => {
    expect(
      buildSessionWizardRegistrySessionFields({
        onChainFields: {},
      }),
    ).toEqual({});
    expect(
      buildSessionWizardRegistrySessionFields({
        onChainFields: {
          rpcUrl: ' https://browser-visible-rpc.example ',
        },
      }),
    ).toEqual({
      rpcUrl: 'https://browser-visible-rpc.example',
    });
  });

  test('buildSessionWizardRegistrySessionFields ignores uploaded custom RPC secrets', () => {
    const enabledSecrets = resolveSessionWizardEnabledWorkerSecrets({
      workerSecretsEnabled: true,
      workerSecrets: {
        customRpcUrl: ' https://uploaded-rpc.example ',
      },
    });

    expect(
      buildSessionWizardRegistrySessionFields({
        onChainFields: {},
        sponsoredFields: {
          sponsored_rpc: '0',
        },
      }),
    ).toEqual({
      sponsored_rpc: '0',
    });
    expect(enabledSecrets.customRpcUrl).toBe('https://uploaded-rpc.example');
  });

  test('buildSessionWizardRegistrySessionFields preserves empty worker URL clears for registry writes', async () => {
    const walletProvider = {
      request: jest.fn(async ({ method }) => (method === 'eth_sendTransaction' ? '0xtxhash' : null)),
    };
    const signer = {
      provider: null,
      getAddress: jest.fn().mockResolvedValue('0x00000000000000000000000000000000000000aa'),
      getChainId: jest.fn().mockResolvedValue(DEFAULT_CONFIG_CHAIN_ID),
    };
    const contractMock = {
      address: getSessionRegistryAddress(DEFAULT_CONFIG_CHAIN_ID),
      interface: {
        encodeFunctionData: jest.fn(() => '0xdeadbeef'),
      },
      estimateGas: {
        setSessionFields: jest.fn(),
      },
      setSessionFields: jest.fn(),
    };
    const web3ProviderMock = {
      getSigner: () => signer,
      getNetwork: jest.fn().mockResolvedValue({ chainId: DEFAULT_CONFIG_CHAIN_ID }),
      getCode: jest.fn().mockResolvedValue('0x6000'),
      send: jest.fn().mockResolvedValue(ethers.utils.hexValue(DEFAULT_CONFIG_CHAIN_ID)),
      waitForTransaction: jest
        .fn()
        .mockResolvedValue({ status: 1, to: contractMock.address, transactionHash: '0xtxhash' }),
    };

    jest.spyOn(ethers.providers, 'Web3Provider').mockImplementation(function MockWeb3Provider() {
      return web3ProviderMock as any;
    } as any);
    jest.spyOn(ethers, 'Contract').mockImplementation(function MockContract() {
      return contractMock as any;
    } as any);

    const onChainFields = buildSessionWizardRegistrySessionFields({
      onChainFields: {
        corsWorkerUrl: '',
      },
    });

    expect(onChainFields).toEqual({
      corsWorkerUrl: '',
    });

    await setSessionFieldsOnChain({
      providerLike: walletProvider,
      chainId: DEFAULT_CONFIG_CHAIN_ID,
      slug: 'edge',
      fields: onChainFields,
      gasPriceGwei: '1',
    });

    expect(contractMock.estimateGas.setSessionFields).not.toHaveBeenCalled();
    expect(walletProvider.request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'eth_sendTransaction',
        params: [
          expect.objectContaining({
            from: '0x00000000000000000000000000000000000000aa',
            chainId: ethers.utils.hexValue(DEFAULT_CONFIG_CHAIN_ID),
            to: getSessionRegistryAddress(DEFAULT_CONFIG_CHAIN_ID),
            data: '0xdeadbeef',
            gas: ethers.BigNumber.from('300000').toHexString(),
          }),
        ],
      }),
    );
    expect(web3ProviderMock.waitForTransaction).toHaveBeenCalledWith('0xtxhash');
  });

  test('buildSessionWizardWorkerConfigPayload writes worker config authority fields to Worker KV payloads', () => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'edge',
      draft: {
        networkChainId: DEFAULT_CONFIG_CHAIN_ID,
        corsWorkerUrl: 'https://draft-worker.example',
        blockLimits: { start: '250', end: '275', startDefault: { chainId: DEFAULT_CONFIG_CHAIN_ID, blockNumber: 250 } },
        contracts: {
          surveys: { address: '0x111', chainId: DEFAULT_CONFIG_CHAIN_ID },
          reputation: { address: '0x999', chainId: DEFAULT_CONFIG_CHAIN_ID },
        },
      },
      deployPayload: {
        adminAddress: ' 0xAdmin ',
        registryAddress: ' 0xRegistry ',
        registryChainId: DEFAULT_CONFIG_CHAIN_ID,
        rpcUrl: ' https://rpc.example ',
        rpcUrlsByChainId: { [DEFAULT_CONFIG_CHAIN_ID]: ['https://rpc.example'] },
        allowOrigins: ['https://app.example'],
        limits: { perWalletPerDay: 1000, perAnonymousIpPerDay: 0 },
        scopes: { ai: true },
        embeddedDeployHelperEnabled: false,
        faucet: {
          rpcUrl: 'https://faucet-rpc.example',
          amountEth: '0.0002',
          balanceThresholdEth: '0.001',
        },
      },
      workerSecrets: {
        litApiBase: ' https://api2.chipotle.litprotocol.com ',
        litGroupId: ' group_123 ',
        litPkpId: ' pkp_123 ',
        litActionCid: ' bafy123 ',
        litUsageApiKey: 'lit-secret',
      },
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: ' https://worker.example/ ',
      latestChainBlock: 500,
      resolveWorkerFaucetConfig: () => ({
        rpcUrl: 'https://fallback-faucet.example',
        amountEth: '0.0003',
        balanceThresholdEth: '0.002',
      }),
    });

    expect(payload.slug).toBe('edge');
    expect(payload.adminAddress).toBe('0xAdmin');
    expect(payload.registryAddress).toBe('0xRegistry');
    expect(payload.registryChainId).toBe(DEFAULT_CONFIG_CHAIN_ID);
    expect(payload.networkChainId).toBe(DEFAULT_CONFIG_CHAIN_ID);
    expect(payload.corsWorkerUrl).toBe('https://worker.example/');
    expect(payload.rpcUrl).toBe('https://rpc.example');
    expect(payload.blockLimits).toEqual({ start: 250, end: 275 });
    expect(payload.embeddedDeployHelperEnabled).toBe(false);
    expect(payload.litCredentials).toEqual({
      litApiBase: 'https://api2.chipotle.litprotocol.com',
      litGroupId: 'group_123',
      litPkpId: 'pkp_123',
      litActionCid: 'bafy123',
    });
    expect(payload.sessionId).toBe('0x123e4567e89b12d3a456426614174000');
    expect(payload.contracts.surveys).toEqual({ address: '0x111', chainId: DEFAULT_CONFIG_CHAIN_ID });
    expect(payload.contracts.sessionRegistry).toEqual({
      address: getSessionRegistryAddress(DEFAULT_CONFIG_CHAIN_ID),
      chainId: DEFAULT_CONFIG_CHAIN_ID,
    });
    expect(payload.contracts.reputation).toBeUndefined();
  });

  test('buildSessionWizardWorkerConfigPayload publishes the setup page context, trimmed', () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'context-session',
      draft: {
        sessionName: 'Context session',
        sessionModeProfile,
        sessionContext: {
          title: ' Read first ',
          paragraphs: [' Why it matters. ', '  '],
          links: [
            { label: ' Essay ', url: ' https://example.org/essay ' },
            { label: 'No link', url: '' },
          ],
        },
        questions: [{ prompt: 'Kept out of config.', type: 'binary' }],
        draftId: 'draft-1',
        contextFiles: [{ name: 'deck.pdf' }],
      },
      deployPayload: { adminAddress: '0xAdmin' },
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example/',
    });

    expect(payload.sessionContext).toEqual({
      title: 'Read first',
      paragraphs: ['Why it matters.'],
      links: [{ label: 'Essay', url: 'https://example.org/essay' }],
    });
    expect(payload).not.toHaveProperty('questions');
    expect(payload).not.toHaveProperty('draftId');
    expect(payload).not.toHaveProperty('contextFiles');
    const empty = buildSessionWizardWorkerConfigPayload({
      slug: 'context-session',
      draft: { sessionModeProfile, sessionContext: { title: '', paragraphs: [], links: [] } },
      deployPayload: { adminAddress: '0xAdmin' },
      workerUrl: 'https://worker.example/',
    });
    expect(empty).not.toHaveProperty('sessionContext');
  });

  test('buildSessionWizardWorkerConfigPayload publishes an uploaded HTML context in place of text', () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    const build = (sessionContext: Record<string, unknown>) =>
      buildSessionWizardWorkerConfigPayload({
        slug: 'context-session',
        draft: { sessionName: 'Context session', sessionModeProfile, sessionContext },
        deployPayload: { adminAddress: '0xAdmin' },
        workerUrl: 'https://worker.example/',
      });
    expect(build({ title: 'Atlas', paragraphs: [], links: [], html: ' <h2>Areas</h2> ' }).sessionContext).toEqual({
      title: 'Atlas',
      html: '<h2>Areas</h2>',
      paragraphs: [],
      links: [],
    });
    expect(() => build({ title: 'Atlas', paragraphs: ['Typed'], links: [], html: '<h2>Areas</h2>' })).toThrow(
      'not both',
    );
  });

  test('buildSessionWizardWorkerConfigPayload emits a reload-safe two-key worker-canonical config', () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'two-key-session',
      draft: {
        sessionName: 'Two Key Session',
        sessionInfo: 'Worker-canonical session content.',
        sessionHeaderImg: 'https://images.example/header.png',
        sessionEndsAt: '2099-01-02T03:04:00Z',
        defaultTags: 'governance,ai',
        defaultGroupTags: 'facilitators,reviewers',
        questionsGenPrompt: 'Prefer concrete tradeoffs.',
        defaultFilterState: { sort: 'recent' },
        defaultSbtTags: 'must-not-persist',
        defaultFeaturedSBTs: ['0x0000000000000000000000000000000000000001'],
        autoFeatureSBTsBySessionSlug: true,
        networkChainId: DEFAULT_CONFIG_CHAIN_ID,
        blockLimits: { start: 250 },
        contracts: {
          surveys: { address: '0x111', chainId: DEFAULT_CONFIG_CHAIN_ID },
        },
        ai: {
          models: {
            fast: { provider: 'openai', model: 'gpt-4o-mini' },
            thinking: { provider: 'openai', model: 'gpt-4o' },
            // The default wizard draft always carries this browser-only key,
            // even when its value is empty. It must not reach worker config.
            transcription: { provider: 'openai', model: 'whisper-1', rpcUrl: '' },
          },
        },
        sessionModeProfile,
      },
      deployPayload: {
        apiToken: 'must-never-persist',
        openaiKey: 'must-never-persist',
        registryAddress: '0xRegistry',
        registryChainId: DEFAULT_CONFIG_CHAIN_ID,
        rpcUrl: 'https://rpc.example',
        rpcUrlsByChainId: { [DEFAULT_CONFIG_CHAIN_ID]: ['https://rpc.example'] },
        faucet: { rpcUrl: 'https://faucet.example' },
        allowOrigins: ['https://app.example'],
      },
      workerSecrets: {
        litUsageApiKey: 'must-never-persist',
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });

    expect(payload).toEqual(
      expect.objectContaining({
        slug: 'two-key-session',
        sessionId: '0x123e4567e89b12d3a456426614174000',
        sessionName: 'Two Key Session',
        sessionInfo: 'Worker-canonical session content.',
        sessionHeaderImg: 'https://images.example/header.png',
        sessionEndsAt: '2099-01-02T03:04:00.000Z',
        defaultTags: 'governance,ai',
        defaultGroupTags: 'facilitators,reviewers',
        questionsGenPrompt: 'Prefer concrete tradeoffs.',
        defaultFilterState: { sort: 'recent' },
        adminAddress: '0x00000000000000000000000000000000000000aa',
        workerAuthority: {
          version: 1,
          participantScopes: ['ai', 'transcribe', 'storage', 'groups', 'fetch'],
          anonymousScopes: [],
        },
        groupCreationPolicy: 'participants',
      }),
    );
    expect(payload.contracts).toBeUndefined();
    expect(payload.defaultSbtTags).toBeUndefined();
    expect(payload.defaultFeaturedSBTs).toBeUndefined();
    expect(payload.autoFeatureSBTsBySessionSlug).toBeUndefined();
    expect(payload.blockLimits).toBeUndefined();
    expect(payload.registryAddress).toBeUndefined();
    expect(payload.registryChainId).toBeUndefined();
    expect(payload.networkChainId).toBeUndefined();
    expect(payload.rpcUrl).toBeUndefined();
    expect(payload.rpcUrlsByChainId).toBeUndefined();
    expect(payload.faucet).toBeUndefined();
    expect(payload.litCredentials).toBeUndefined();
    expect(payload.ai.models.transcription).toEqual({ provider: 'openai', model: 'whisper-1' });
    expect(payload.ai.models.transcription).not.toHaveProperty('rpcUrl');
    expect(JSON.stringify(payload)).not.toMatch(/must-never-persist|0xRegistry|rpc\.example|faucet\.example/i);
  });

  test('new Worker sessions use only link or off, including restored drafts that once requested listing', () => {
    jest.replaceProperty(process, 'env', { ...process.env, REACT_APP_CE_SESSION_DIRECTORY: '1' });
    const build = (sessionDirectory?: string) =>
      buildSessionWizardWorkerConfigPayload({
        slug: 'library-hours',
        draft: {
          sessionDirectory,
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        },
      });

    expect(build()).toHaveProperty('sessionDirectory', 'link');
    expect(build('off')).toHaveProperty('sessionDirectory', 'off');
    expect(build('link')).toHaveProperty('sessionDirectory', 'link');
    expect(build('listed')).toHaveProperty('sessionDirectory', 'link');
  });

  test('buildSessionWizardWorkerConfigPayload sends a blank worker-canonical end time as an explicit clear', () => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'cleared-end-time',
      draft: {
        sessionEndsAt: '  ',
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      },
      workerUrl: 'https://worker.example',
    });

    expect(payload).toHaveProperty('sessionEndsAt', '');
  });

  test('buildSessionWizardWorkerConfigPayload leaves blank instructions for AI agents out and trims set ones', () => {
    const build = (agentInstructions: string) =>
      buildSessionWizardWorkerConfigPayload({
        slug: 'agent-instructions',
        draft: {
          agentInstructions,
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        },
        workerUrl: 'https://worker.example',
      });

    // Older Workers refuse the field; the config writers clear stored instructions.
    expect(build(' \n ')).not.toHaveProperty('agentInstructions');
    expect(build(' Join the open group.\n')).toHaveProperty('agentInstructions', 'Join the open group.');
  });

  test('buildSessionWizardWorkerConfigPayload sends the most members in a group only when one is typed', () => {
    const build = (groupMemberCeiling: string) =>
      buildSessionWizardWorkerConfigPayload({
        slug: 'group-ceiling',
        draft: {
          groupMemberCeiling,
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        },
        workerUrl: 'https://worker.example',
      });

    expect(build('')).not.toHaveProperty('groupMemberCeiling');
    expect(build('1000')).toHaveProperty('groupMemberCeiling', 1000);
    expect(build(' 2500 ')).toHaveProperty('groupMemberCeiling', 2500);
    expect(() => build('2.5')).toThrow('Most members in a group: a whole number from 1 to 10,000.');
  });

  test('buildSessionWizardWorkerConfigPayload sends Context cards only when the draft turns them on', () => {
    const build = (contextCardsEnabled: unknown) =>
      buildSessionWizardWorkerConfigPayload({
        slug: 'context-cards',
        draft: {
          contextCardsEnabled,
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        },
        workerUrl: 'https://worker.example',
      });

    expect(build(true)).toHaveProperty('contextCardsEnabled', true);
    // Off is left out, as older Workers refuse the field; the config writers keep a stored choice.
    expect(build(false)).not.toHaveProperty('contextCardsEnabled');
    expect(build(undefined)).not.toHaveProperty('contextCardsEnabled');
    expect(build('true')).not.toHaveProperty('contextCardsEnabled');
    // Cards are a Session Worker feature: an on-chain session's Worker config and metadata never carry the switch.
    const onChain = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    expect(
      buildSessionWizardWorkerConfigPayload({
        slug: 'context-cards',
        draft: { contextCardsEnabled: true, sessionModeProfile: onChain },
        workerUrl: 'https://worker.example',
      }),
    ).not.toHaveProperty('contextCardsEnabled');
    expect(
      sanitizeSessionWizardMetadataPayload({
        slug: 'context-cards',
        contextCardsEnabled: true,
        sessionModeProfile: onChain,
      }),
    ).not.toHaveProperty('contextCardsEnabled');
  });

  test('buildSessionWizardWorkerConfigPayload carries the Google sign-in choice only where the draft states one', () => {
    const build = (
      googleSignInEnabled: unknown,
      preset: Parameters<typeof cloneSessionModePreset>[0] = SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE,
    ) =>
      buildSessionWizardWorkerConfigPayload({
        slug: 'google-sign-in',
        draft: { googleSignInEnabled, sessionModeProfile: cloneSessionModePreset(preset) },
        workerUrl: 'https://worker.example',
      });

    expect(build(false)).toHaveProperty('googleSignInEnabled', false);
    // A box ticked again states on; the save sends that only to a session that already holds the switch.
    expect(build(true)).toHaveProperty('googleSignInEnabled', true);
    // A box never moved states nothing: a session made that way sends no key, so any Worker takes it.
    expect(build(undefined)).not.toHaveProperty('googleSignInEnabled');
    expect(build('false')).not.toHaveProperty('googleSignInEnabled');
    // It is a Session Worker setting: an on-chain session's Worker config and metadata never carry it.
    expect(build(false, SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED)).not.toHaveProperty(
      'googleSignInEnabled',
    );
    expect(
      sanitizeSessionWizardMetadataPayload({
        slug: 'google-sign-in',
        googleSignInEnabled: false,
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
      }),
    ).not.toHaveProperty('googleSignInEnabled');
  });

  test('buildSessionWizardWorkerConfigPayload sends Manual input only when the draft turns it on', () => {
    const build = (
      manualInputEnabled: unknown,
      preset: Parameters<typeof cloneSessionModePreset>[0] = SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE,
    ) =>
      buildSessionWizardWorkerConfigPayload({
        slug: 'manual-input',
        draft: { manualInputEnabled, sessionModeProfile: cloneSessionModePreset(preset) },
        workerUrl: 'https://worker.example',
      });

    expect(build(true)).toHaveProperty('manualInputEnabled', true);
    // Off is left out: a session made with the box unticked sends no key, so any Worker takes it.
    expect(build(false)).not.toHaveProperty('manualInputEnabled');
    expect(build(undefined)).not.toHaveProperty('manualInputEnabled');
    expect(build('true')).not.toHaveProperty('manualInputEnabled');
    // It is a Session Worker setting: an on-chain session's Worker config and metadata never carry it.
    expect(build(true, SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED)).not.toHaveProperty(
      'manualInputEnabled',
    );
    expect(
      sanitizeSessionWizardMetadataPayload({
        slug: 'manual-input',
        manualInputEnabled: true,
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
      }),
    ).not.toHaveProperty('manualInputEnabled');
  });

  test('buildSessionWizardWorkerConfigPayload sends the Session Agent as the Worker stores it, and leaves it out when off', () => {
    const build = (
      sessionAgent: unknown,
      preset: Parameters<typeof cloneSessionModePreset>[0] = SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE,
    ) =>
      buildSessionWizardWorkerConfigPayload({
        slug: 'session-agent',
        draft: { sessionModeProfile: cloneSessionModePreset(preset), sessionAgent },
        workerUrl: 'https://worker.example',
      });
    const everyone = {
      who: { match: 'any', conditions: [{ kind: 'agent_grant_scope', scope: 'ai' }] },
      answers: 'general',
    };
    const salon = (groupId: string) => ({
      who: { match: 'any', conditions: [{ kind: 'worker_group', groupIds: [groupId] }] },
      answers: 'detailed',
    });

    expect(build({ audiences: [salon(' Salon '), everyone], instructions: { general: ' ' } }).sessionAgent).toEqual({
      audiences: [salon('salon'), everyone],
    });
    // Older Workers refuse the field; the config writers clear a stored Session Agent.
    expect(build(undefined)).not.toHaveProperty('sessionAgent');
    expect(build(null)).not.toHaveProperty('sessionAgent');
    expect(() => build({ audiences: [{ ...everyone, answers: 'everything' }] })).toThrow(
      'Fix the Session Agent: Audience 1 must get General or Detailed answers.',
    );
    // Only a session on a Session Worker has a Session Agent.
    expect(build({ audiences: [everyone] }, SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED)).not.toHaveProperty(
      'sessionAgent',
    );
  });

  test('buildSessionWizardWorkerConfigPayload keeps only SBT defaults and Group Factory for explicit hybrid mode', () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    sessionModeProfile.evm.registryChainId = DEFAULT_CONFIG_CHAIN_ID;
    sessionModeProfile.authorization.mechanisms.push('sbt_onchain');
    sessionModeProfile.encryption.accessConditions = {
      match: 'any',
      conditions: [
        {
          kind: 'sbt_onchain',
          chainId: DEFAULT_CONFIG_CHAIN_ID,
          contract: '0x0000000000000000000000000000000000000001',
          anyOrAll: 'any',
        },
      ],
    };
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'hybrid-session',
      draft: {
        sessionModeProfile,
        networkChainId: DEFAULT_CONFIG_CHAIN_ID,
        defaultGroupTags: 'worker-groups',
        defaultSbtTags: 'on-chain-groups',
        defaultFeaturedSBTs: [
          '0x0000000000000000000000000000000000000002',
          '0x0000000000000000000000000000000000000002',
        ],
        autoFeatureSBTsBySessionSlug: false,
        contracts: {
          surveys: {
            address: '0x0000000000000000000000000000000000000010',
            chainId: DEFAULT_CONFIG_CHAIN_ID,
          },
          sbtFactory: {
            address: '0x0000000000000000000000000000000000000020',
            chainId: DEFAULT_CONFIG_CHAIN_ID,
          },
          sessionRegistry: {
            address: '0x0000000000000000000000000000000000000030',
            chainId: DEFAULT_CONFIG_CHAIN_ID,
          },
        },
      },
    });

    expect(payload.networkChainId).toBe(DEFAULT_CONFIG_CHAIN_ID);
    expect(payload.defaultGroupTags).toBe('worker-groups');
    expect(payload.defaultSbtTags).toBe('on-chain-groups');
    expect(payload.defaultFeaturedSBTs).toEqual(['0x0000000000000000000000000000000000000002']);
    expect(payload.autoFeatureSBTsBySessionSlug).toBe(false);
    expect(payload.contracts).toEqual({
      sbtFactory: {
        address: '0x0000000000000000000000000000000000000020',
        chainId: DEFAULT_CONFIG_CHAIN_ID,
      },
    });
  });

  test('buildSessionWizardWorkerConfigPayload preserves an explicit admin-only group creation policy', () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'restricted-groups',
      draft: {
        sessionModeProfile,
        groupCreationPolicy: 'admin_only',
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });

    expect(payload.groupCreationPolicy).toBe('admin_only');
    expect(payload.interviewModeEnabled).toBe(true);
    // The default voice model isn't saved, so each Worker runs its own default.
    expect(payload.interviewMode).toEqual({
      ...SAVED_INTERVIEW_DEFAULTS,
      enabled: true,
      provider: 'openai',
    });
    expect(payload.resultsAnalysis).toEqual(DEFAULT_RESULTS_ANALYSIS_SETTINGS);
  });

  test.each([
    ['gpt-live-1.1', undefined],
    ['gpt-live-1', 'gpt-live-1'],
    ['gpt-realtime-2', 'gpt-realtime-2'],
    ['gpt-live-invented', undefined],
  ])('buildSessionWizardWorkerConfigPayload saves the voice model %s as %s', (realtimeModel, saved) => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'voice-model',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewMode: { realtimeModel },
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });
    expect(payload.interviewMode.realtimeModel).toBe(saved);
    expect(payload.interviewMode.shareDraftChangesByDefault).toBe(false);
    expect(Object.hasOwn(payload.interviewMode, 'realtimeModel')).toBe(saved !== undefined);
  });

  test('buildSessionWizardWorkerConfigPayload preserves valid results analysis settings', () => {
    const resultsAnalysis = {
      version: 1,
      generationMode: 'both',
      views: { circles: true, breakdown: false, riskMatrix: true },
      autoAfter: { threshold: 20, unit: 'distinctParticipants' },
      inputScope: 'submitted',
      publication: 'latest_success_visible',
    };
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'results-analysis',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        resultsAnalysis,
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });

    expect(payload.resultsAnalysis).toEqual(resultsAnalysis);
  });

  test.each([true, false])('publishes the interview research-sharing default (%s)', (shareDraftChangesByDefault) => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'research-default',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewMode: { researchEnabled: true, shareDraftChangesByDefault },
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });
    // The on default is left out so Workers before 0.7.0, which reject unknown keys, still accept it.
    expect(Object.hasOwn(payload.interviewMode, 'shareDraftChangesByDefault')).toBe(!shareDraftChangesByDefault);
    if (!shareDraftChangesByDefault) expect(payload.interviewMode.shareDraftChangesByDefault).toBe(false);
  });

  test.each(['minimal', 'full'] as const)('publishes the interview research detail (%s)', (researchDetail) => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'research-detail',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewMode: { researchEnabled: true, researchDetail },
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });
    // Minimal is the default, left out so older Session Workers still accept the save.
    expect(payload.interviewMode.researchDetail).toBe(researchDetail === 'full' ? 'full' : undefined);
  });

  test('publishes the share of hidden AI drafts', () => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'hidden-drafts',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewMode: { researchEnabled: true, hiddenDraftShare: 0.2 },
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });
    expect(payload.interviewMode.hiddenDraftShare).toBe(0.2);
  });

  test.each([true, false])('publishes group suggestions only when on (%s)', (suggestGroups) => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'group-suggestions',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewMode: { suggestGroups },
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });
    // Off is the default, left out so older Session Workers still accept the save.
    expect(payload.interviewMode.suggestGroups).toBe(suggestGroups || undefined);
  });

  test.each([true, false])('publishes group suggestions only when on (%s)', (joinMatchingGroups) => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'group-joins',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewMode: { joinMatchingGroups },
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });
    // Off is the default, left out so older Session Workers still accept the save.
    expect(payload.interviewMode.joinMatchingGroups).toBe(joinMatchingGroups || undefined);
  });

  test.each([
    [['country', 'work', 'interests'], undefined],
    [['country'], ['country']],
    [[], []],
  ])('publishes what the AI may use to suggest groups only when not the default (%j)', (groupSuggestionData, saved) => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'group-data',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewMode: { joinMatchingGroups: true, groupSuggestionData },
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });
    // The default is left out so older Session Workers still accept the save.
    expect(payload.interviewMode.groupSuggestionData).toEqual(saved);
  });

  test('leaves out what the AI may use while group suggestions are off', () => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'group-data-off',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewMode: { joinMatchingGroups: false, groupSuggestionData: ['town'] },
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });
    expect(payload.interviewMode).not.toHaveProperty('groupSuggestionData');
  });

  test.each([true, false])('publishes the fidelity section of Results only when on (%s)', (showFidelityResults) => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'fidelity-results',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewMode: { researchEnabled: true, showFidelityResults },
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });
    // Off is the default, left out so older Session Workers still accept the save.
    expect(payload.interviewMode.showFidelityResults).toBe(showFidelityResults || undefined);
  });

  test.each([1, 5, 10])(
    'publishes the smallest group shown in fidelity results only when changed (%s)',
    (fidelityMinimumPeople) => {
      const payload = buildSessionWizardWorkerConfigPayload({
        slug: 'fidelity-minimum',
        draft: {
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
          interviewMode: { researchEnabled: true, fidelityMinimumPeople },
        },
        account: '0x00000000000000000000000000000000000000aa',
        sessionId: '123e4567-e89b-12d3-a456-426614174000',
        workerUrl: 'https://worker.example',
      });
      // 5 is the default, left out so older Session Workers still accept the save.
      expect(payload.interviewMode.fidelityMinimumPeople).toBe(
        fidelityMinimumPeople === 5 ? undefined : fidelityMinimumPeople,
      );
    },
  );

  test.each([
    [{}, {}],
    [{ recordingQuestionCount: 3, recordingQuestionTiming: 'end' }, {}],
    [
      { recordingQuestionCount: 5, recordingQuestionTiming: 'chunk' },
      { recordingQuestionCount: 5, recordingQuestionTiming: 'chunk' },
    ],
    [{ recordingQuestionCount: 2 }, { recordingQuestionCount: 2 }],
  ])('publishes group recording question settings only when changed (%j)', (interviewMode, published) => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'recording-questions',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewMode,
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });
    // Defaults are left out, so older Session Workers, which refuse the keys, still accept the save.
    expect({
      recordingQuestionCount: payload.interviewMode.recordingQuestionCount,
      recordingQuestionTiming: payload.interviewMode.recordingQuestionTiming,
    }).toEqual({ recordingQuestionCount: undefined, recordingQuestionTiming: undefined, ...published });
  });

  test('write payload builders reject invalid results analysis settings', () => {
    const invalidResultsAnalysis = {
      version: 1,
      generationMode: 'automatic',
      views: { circles: true, breakdown: true, riskMatrix: true },
      autoAfter: { threshold: 0, unit: 'distinctParticipants' },
      inputScope: 'submitted',
      publication: 'latest_success_visible',
    };

    expect(() =>
      buildSessionWizardWorkerConfigPayload({
        slug: 'bad-results-analysis',
        draft: {
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
          resultsAnalysis: invalidResultsAnalysis,
        },
      }),
    ).toThrow('Session results analysis settings are invalid.');
    expect(() =>
      sanitizeSessionWizardMetadataPayload({
        slug: 'bad-results-analysis',
        sessionName: 'Bad Results Analysis',
        resultsAnalysis: invalidResultsAnalysis,
        blockLimits: { start: 1 },
      }),
    ).toThrow('Session results analysis settings are invalid.');
  });

  test('buildSessionWizardWorkerConfigPayload preserves an explicit interview-mode opt-out', () => {
    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'no-interviews',
      draft: {
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
        interviewModeEnabled: false,
        interviewMode: { realtimeModel: 'gpt-realtime-2' },
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });

    expect(payload.interviewModeEnabled).toBe(false);
    expect(payload.interviewMode).toEqual({
      ...SAVED_INTERVIEW_DEFAULTS,
      enabled: false,
      provider: 'openai',
      realtimeModel: 'gpt-realtime-2',
    });
  });

  test('buildSessionWizardWorkerConfigPayload keeps only the Lit public descriptor for worker-canonical Lit mode', () => {
    const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    sessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    sessionModeProfile.encryption = { mode: 'lit' };
    sessionModeProfile.evm.registryChainId = DEFAULT_CONFIG_CHAIN_ID;
    sessionModeProfile.storage.payloadAccessControl = {
      ...sessionModeProfile.storage.payloadAccessControl!,
      encryption: 'lit',
    };

    const payload = buildSessionWizardWorkerConfigPayload({
      slug: 'worker-lit-session',
      draft: {
        sessionName: 'Worker Lit Session',
        networkChainId: DEFAULT_CONFIG_CHAIN_ID,
        sessionModeProfile,
      },
      deployPayload: {
        rpcUrl: 'https://rpc.example',
        rpcUrlsByChainId: { [DEFAULT_CONFIG_CHAIN_ID]: ['https://rpc.example'] },
      },
      workerSecrets: {
        litApiBase: ' https://api2.chipotle.litprotocol.com ',
        litGroupId: ' group_123 ',
        litPkpId: ' pkp_123 ',
        litActionCid: ' bafy123 ',
        litAccountApiKey: 'must-never-persist',
        litUsageApiKey: 'must-never-persist',
      },
      account: '0x00000000000000000000000000000000000000aa',
      sessionId: '123e4567-e89b-12d3-a456-426614174000',
      workerUrl: 'https://worker.example',
    });

    expect(payload.litCredentials).toEqual({
      litApiBase: 'https://api2.chipotle.litprotocol.com',
      litGroupId: 'group_123',
      litPkpId: 'pkp_123',
      litActionCid: 'bafy123',
    });
    expect(payload.networkChainId).toBe(DEFAULT_CONFIG_CHAIN_ID);
    expect(payload.rpcUrl).toBeUndefined();
    expect(payload.rpcUrlsByChainId).toBeUndefined();
    expect(JSON.stringify(payload)).not.toContain('must-never-persist');
  });
  test('session storage profile is session-owned metadata and worker config, with Cloudflare secrets omitted', () => {
    const metadata = sanitizeSessionWizardMetadataPayload(
      {
        slug: 'storage-edge',
        sessionName: 'Storage Edge',
        storageProfile: {
          backend: 'cloudflare',
          cloudflare: {
            accountId: 'must-not-pass-through',
            bucketName: 'private-bucket',
            workerToken: 'cf-secret-token',
          },
        },
      },
      {
        fieldOrder: ['slug', 'sessionName', 'storageProfile'],
      },
    );

    expect(metadata.storageProfile.backend).toBe('cloudflare');
    expect(metadata.storageProfile.sessionOwned).toBe(true);
    expect(metadata.storageProfile.resources.docsContext).toBe('active');
    expect(metadata.storageProfile.resources.questions).toBe('active');
    expect(metadata.storageProfile.resources.surveys).toBe('active');
    expect(metadata.storageProfile.resources.responses).toBe('active');
    expect(metadata.storageProfile.payloadAccessControl.mode).toBe('worker_sbt_gate');
    expect(metadata.storageProfile.payloadAccessControl.resources.docsContext).toBe('docUploads');
    expect(metadata.storageProfile.sbtGatedAccess.litRequired).toBe('not_required_worker_enforced');
    expect(metadata.storageProfile.cloudflare.primitives.r2).toContain('question_payloads');
    expect(metadata.storageProfile.cloudflare.primitives.r2).toContain('response_payloads');
    expect(metadata.storageProfile.cloudflare.payloadAccessMode).toBe('worker_sbt_gate');
    expect(JSON.stringify(metadata)).not.toMatch(/private-bucket|cf-secret-token|must-not-pass-through/i);

    const workerPayload = buildSessionWizardWorkerConfigPayload({
      slug: 'storage-edge',
      draft: {
        networkChainId: DEFAULT_CONFIG_CHAIN_ID,
        storageProfile: { backend: 'cloudflare' },
      },
      deployPayload: {},
    });

    expect(workerPayload.storageProfile.backend).toBe('cloudflare');
    expect(workerPayload.storageProfile.sessionOwned).toBe(true);
    expect(workerPayload.storageProfile.payloadAccessControl.mode).toBe('worker_sbt_gate');
    expect(workerPayload.litCredentials).toEqual({});
  });
});

test('buildSessionWizardWorkerConfigPayload sends the analysis card on unless the draft unticks it', () => {
  const build = (analysisCardEnabled: unknown) =>
    buildSessionWizardWorkerConfigPayload({
      slug: 'analysis-card',
      draft: {
        analysisCardEnabled,
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
      },
      workerUrl: 'https://worker.example',
    });

  // The box on /new starts ticked, so a new session has the card: a draft that says nothing means on.
  expect(build(true)).toHaveProperty('analysisCardEnabled', true);
  expect(build(undefined)).toHaveProperty('analysisCardEnabled', true);
  // Off is the resting state and is left out, as a Worker without the setting would refuse it.
  expect(build(false)).not.toHaveProperty('analysisCardEnabled');
  // The card is a Session Worker's: an on-chain session's Worker config never carries the switch.
  expect(
    buildSessionWizardWorkerConfigPayload({
      slug: 'analysis-card',
      draft: {
        analysisCardEnabled: true,
        sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
      },
      workerUrl: 'https://worker.example',
    }),
  ).not.toHaveProperty('analysisCardEnabled');
});

it('rejects a blank owner opening before either publication write', () => {
  const draft = { interviewMode: { openingMode: 'owner', openingPrompt: ' ' } };
  expect(() => sanitizeSessionWizardMetadataPayload(draft)).toThrow(/owner opening question/i);
  expect(() => buildSessionWizardWorkerConfigPayload({ draft })).toThrow(/owner opening question/i);
});
