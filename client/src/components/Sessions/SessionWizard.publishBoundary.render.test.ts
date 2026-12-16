import { readCacheFixture } from '../../utilities/survey/survey.testUtils';
import type { MockResourceKeys } from './wizardRenderFixtures.testUtils';
import {
  fetchRuntime,
  presentFixture,
  fixtureString,
  fixtureRecord,
  partialEthers,
  type FetchFixture,
  type WalletRequest,
} from '../../utilities/web3/web3.testUtils';
import {
  E2E_TESTIDS,
  workerCapabilitiesReply,
  act,
  createPendingFeaturedDraft,
  deployVerifiedWorkerForCurrentDraft,
  fireEvent,
  mockCreateSBT,
  mockFetchSessionFromRegistry,
  mockPendingSbtAddress,
  mockRegisterSessionOnChain,
  mockSessionExists,
  openSetupSection,
  renderLoggedInSessionWizard,
  resetSessionWizardWorkerPanelTestState,
  screen,
  selectRegistryHosting,
  setCloudflareApiToken,
  waitFor,
  within,
} from './SessionWizard.workerPanel.testUtils';
import { SESSION_TEMPLATE_FORMAT } from '@ce-shared/sessionTemplate.mjs';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../utilities/session/sessionModeProfile';
import { getSessionWizardWorkerSettlementStorageKey } from './sessionWizardWorkerSettlement';
import { readSessionWizardPendingSbtDraftsCache } from './hooks/usePendingSbtDrafts';

// jsdom can't decode pictures; the shrinking itself is tested on its own.
const SHRUNK_HEADER = 'data:image/webp;base64,c2hydW5r';
jest.mock('./sessionHeaderInlineImage', () => ({
  ...jest.requireActual<typeof import('./sessionHeaderInlineImage')>('./sessionHeaderInlineImage'),
  shrinkHeaderImageToDataUrl: jest.fn(async () => SHRUNK_HEADER),
}));

const MISSING_WORKER_MESSAGE =
  'Enter your Cloudflare API token, or verify a Worker you deployed from the Cloudflare dashboard.';

// The Create section holds the publish button and, for on-chain sessions, the metadata settings.
const getCreateButton = () => screen.findByTestId(E2E_TESTIDS.WIZARD_PUBLISH);

const setManualMetadataUri = (value: string) => {
  fireEvent.change(screen.getByPlaceholderText(/ar:\/\/<txId>/i), { target: { value } });
};

const countConfigWrites = () =>
  jest.mocked(fetchRuntime.fetch).mock.calls.filter(([url]) => String(url).endsWith('/admin/set-config')).length;

// New drafts are Worker-hosted: deploy with the page's token and the AI quick area's key.
const deployVerifiedCustomWorker = async ({
  sessionName,
  sessionInfo,
  openaiKey,
}: {
  sessionName: string;
  sessionInfo: string;
  openaiKey: string;
}) => {
  fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
    target: { value: sessionName },
  });
  fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_INFO), {
    target: { value: sessionInfo },
  });
  setCloudflareApiToken('cf-test-token');
  const openAiKeyInput = await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY);
  fireEvent.change(openAiKeyInput, { target: { value: openaiKey } });
  fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));
  await waitFor(
    () => {
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent('Worker deployed.');
    },
    { timeout: 8000 },
  );
  return openAiKeyInput;
};

const enableGeneralInfoLogging = () => {
  const previousLogging = window.CE_LOGGING;
  window.CE_LOGGING = {
    ...(previousLogging || {}),
    enabled: true,
    categories: {
      ...(previousLogging?.categories || {}),
      general: true,
    },
    levels: {
      ...(previousLogging?.levels || {}),
      log: false,
      info: true,
      debug: false,
      warn: false,
      error: false,
    },
  };
  return () => {
    if (previousLogging === undefined) {
      delete window.CE_LOGGING;
      return;
    }
    window.CE_LOGGING = previousLogging;
  };
};

const readWizardCache = () => JSON.parse(sessionStorage.getItem('ce:sessionWizardDraft:v1') || '{}');

// A Worker that deploys and keeps the config Create writes, for the Centralized picture tests.
const mockPictureSessionWorker = () => {
  const workerUrl = 'https://picture-session-worker.example.test';
  const written: { config: Record<string, unknown> | null } = { config: null };
  window.history.replaceState({}, '', '/new');
  fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], init: RequestInit = {}) => {
    const normalizedUrl = String(url);
    if (normalizedUrl.endsWith('/deploy')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          workerUrl,
          configVerified: true,
          writesSessionConfig: true,
          writesSessionSecrets: true,
        }),
      };
    }
    if (normalizedUrl.includes('/capabilities?')) return workerCapabilitiesReply();
    if (normalizedUrl.endsWith('/admin/set-config')) {
      written.config = JSON.parse(String(init.body || '{}')).config;
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (normalizedUrl.endsWith('/session-config')) {
      const { litCredentials: _privateLitDescriptor, ...publicConfig } = written.config || {};
      if (publicConfig.ai) publicConfig.ai = { models: fixtureRecord(publicConfig.ai).models };
      return { ok: true, status: 200, json: async () => ({ config: publicConfig }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  });
  return written;
};

describe('SessionWizard publish boundary rendering', () => {
  beforeEach(resetSessionWizardWorkerPanelTestState);

  it('keeps an initially invalid session mode profile fail-closed before publish side effects', async () => {
    const { arweaveClient } = jest.mocked(
      require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
    );
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    profile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    profile.results.visibility = 'private_admin';
    sessionStorage.setItem(
      'ce:sessionWizardDraft:v1',
      JSON.stringify({
        draft: {
          sessionName: 'Invalid profile session',
          slug: 'invalid-profile-session',
          sessionModeProfile: profile,
          storageProfile: { backend: 'arweave' },
        },
      }),
    );

    renderLoggedInSessionWizard();
    const publishButton = await getCreateButton();

    expect(publishButton).toBeDisabled();
    expect(screen.getByTestId('ce-setup-conflicts')).toBeInTheDocument();
    fireEvent.click(publishButton);
    expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();
    expect(arweaveClient.uploadDataToArweave).not.toHaveBeenCalled();
  });

  it('revalidates the live session mode profile after an asynchronous publish preflight', async () => {
    const { arweaveClient } = jest.mocked(
      require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
    );
    const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    sessionStorage.setItem(
      'ce:sessionWizardDraft:v1',
      JSON.stringify({
        draft: {
          sessionName: 'Live profile revalidation session',
          slug: 'live-profile-revalidation-session',
          sessionModeProfile: profile,
          storageProfile: { backend: 'arweave' },
        },
      }),
    );
    let publishStarted = false;
    let resolveDuplicateCheck: (value: boolean) => void = () => {};
    const duplicateCheck = new Promise<boolean>((resolve) => {
      resolveDuplicateCheck = resolve;
    });
    mockSessionExists.mockImplementation(async () => (publishStarted ? duplicateCheck : false));

    renderLoggedInSessionWizard();
    await deployVerifiedWorkerForCurrentDraft();
    const publishButton = await getCreateButton();
    setManualMetadataUri(`ar://${'a'.repeat(43)}`);
    await waitFor(() => expect(publishButton).not.toBeDisabled());

    publishStarted = true;
    fireEvent.click(publishButton);
    await waitFor(() => expect(mockSessionExists).toHaveBeenCalled());

    // A template imported mid-publish brings passkey-only sign-in, which the registry doesn't allow.
    const conflicting = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    conflicting.identity = { default: 'passkey', enabled: ['passkey'] };
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SETUP_TEMPLATE_IMPORT));
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.SETUP_TEMPLATE_PASTE), {
      target: {
        value: JSON.stringify({
          format: SESSION_TEMPLATE_FORMAT,
          sessionName: 'Live profile revalidation session',
          sessionModeProfile: conflicting,
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SETUP_TEMPLATE_IMPORT_APPLY));
    await act(async () => {
      resolveDuplicateCheck(false);
      await duplicateCheck;
    });

    expect(await screen.findByText(/Resolve this conflict first/i)).toBeInTheDocument();
    expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();
    expect(arweaveClient.uploadDataToArweave).not.toHaveBeenCalled();
  });

  it('keeps publish disabled and inert when metadata upload has no verified worker', async () => {
    const { arweaveClient } = jest.mocked(
      require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
    );

    renderLoggedInSessionWizard();

    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Blocked Publish Boundary Session' },
    });
    selectRegistryHosting();

    const publishButton = await getCreateButton();

    await waitFor(() => {
      expect(publishButton).toBeDisabled();
    });
    expect(screen.getByTestId('ce-setup-missing')).toHaveTextContent(MISSING_WORKER_MESSAGE);

    fireEvent.click(publishButton);

    expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();
    expect(arweaveClient.uploadDataToArweave).not.toHaveBeenCalled();
  });

  it('lets manual metadata satisfy publish readiness with a compatible worker', async () => {
    renderLoggedInSessionWizard();

    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Manual Metadata Publish Boundary Session' },
    });
    selectRegistryHosting();
    await deployVerifiedWorkerForCurrentDraft();

    const publishButton = await getCreateButton();
    await waitFor(() => {
      expect(publishButton).not.toBeDisabled();
    });

    expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();

    setManualMetadataUri(`ar://${'a'.repeat(43)}`);

    await waitFor(() => {
      expect(publishButton).not.toBeDisabled();
    });
    expect(screen.queryByTestId('ce-setup-missing')).not.toBeInTheDocument();
    expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();
  });

  it('keeps blank manual metadata blocked and inert without upload or registry execution', async () => {
    const { arweaveClient } = jest.mocked(
      require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
    );

    renderLoggedInSessionWizard();

    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Blank Manual Metadata Boundary Session' },
    });
    selectRegistryHosting();

    const publishButton = await getCreateButton();
    await waitFor(() => {
      expect(publishButton).toBeDisabled();
    });

    setManualMetadataUri('   ');

    await waitFor(() => {
      expect(publishButton).toBeDisabled();
    });
    expect(screen.getByTestId('ce-setup-missing')).toHaveTextContent(MISSING_WORKER_MESSAGE);

    fireEvent.click(publishButton);

    expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();
    expect(arweaveClient.uploadDataToArweave).not.toHaveBeenCalled();
  });

  it('renders parent-derived register progress during manual metadata publish', async () => {
    const manualMetadataUri = `ar://${'c'.repeat(43)}`;
    let resolveRegister: (value: Awaited<ReturnType<typeof mockRegisterSessionOnChain>>) => void = () => {};
    const registerPromise = new Promise<Awaited<ReturnType<typeof mockRegisterSessionOnChain>>>((resolve) => {
      resolveRegister = resolve;
    });
    mockRegisterSessionOnChain.mockImplementation(async () => registerPromise);

    renderLoggedInSessionWizard();

    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Manual Metadata Progress Boundary Session' },
    });
    selectRegistryHosting();
    await deployVerifiedWorkerForCurrentDraft();

    const publishButton = await getCreateButton();
    setManualMetadataUri(manualMetadataUri);

    await waitFor(() => {
      expect(publishButton).not.toBeDisabled();
    });

    fireEvent.click(publishButton);

    const progressCard = await screen.findByTestId('ce-wizard-publish-progress');
    expect(progressCard).toHaveTextContent('Register On-chain');
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuetext',
      expect.stringContaining('Register On-chain'),
    );
    expect(mockRegisterSessionOnChain).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRegister({ txs: [] });
      await registerPromise;
    });
    await waitFor(() => {
      expect(progressCard).toHaveTextContent('Done');
    });
    expect(publishButton).toBeDisabled();
  });

  it('ignores same-tick publish re-entry while registration is already in flight', async () => {
    const manualMetadataUri = `ar://${'e'.repeat(43)}`;
    let resolveRegister: (value: Awaited<ReturnType<typeof mockRegisterSessionOnChain>>) => void = () => {};
    const registerPromise = new Promise<Awaited<ReturnType<typeof mockRegisterSessionOnChain>>>((resolve) => {
      resolveRegister = resolve;
    });
    mockRegisterSessionOnChain.mockImplementation(async () => registerPromise);

    renderLoggedInSessionWizard();

    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Manual Metadata Reentry Boundary Session' },
    });
    selectRegistryHosting();
    await deployVerifiedWorkerForCurrentDraft();

    const publishButton = await getCreateButton();
    setManualMetadataUri(manualMetadataUri);

    await waitFor(() => {
      expect(publishButton).not.toBeDisabled();
    });

    fireEvent.click(publishButton);
    fireEvent.click(publishButton);

    await waitFor(() => {
      expect(mockRegisterSessionOnChain).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      resolveRegister({ txs: [] });
      await registerPromise;
    });
    await waitFor(() => {
      expect(screen.getByTestId('ce-wizard-publish-progress')).toHaveTextContent('Done');
    });
    expect(publishButton).toBeDisabled();
  });

  it('keeps stale legacy shared residue isolated from tab autosave after decentralized completion', async () => {
    const manualMetadataUri = `ar://${'f'.repeat(43)}`;
    let resolveRegister: (value: Awaited<ReturnType<typeof mockRegisterSessionOnChain>>) => void = () => {};
    const registerPromise = new Promise<Awaited<ReturnType<typeof mockRegisterSessionOnChain>>>((resolve) => {
      resolveRegister = resolve;
    });
    mockRegisterSessionOnChain.mockImplementation(async () => registerPromise);

    renderLoggedInSessionWizard();
    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Published Tab Session' },
    });
    selectRegistryHosting();
    await deployVerifiedWorkerForCurrentDraft();
    const publishButton = await getCreateButton();
    setManualMetadataUri(manualMetadataUri);
    await waitFor(() => {
      expect(readWizardCache().draft?.slug).toBe('published-tab-session');
      expect(publishButton).not.toBeDisabled();
    });
    const publishedSessionId = readWizardCache().sessionId;
    expect(publishedSessionId).toEqual(expect.any(String));

    fireEvent.click(publishButton);
    await waitFor(() => expect(mockRegisterSessionOnChain).toHaveBeenCalledTimes(1));
    const foreignDraft = {
      sessionId: '0x00112233445566778899aabbccddeeff',
      draft: { slug: 'foreign-tab-session', sessionName: 'Keep this foreign draft' },
    };
    localStorage.setItem('ce:sessionWizardDraft:v1', JSON.stringify(foreignDraft));

    await act(async () => {
      resolveRegister({ txs: [] });
      await registerPromise;
    });

    await waitFor(() => {
      expect(JSON.parse(localStorage.getItem('ce:sessionWizardDraft:v1') || '{}')).toEqual(foreignDraft);
      const nextTabDraft = readWizardCache();
      expect(nextTabDraft.sessionId).toEqual(expect.any(String));
      expect(nextTabDraft.sessionId).not.toBe(publishedSessionId);
    });

    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Next Tab Session' },
    });

    await waitFor(() => {
      const currentTabDraft = readWizardCache();
      expect(currentTabDraft.sessionId).toEqual(expect.any(String));
      expect(currentTabDraft.sessionId).not.toBe(publishedSessionId);
      expect(currentTabDraft.draft).toEqual(expect.objectContaining({ sessionName: 'Next Tab Session' }));
      expect(JSON.parse(localStorage.getItem('ce:sessionWizardDraft:v1') || '{}')).toEqual(foreignDraft);
    });
  });

  it('preserves pending SBT drafts when an invalid registry authorization profile blocks publication', async () => {
    const customRegistryProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
    customRegistryProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    customRegistryProfile.authorization = { mechanisms: [] };
    sessionStorage.setItem(
      'ce:sessionWizardDraft:v1',
      JSON.stringify({
        draft: {
          sessionModeProfile: customRegistryProfile,
          storageProfile: { backend: 'arweave' },
        },
      }),
    );
    renderLoggedInSessionWizard();
    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Deferred Group Registry Session' },
    });
    await createPendingFeaturedDraft();

    const publishButton = await getCreateButton();

    expect(publishButton).toBeDisabled();
    expect(screen.getByTestId('ce-setup-conflicts')).toHaveTextContent('On-chain sessions use SBTs for permissions.');
    expect(mockCreateSBT).not.toHaveBeenCalled();
    expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();
    expect(mockFetchSessionFromRegistry).not.toHaveBeenCalled();
    expect(readSessionWizardPendingSbtDraftsCache()).toEqual([
      expect.objectContaining({ predictedAddress: mockPendingSbtAddress }),
    ]);
    expect(sessionStorage.getItem('ce:sessionWizardPendingSbtDrafts:v1')).toBeNull();
  });

  it('blocks the actual worker-canonical publish action after secret, provider, or profile requirement edits', async () => {
    const originalFetch = global.fetch;
    const workerUrl = 'https://requirement-proof-worker.example.test';
    let persistedConfig: Record<string, unknown> | null = null;
    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], init: RequestInit = {}) => {
      const normalizedUrl = String(url);
      if (normalizedUrl.endsWith('/deploy')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            workerUrl,
            configVerified: true,
            writesSessionConfig: true,
            writesSessionSecrets: true,
          }),
        };
      }
      if (normalizedUrl.includes('/capabilities?')) return workerCapabilitiesReply();
      if (normalizedUrl.endsWith('/admin/set-config')) {
        persistedConfig = JSON.parse(String(init.body || '{}')).config;
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (normalizedUrl.endsWith('/session-config')) {
        const { litCredentials: _privateLitDescriptor, ...publicConfig } = persistedConfig || {};
        if (publicConfig.ai) publicConfig.ai = { models: fixtureRecord(publicConfig.ai).models };
        return { ok: true, status: 200, json: async () => ({ config: publicConfig }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, nonce: 'wizard-admin-nonce' }) };
    });

    try {
      renderLoggedInSessionWizard();
      const openAiKeyInput = await deployVerifiedCustomWorker({
        sessionName: 'Requirement Proof Session',
        sessionInfo: 'Verified custom worker requirement snapshot.',
        openaiKey: 'sk-remotely-verified',
      });
      const configWritesAfterDeploy = countConfigWrites();
      const publishButton = await getCreateButton();
      await waitFor(() => expect(publishButton).not.toBeDisabled());
      expect(screen.getByTestId('ce-setup-worker-ready')).toHaveTextContent(workerUrl);

      // A local secret edit un-verifies the Worker: Create now deploys again before publishing.
      fireEvent.change(openAiKeyInput, { target: { value: 'sk-locally-edited' } });
      await waitFor(() => expect(screen.queryByTestId('ce-setup-worker-ready')).not.toBeInTheDocument());
      expect(screen.getByTestId('ce-setup-summary-hosting')).toHaveTextContent('Worker deploys on Create');
      expect(countConfigWrites()).toBe(configWritesAfterDeploy);

      fireEvent.change(openAiKeyInput, { target: { value: 'sk-remotely-verified' } });
      await waitFor(() => expect(screen.getByTestId('ce-setup-worker-ready')).toBeInTheDocument());
      await waitFor(() => expect(publishButton).not.toBeDisabled());
      openSetupSection('ai');
      const providerSelect = screen.getByTestId('ce-setup-ai-provider');
      fireEvent.change(providerSelect, { target: { value: 'anthropic' } });
      await waitFor(() => expect(publishButton).toBeDisabled());

      fireEvent.change(providerSelect, { target: { value: 'openai' } });
      await waitFor(() => expect(publishButton).not.toBeDisabled());
      openSetupSection('access');
      const encryptionSelect = screen.getByTestId('ce-setup-encryption');
      fireEvent.change(encryptionSelect, { target: { value: 'lit' } });
      await waitFor(() => expect(encryptionSelect).toHaveValue('lit'));
      await waitFor(() => expect(publishButton).toBeDisabled());
      fireEvent.click(publishButton);

      expect(countConfigWrites()).toBe(configWritesAfterDeploy);
      expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('keeps a Centralized session’s uploaded picture, shrunk, in the config it creates, not in the draft', async () => {
    const originalFetch = global.fetch;
    const written = mockPictureSessionWorker();

    try {
      renderLoggedInSessionWizard();
      const imageBar = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_HEADER_INLINE_BAR);
      fireEvent.click(within(imageBar).getByRole('button', { name: 'Upload image' }));
      fireEvent.change(presentFixture(imageBar.querySelector('input[type="file"]')), {
        target: { files: [new File(['header'], 'header.png', { type: 'image/png' })] },
      });
      await waitFor(() =>
        expect(screen.getByRole('img', { name: 'Session header preview' })).toHaveAttribute('src', SHRUNK_HEADER),
      );
      await deployVerifiedCustomWorker({
        sessionName: 'Picture Session',
        sessionInfo: 'A session with an uploaded header picture.',
        openaiKey: 'sk-existing-worker',
      });
      // Checked before Create, which clears the saved draft.
      await waitFor(() => expect(readWizardCache().draft?.sessionName).toBe('Picture Session'));
      expect(sessionStorage.getItem('ce:sessionWizardDraft:v1')).not.toContain(SHRUNK_HEADER);
      const publishButton = await getCreateButton();
      await waitFor(() => expect(publishButton).not.toBeDisabled());
      fireEvent.click(publishButton);
      await waitFor(() => expect(publishButton).toHaveTextContent('Session created'), { timeout: 8000 });
      expect(presentFixture(written.config).sessionHeaderImg).toBe(SHRUNK_HEADER);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('keeps a typed image link when the file chooser is closed or a file is refused', async () => {
    const originalFetch = global.fetch;
    const written = mockPictureSessionWorker();
    const link = 'https://pictures.example.test/header.png';

    try {
      renderLoggedInSessionWizard();
      const imageBar = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_HEADER_INLINE_BAR);
      fireEvent.click(within(imageBar).getByRole('button', { name: 'URL' }));
      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_HEADER_URL), {
        target: { value: link },
      });
      fireEvent.click(within(imageBar).getByRole('button', { name: 'Upload image' }));
      // Some browsers report a closed chooser as a change with no file.
      fireEvent.change(presentFixture(imageBar.querySelector('input[type="file"]')), { target: { files: [] } });
      fireEvent.click(within(imageBar).getByRole('button', { name: 'Upload image' }));
      fireEvent.change(presentFixture(imageBar.querySelector('input[type="file"]')), {
        target: { files: [new File(['notes'], 'notes.txt', { type: 'text/plain' })] },
      });
      expect(within(imageBar).getByRole('button', { name: 'Upload image' })).toHaveAttribute('aria-pressed', 'false');
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_HEADER_URL)).toHaveValue(link);
      await deployVerifiedCustomWorker({
        sessionName: 'Linked Picture Session',
        sessionInfo: 'A session with a linked header picture.',
        openaiKey: 'sk-existing-worker',
      });
      const publishButton = await getCreateButton();
      await waitFor(() => expect(publishButton).not.toBeDisabled());
      fireEvent.click(publishButton);
      await waitFor(() => expect(publishButton).toHaveTextContent('Session created'), { timeout: 8000 });
      expect(presentFixture(written.config).sessionHeaderImg).toBe(link);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('locks a completed worker-canonical session against a second publish to the same worker', async () => {
    const originalFetch = global.fetch;
    const workerUrl = 'https://single-session-worker.example.test';
    let persistedConfig: Record<string, unknown> | null = null;
    window.history.replaceState({}, '', '/new');
    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], init: RequestInit = {}) => {
      const normalizedUrl = String(url);
      if (normalizedUrl.endsWith('/deploy')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            workerUrl,
            configVerified: true,
            writesSessionConfig: true,
            writesSessionSecrets: true,
          }),
        };
      }
      if (normalizedUrl.includes('/capabilities?')) return workerCapabilitiesReply();
      if (normalizedUrl.endsWith('/admin/set-config')) {
        persistedConfig = JSON.parse(String(init.body || '{}')).config;
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (normalizedUrl.endsWith('/session-config')) {
        const { litCredentials: _privateLitDescriptor, ...publicConfig } = persistedConfig || {};
        if (publicConfig.ai) publicConfig.ai = { models: fixtureRecord(publicConfig.ai).models };
        return { ok: true, status: 200, json: async () => ({ config: publicConfig }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    });

    try {
      const firstView = renderLoggedInSessionWizard();
      await deployVerifiedCustomWorker({
        sessionName: 'Single Worker Session',
        sessionInfo: 'One canonical session per worker.',
        openaiKey: 'sk-existing-worker',
      });
      const configWritesAfterDeploy = countConfigWrites();
      const publishButton = await getCreateButton();

      await waitFor(() => {
        expect(publishButton).not.toBeDisabled();
      });
      // A verified Worker replaces the token and deploy button with its ready line.
      expect(screen.getByTestId('ce-setup-worker-ready')).toHaveTextContent(workerUrl);
      expect(screen.queryByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER)).not.toBeInTheDocument();
      fireEvent.click(publishButton);

      await waitFor(
        () => {
          expect(countConfigWrites()).toBe(configWritesAfterDeploy + 1);
          expect(publishButton).toBeDisabled();
        },
        { timeout: 8000 },
      );
      expect(publishButton).toHaveTextContent('Session created');
      // Publication un-verifies the Worker; its deploy button returns but stays locked even with a token.
      setCloudflareApiToken('cf-test-token');
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER)).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Create another session' })).toBeInTheDocument();
      const publishedSessionId = presentFixture<Record<string, unknown>>(persistedConfig).sessionId;
      const expectedSettlement = {
        workerUrl,
        slug: 'single-worker-session',
        sessionId: publishedSessionId,
      };
      expect(readWizardCache()).toEqual({
        terminalWorkerSettlement: expect.objectContaining(expectedSettlement),
      });
      expect(
        JSON.parse(localStorage.getItem(getSessionWizardWorkerSettlementStorageKey(expectedSettlement)) || '{}'),
      ).toEqual(expect.objectContaining(expectedSettlement));

      fireEvent.click(publishButton);
      expect(countConfigWrites()).toBe(configWritesAfterDeploy + 1);

      firstView.unmount();
      renderLoggedInSessionWizard();
      const reloadedPublishButton = await getCreateButton();
      setCloudflareApiToken('cf-test-token');
      const reloadedDeployButton = await screen.findByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER);
      await waitFor(() => {
        expect(reloadedPublishButton).toBeDisabled();
        expect(reloadedDeployButton).toBeDisabled();
      });
      expect(reloadedPublishButton).toHaveTextContent('Session created');
      const restoredSessionUrl = `${window.location.origin}/session/single-worker-session?worker=${encodeURIComponent(workerUrl)}`;
      const restoredAdminUrl = `${window.location.origin}/admin?sessionId=${publishedSessionId}&sessionSlug=single-worker-session&worker=${encodeURIComponent(workerUrl)}`;
      expect(screen.getByRole('link', { name: restoredSessionUrl })).toHaveAttribute('href', restoredSessionUrl);
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_ADMIN_URL)).toHaveAttribute('href', restoredAdminUrl);
      // Where copying is refused, the admin URL is selected to copy by hand.
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: jest.fn().mockRejectedValue(new Error('denied')) },
        configurable: true,
      });
      const adminUrlRow = screen.getByTestId(E2E_TESTIDS.WIZARD_ADMIN_URL).parentElement;
      await act(async () => {
        fireEvent.click(within(presentFixture(adminUrlRow)).getByRole('button', { name: /Copy/ }));
      });
      expect(
        await screen.findByText("Copying isn't allowed here, so the admin URL is selected. Copy it yourself."),
      ).toBeInTheDocument();
      expect(presentFixture(window.getSelection()).toString()).toBe(restoredAdminUrl);
      fireEvent.click(reloadedPublishButton);
      expect(countConfigWrites()).toBe(configWritesAfterDeploy + 1);
      expect(readWizardCache()).toEqual({
        terminalWorkerSettlement: expect.objectContaining(expectedSettlement),
      });
      expect(screen.getByRole('button', { name: 'Create another session' })).toBeInTheDocument();
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('passes manual metadata through the register boundary with pinned register args', async () => {
    const manualMetadataUri = `ar://${'b'.repeat(43)}`;
    mockRegisterSessionOnChain.mockImplementation(async (args) => {
      const registerStart = { action: 'createSession', hash: '0xregister-start' };
      presentFixture(presentFixture(args).onTxHash)(registerStart, [registerStart]);
      return { txs: [{ action: 'createSession', hash: '0xregister-final' }] };
    });

    renderLoggedInSessionWizard();

    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Manual Metadata Register Boundary Session' },
    });
    selectRegistryHosting();
    await deployVerifiedWorkerForCurrentDraft();

    const publishButton = await getCreateButton();
    await waitFor(() => {
      expect(publishButton).not.toBeDisabled();
    });

    setManualMetadataUri(manualMetadataUri);

    await waitFor(() => {
      expect(publishButton).not.toBeDisabled();
    });

    fireEvent.click(publishButton);

    await waitFor(() => {
      expect(mockRegisterSessionOnChain).toHaveBeenCalledTimes(1);
    });
    const registerArgs = mockRegisterSessionOnChain.mock.calls[0][0];
    expect(Object.keys(presentFixture(registerArgs))).toEqual([
      'providerLike',
      'chainId',
      'registryAddress',
      'slug',
      'sessionId',
      'sessionChainId',
      'metadataURI',
      'encryptedMetadataURI',
      'gateSelections',
      'sessionFields',
      'gasLimitOverride',
      'gasPriceGwei',
      'maxFeePerGasGwei',
      'maxPriorityFeePerGasGwei',
      'onTxHash',
    ]);
    expect(registerArgs).toEqual(
      expect.objectContaining({
        providerLike: undefined,
        chainId: 11155420,
        registryAddress: expect.any(String),
        slug: 'manual-metadata-register-boundary-session',
        sessionId: expect.any(String),
        sessionChainId: 11155420,
        metadataURI: manualMetadataUri,
        encryptedMetadataURI: '',
        gateSelections: expect.objectContaining({
          default: expect.objectContaining({
            chainId: 11155420,
            mode: 'all',
            sbts: [],
          }),
        }),
        sessionFields: expect.any(Object),
        gasLimitOverride: '1200000',
        gasPriceGwei: '',
        maxFeePerGasGwei: '',
        maxPriorityFeePerGasGwei: '',
        onTxHash: expect.any(Function),
      }),
    );
  });

  it('passes uploaded metadata through the register boundary without custom deploy execution', async () => {
    const { arweaveClient } = jest.mocked(
      require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
    );
    const { getEffectiveArweaveKey } = jest.mocked(
      require('../../utilities/session/resourceKeys.js') as MockResourceKeys,
    );
    const uploadedTxId = 'd'.repeat(43);
    const uploadEvents: string[] = [];
    const restoreLogging = enableGeneralInfoLogging();
    const consoleInfoSpy = jest.spyOn(console, 'info').mockImplementation((...args) => {
      const message = args.find((arg) => typeof arg === 'string' && arg.includes('[arweave][ui]'));
      const payload: unknown = args.find((arg) => arg && typeof arg === 'object' && arg.requestId);
      if (message) {
        uploadEvents.push(`log:${message}:${(payload == null ? undefined : fixtureRecord(payload).requestId) || ''}`);
      }
    });
    arweaveClient.uploadDataToArweave.mockImplementation(async (_payload, format, uploadOptions = {}) => {
      uploadEvents.push(`upload:${format}:${fixtureRecord(uploadOptions).requestId || ''}`);
      return uploadedTxId;
    });
    let resolveRegister: (value: Awaited<ReturnType<typeof mockRegisterSessionOnChain>>) => void = () => {};
    const registerPromise = new Promise<Awaited<ReturnType<typeof mockRegisterSessionOnChain>>>((resolve) => {
      resolveRegister = resolve;
    });
    mockRegisterSessionOnChain.mockImplementation(async () => registerPromise);
    getEffectiveArweaveKey.mockResolvedValue({
      arweaveJwk: '{"kty":"ephemeral-test-key"}',
      source: 'memory',
    });
    try {
      renderLoggedInSessionWizard();

      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
        target: { value: 'Uploaded Metadata Register Boundary Session' },
      });
      selectRegistryHosting();
      await deployVerifiedWorkerForCurrentDraft();

      const publishButton = await getCreateButton();
      await waitFor(() => {
        expect(publishButton).not.toBeDisabled();
      });

      fireEvent.click(publishButton);

      await waitFor(() => {
        expect(arweaveClient.uploadDataToArweave).toHaveBeenCalledTimes(1);
      });
      await waitFor(() => {
        expect(mockRegisterSessionOnChain).toHaveBeenCalledTimes(1);
      });

      const [metadataPayload, uploadFormat, uploadOptions] = arweaveClient.uploadDataToArweave.mock.calls[0];
      expect(metadataPayload).toEqual(
        expect.objectContaining({
          sessionName: 'Uploaded Metadata Register Boundary Session',
          slug: 'uploaded-metadata-register-boundary-session',
        }),
      );
      expect(uploadFormat).toBe('json');
      expect(uploadOptions).toEqual(
        expect.objectContaining({
          requestId: expect.stringMatching(/^arw_meta_/),
          sessionSlug: 'uploaded-metadata-register-boundary-session',
          forceDirectArweaveUpload: true,
        }),
      );
      const metadataLogIndex = uploadEvents.indexOf(
        `log:[arweave][ui] metadata upload start:${readCacheFixture(uploadOptions, ['requestId'])}`,
      );
      const metadataUploadIndex = uploadEvents.indexOf(`upload:json:${readCacheFixture(uploadOptions, ['requestId'])}`);
      expect(metadataLogIndex).toBeGreaterThanOrEqual(0);
      expect(metadataUploadIndex).toBeGreaterThan(metadataLogIndex);

      const registerArgs = mockRegisterSessionOnChain.mock.calls[0][0];
      expect(registerArgs).toEqual(
        expect.objectContaining({
          slug: 'uploaded-metadata-register-boundary-session',
          metadataURI: `ar://${uploadedTxId}`,
          sessionFields: expect.any(Object),
        }),
      );
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_METADATA_URI)).toHaveTextContent(`ar://${uploadedTxId}`);
      await waitFor(() => {
        expect(readWizardCache().workerSecrets?.arweaveJwk).toBeUndefined();
      });
      await act(async () => {
        resolveRegister({ txs: [] });
        await registerPromise;
      });
    } finally {
      consoleInfoSpy.mockRestore();
      restoreLogging();
    }
  });

  it('uploads a session header before metadata with request-scoped logs', async () => {
    const { arweaveClient } = jest.mocked(
      require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
    );
    const { getEffectiveArweaveKey } = jest.mocked(
      require('../../utilities/session/resourceKeys.js') as MockResourceKeys,
    );
    const headerTxId = 'h'.repeat(43);
    const metadataTxId = 'm'.repeat(43);
    const uploadEvents: string[] = [];
    const restoreLogging = enableGeneralInfoLogging();
    const consoleInfoSpy = jest.spyOn(console, 'info').mockImplementation((...args) => {
      const message = args.find((arg) => typeof arg === 'string' && arg.includes('[arweave][ui]'));
      const payload: unknown = args.find((arg) => arg && typeof arg === 'object' && arg.requestId);
      if (message) {
        uploadEvents.push(`log:${message}:${(payload == null ? undefined : fixtureRecord(payload).requestId) || ''}`);
      }
    });
    arweaveClient.uploadDataToArweave.mockImplementation(async (_payload, format, uploadOptions = {}) => {
      uploadEvents.push(`upload:${format}:${fixtureRecord(uploadOptions).requestId || ''}`);
      return format === 'json' ? metadataTxId : headerTxId;
    });
    getEffectiveArweaveKey.mockResolvedValue({
      arweaveJwk: '{"kty":"ephemeral-header-test-key"}',
      source: 'memory',
    });
    mockRegisterSessionOnChain.mockResolvedValue({ txs: [] });

    try {
      const view = renderLoggedInSessionWizard();

      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
        target: { value: 'Header Upload Boundary Session' },
      });
      selectRegistryHosting();
      await deployVerifiedWorkerForCurrentDraft();
      const imageBar = screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_HEADER_INLINE_BAR);
      fireEvent.click(within(imageBar).getByRole('button', { name: 'Upload image' }));
      const fileInput = imageBar.querySelector('input[type="file"]');
      expect(fileInput).toBeTruthy();
      fireEvent.change(presentFixture(fileInput), {
        target: { files: [new File(['header-image'], 'header.png', { type: 'image/png' })] },
      });

      const publishButton = await getCreateButton();
      await waitFor(() => {
        expect(publishButton).not.toBeDisabled();
      });

      fireEvent.click(publishButton);

      await waitFor(() => {
        expect(arweaveClient.uploadDataToArweave).toHaveBeenCalledTimes(2);
      });
      await waitFor(() => {
        expect(mockRegisterSessionOnChain).toHaveBeenCalledTimes(1);
      });

      const [headerPayload, headerFormat, headerOptions] = arweaveClient.uploadDataToArweave.mock.calls[0];
      const [metadataPayload, metadataFormat, metadataOptions] = arweaveClient.uploadDataToArweave.mock.calls[1];
      expect(headerPayload).toEqual(expect.any(File));
      expect(headerFormat).toBe('png');
      expect(headerOptions).toEqual(
        expect.objectContaining({
          requestId: expect.stringMatching(/^arw_header_/),
          sessionSlug: 'header-upload-boundary-session',
        }),
      );
      expect(metadataPayload).toEqual(
        expect.objectContaining({
          sessionHeaderImg: `ar://${headerTxId}`,
          slug: 'header-upload-boundary-session',
        }),
      );
      expect(metadataFormat).toBe('json');
      expect(metadataOptions).toEqual(
        expect.objectContaining({
          requestId: expect.stringMatching(/^arw_meta_/),
          sessionSlug: 'header-upload-boundary-session',
        }),
      );
      const headerLogIndex = uploadEvents.indexOf(
        `log:[arweave][ui] header upload start:${readCacheFixture(headerOptions, ['requestId'])}`,
      );
      const headerUploadIndex = uploadEvents.indexOf(`upload:png:${readCacheFixture(headerOptions, ['requestId'])}`);
      const metadataUploadIndex = uploadEvents.indexOf(
        `upload:json:${readCacheFixture(metadataOptions, ['requestId'])}`,
      );
      expect(headerLogIndex).toBeGreaterThanOrEqual(0);
      expect(headerUploadIndex).toBeGreaterThan(headerLogIndex);
      expect(metadataUploadIndex).toBeGreaterThan(headerUploadIndex);
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_METADATA_URI)).toHaveTextContent(`ar://${metadataTxId}`);
      view.unmount();
    } finally {
      consoleInfoSpy.mockRestore();
      restoreLogging();
    }
  });

  it('blocks cached secret field gates before metadata upload', async () => {
    const { arweaveClient } = jest.mocked(
      require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
    );
    sessionStorage.setItem(
      'ce:sessionWizardDraft:v1',
      JSON.stringify({ encryptedFieldGates: { 'arweave.jwk': 'gate-1' } }),
    );

    renderLoggedInSessionWizard();

    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Secret Gate Boundary Session' },
    });
    selectRegistryHosting();
    await deployVerifiedWorkerForCurrentDraft();

    const publishButton = await getCreateButton();
    await waitFor(() => {
      expect(publishButton).not.toBeDisabled();
    });

    fireEvent.click(publishButton);

    await waitFor(() => {
      expect(
        screen.getByText(
          'Worker secret fields cannot be locked in public metadata: arweave.jwk. Store secrets in the Worker panel instead.',
        ),
      ).toBeInTheDocument();
    });
    expect(arweaveClient.uploadDataToArweave).not.toHaveBeenCalled();
    expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();
  });

  it('resets progress and keeps publish retryable after metadata upload failure', async () => {
    const { arweaveClient } = jest.mocked(
      require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
    );
    const { getEffectiveArweaveKey } = jest.mocked(
      require('../../utilities/session/resourceKeys.js') as MockResourceKeys,
    );
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    let rejectUpload: (reason?: unknown) => void = () => {};
    const uploadPromise = new Promise<
      Awaited<ReturnType<typeof import('../../utilities/arweave/arweaveClient').arweaveClient.uploadDataToArweave>>
    >((_, reject) => {
      rejectUpload = reject;
    });
    arweaveClient.uploadDataToArweave.mockReturnValue(uploadPromise);
    getEffectiveArweaveKey.mockResolvedValue({
      arweaveJwk: '{"kty":"ephemeral-failure-test-key"}',
      source: 'memory',
    });
    renderLoggedInSessionWizard();

    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
      target: { value: 'Upload Failure Boundary Session' },
    });
    selectRegistryHosting();
    await deployVerifiedWorkerForCurrentDraft();

    const publishButton = await getCreateButton();
    await waitFor(() => {
      expect(publishButton).not.toBeDisabled();
    });

    fireEvent.click(publishButton);

    expect(await screen.findByTestId('ce-wizard-publish-progress')).toHaveTextContent('Upload Arweave');

    await act(async () => {
      rejectUpload(new Error('Metadata upload failed upstream.'));
      try {
        await uploadPromise;
      } catch (err) {
        void err;
      }
    });

    await waitFor(() => {
      expect(screen.getByText('Metadata upload failed upstream.')).toBeInTheDocument();
    });

    expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ce-wizard-publish-progress')).not.toBeInTheDocument();
    expect(publishButton).not.toBeDisabled();
    consoleErrorSpy.mockRestore();
  });
});
