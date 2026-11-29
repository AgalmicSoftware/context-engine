import { fetchRuntime, presentFixture, fixtureString, type FetchFixture } from '../../utilities/web3/web3.testUtils';
import {
  E2E_TESTIDS,
  TEST_ADMIN_ADDRESS,
  act,
  buildMockSponsoredBundle,
  ethers,
  fireEvent,
  getSessionWizardPublishProgressPercent,
  mockDecryptWithPassword,
  mockRegisterSessionOnChain,
  mockSelectorSourceFactory,
  mockSelectorSourceStartBlock,
  renderLoggedInSessionWizard,
  renderSessionWizard,
  resetSessionWizardWorkerPanelTestState,
  resolveSessionWizardChipotleHookConfig,
  resolveSessionWizardWorkerBaseUrl,
  screen,
  selectRegistryHosting,
  setCloudflareApiToken,
  waitFor,
} from './SessionWizard.workerPanel.testUtils';

const createPublicWorkerVerificationResponder = () => {
  let publicConfig: Record<string, unknown> = {};

  return (normalizedUrl: string, options: RequestInit = {}) => {
    if (normalizedUrl.endsWith('/admin/set-config')) {
      const payload = JSON.parse(fixtureString(options.body || '{}'));
      publicConfig = payload.config || publicConfig;
      return { ok: true, json: async () => ({ ok: true }) };
    }
    if (normalizedUrl.includes('/session-config?slug=')) {
      const requestedSlug = new URL(normalizedUrl).searchParams.get('slug') || '';
      return {
        ok: true,
        json: async () => ({
          config: {
            ...publicConfig,
            slug: publicConfig.slug || requestedSlug,
          },
        }),
      };
    }
    return null;
  };
};

describe('SessionWizard worker panel rendering', () => {
  beforeEach(resetSessionWizardWorkerPanelTestState);

  it('redeems with the configured release after a hosted-bundle fetch failure', async () => {
    const originalFetch = global.fetch;
    const { WORKER_BUNDLE_URL, WORKER_RELEASE_MANIFEST_URL } =
      require('../../variables/publicDeploymentConfig.js') as typeof import('../../variables/publicDeploymentConfig') as typeof import('../../variables/publicDeploymentConfig') as typeof import('../../variables/publicDeploymentConfig');
    const { arweaveClient } = jest.mocked(
      jest.mocked(
        jest.mocked(
          require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
        ) as typeof import('../../utilities/arweave/arweaveClient'),
      ) as typeof import('../../utilities/arweave/arweaveClient'),
    );
    const workerAuth = jest.mocked(
      jest.mocked(
        jest.mocked(
          require('../../utilities/worker/workerAuth.js') as typeof import('../../utilities/worker/workerAuth'),
        ) as typeof import('../../utilities/worker/workerAuth'),
      ) as typeof import('../../utilities/worker/workerAuth'),
    );
    const originalUploadDataToArweave = arweaveClient.uploadDataToArweave.getMockImplementation();
    const originalRegisterSessionOnChain = mockRegisterSessionOnChain.getMockImplementation();
    const originalNormalizeWorkerUrl = workerAuth.normalizeWorkerUrl.getMockImplementation();
    let resolveSponsoredBundle: ((value: ReturnType<typeof buildMockSponsoredBundle>) => void) | undefined;
    const sponsoredBundleReady = new Promise<ReturnType<typeof buildMockSponsoredBundle>>((resolve) => {
      resolveSponsoredBundle = resolve;
    });

    mockRegisterSessionOnChain.mockResolvedValue({ txs: [] });
    arweaveClient.uploadDataToArweave.mockResolvedValue('a'.repeat(43));
    workerAuth.buildSignedBootstrapAdminAuth.mockClear();
    mockDecryptWithPassword.mockReturnValueOnce(sponsoredBundleReady);
    workerAuth.normalizeWorkerUrl.mockImplementation((value = '') => String(value || '').trim());
    const respondToPublicWorkerVerification = createPublicWorkerVerificationResponder();

    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], options: RequestInit = {}) => {
      const normalizedUrl = String(url);
      if (normalizedUrl.endsWith('/deploy')) {
        const payload = JSON.parse(fixtureString(options.body));
        expect(payload.bundleUrl).toBe(WORKER_BUNDLE_URL);
        expect(payload.bundleText).toBeUndefined();
        return {
          ok: false,
          status: 502,
          json: async () => ({ error: 'Failed to fetch bundle (404).' }),
        };
      }
      if (normalizedUrl.endsWith('/sponsored/redeem-deploy')) {
        const payload = JSON.parse(fixtureString(options.body));
        // Sponsors running code older than 0.6.8 deploy the release a grant names.
        expect(payload.deployPayload.bundleUrl).toBe(WORKER_BUNDLE_URL);
        expect(payload.deployPayload.bundleManifestUrl).toBe(WORKER_RELEASE_MANIFEST_URL);
        expect(payload.deployPayload.bundleText).toBeUndefined();
        return {
          ok: true,
          json: async () => ({
            ok: true,
            workerUrl: 'https://sponsored-deployed.example.test',
            writesSessionConfig: true,
            writesSessionSecrets: false,
          }),
        };
      }
      if (normalizedUrl.endsWith('/auth/nonce')) {
        return { ok: true, json: async () => ({ nonce: 'wizard-admin-nonce' }) };
      }
      const publicVerificationResponse = respondToPublicWorkerVerification(normalizedUrl, options);
      if (publicVerificationResponse) return publicVerificationResponse;
      if (normalizedUrl.endsWith('/admin/set-config') || normalizedUrl.endsWith('/admin/set-secrets')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    });

    try {
      window.history.replaceState({}, '', '/session/new?sponsored=sponsor-tx-id');
      sessionStorage.setItem(
        'ce:sessionWizardDraft:v1',
        JSON.stringify({
          draft: {
            networkChainId: 84532,
            blockLimits: {
              start: mockSelectorSourceStartBlock,
              end: null,
            },
            contracts: {
              sbtFactory: {
                address: mockSelectorSourceFactory,
                chainId: 84532,
              },
            },
            __registry: {
              chainId: 84532,
              registryChainId: 84532,
            },
          },
        }),
      );
      renderLoggedInSessionWizard({
        initialSponsoredBundleId: 'sponsor-tx-id',
        initialSponsoredBundleKey: 'sponsor-secret',
      });

      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
        target: { value: 'Sponsored Publish Retry Session' },
      });

      // Metadata goes to Arweave and the session registers on-chain: the registry path.
      selectRegistryHosting();

      setCloudflareApiToken('cf-test-token');
      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-sponsored-normal-failure' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_ARWEAVE_JWK), {
        target: { value: '{"kty":"RSA","n":"sponsored-normal-failure"}' },
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent(
            'Failed to fetch bundle (404).',
          );
        },
        { timeout: 8000 },
      );
      expect(screen.getByTestId(E2E_TESTIDS.WIZARD_BUNDLE_FILE_INPUT)).toBeInTheDocument();

      await act(async () => {
        presentFixture<(value: ReturnType<typeof buildMockSponsoredBundle>) => void>(resolveSponsoredBundle)(
          buildMockSponsoredBundle(),
        );
        await sponsoredBundleReady;
      });

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SPONSORED_STATUS)).toHaveTextContent(
            'Sponsored resources applied: OpenAI key, Arweave wallet, faucet funding, Lit API key, deploy access.',
          );
        },
        { timeout: 8000 },
      );

      const publishButton = await screen.findByTestId(E2E_TESTIDS.WIZARD_PUBLISH);
      await waitFor(
        () => {
          expect(publishButton).not.toBeDisabled();
        },
        { timeout: 8000 },
      );
      // The grant deploys the sponsoring Worker's release, so publish offers no bundle fallback.
      expect(screen.queryByTestId(E2E_TESTIDS.WIZARD_BUNDLE_URL_OVERRIDE)).not.toBeInTheDocument();
      expect(screen.queryByText('Worker bundle fallback (optional)')).not.toBeInTheDocument();

      fireEvent.click(publishButton);

      await waitFor(
        () => {
          expect(
            jest
              .mocked(fetchRuntime.fetch)
              .mock.calls.some(([url]) => String(url).endsWith('/sponsored/redeem-deploy')),
          ).toBe(true);
        },
        { timeout: 8000 },
      );
      expect(
        jest
          .mocked(fetchRuntime.fetch)
          .mock.calls.some(([url]) => String(url).includes('/worker/sessionCorsWorker.bundle.js')),
      ).toBe(false);
      await waitFor(
        () => {
          expect(arweaveClient.uploadDataToArweave).toHaveBeenCalled();
        },
        { timeout: 8000 },
      );
      expect(arweaveClient.uploadDataToArweave).toHaveBeenCalledWith(
        expect.anything(),
        'json',
        expect.objectContaining({
          forceDirectArweaveUpload: true,
          arweaveJwk: '{"kty":"RSA","n":"sponsored"}',
        }),
      );
      expect(workerAuth.buildSignedBootstrapAdminAuth).not.toHaveBeenCalled();
      expect(screen.queryByText('Upload a worker bundle file before deploy.')).not.toBeInTheDocument();
    } finally {
      global.fetch = originalFetch;
      if (originalUploadDataToArweave) {
        arweaveClient.uploadDataToArweave.mockImplementation(originalUploadDataToArweave);
      } else {
        arweaveClient.uploadDataToArweave.mockReset();
      }
      if (originalRegisterSessionOnChain) {
        mockRegisterSessionOnChain.mockImplementation(originalRegisterSessionOnChain);
      } else {
        mockRegisterSessionOnChain.mockReset();
      }
      workerAuth.normalizeWorkerUrl.mockImplementation(presentFixture(originalNormalizeWorkerUrl));
    }
  });

  it('sends the configured release, not an uploaded file, with a sponsored retry', async () => {
    const originalFetch = global.fetch;
    const { WORKER_BUNDLE_URL } =
      require('../../variables/publicDeploymentConfig.js') as typeof import('../../variables/publicDeploymentConfig') as typeof import('../../variables/publicDeploymentConfig') as typeof import('../../variables/publicDeploymentConfig');
    const { arweaveClient } = jest.mocked(
      jest.mocked(
        jest.mocked(
          require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
        ) as typeof import('../../utilities/arweave/arweaveClient'),
      ) as typeof import('../../utilities/arweave/arweaveClient'),
    );
    const workerAuth = jest.mocked(
      jest.mocked(
        jest.mocked(
          require('../../utilities/worker/workerAuth.js') as typeof import('../../utilities/worker/workerAuth'),
        ) as typeof import('../../utilities/worker/workerAuth'),
      ) as typeof import('../../utilities/worker/workerAuth'),
    );
    const originalUploadDataToArweave = arweaveClient.uploadDataToArweave.getMockImplementation();
    const originalRegisterSessionOnChain = mockRegisterSessionOnChain.getMockImplementation();
    const originalNormalizeWorkerUrl = workerAuth.normalizeWorkerUrl.getMockImplementation();
    const bundleFile = {
      name: 'sessionCorsWorker.bundle.js',
      type: 'text/javascript',
      text: async () => 'export default { async fetch() { return new Response("publish-ok"); } };',
    };
    let resolveSponsoredBundle: ((value: ReturnType<typeof buildMockSponsoredBundle>) => void) | undefined;
    const sponsoredBundleReady = new Promise<ReturnType<typeof buildMockSponsoredBundle>>((resolve) => {
      resolveSponsoredBundle = resolve;
    });

    mockRegisterSessionOnChain.mockResolvedValue({ txs: [] });
    arweaveClient.uploadDataToArweave.mockResolvedValue('a'.repeat(43));
    workerAuth.buildSignedBootstrapAdminAuth.mockClear();
    mockDecryptWithPassword.mockReturnValueOnce(sponsoredBundleReady);
    workerAuth.normalizeWorkerUrl.mockImplementation((value = '') => String(value || '').trim());
    const respondToPublicWorkerVerification = createPublicWorkerVerificationResponder();

    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], options: RequestInit = {}) => {
      const normalizedUrl = String(url);
      if (normalizedUrl.endsWith('/deploy')) {
        const payload = JSON.parse(fixtureString(options.body));
        expect(payload.bundleUrl).toBe(WORKER_BUNDLE_URL);
        expect(payload.bundleText).toBeUndefined();
        return {
          ok: false,
          status: 502,
          json: async () => ({ error: 'Failed to fetch bundle (404).' }),
        };
      }
      if (normalizedUrl.endsWith('/sponsored/redeem-deploy')) {
        const payload = JSON.parse(fixtureString(options.body));
        expect(payload.deployPayload.bundleUrl).toBe(WORKER_BUNDLE_URL);
        expect(payload.deployPayload.bundleText).toBeUndefined();
        expect(payload.deployPayload.bundleSha256).toBeUndefined();
        return {
          ok: true,
          json: async () => ({
            ok: true,
            workerUrl: 'https://sponsored-file-deployed.example.test',
            writesSessionConfig: true,
            writesSessionSecrets: false,
          }),
        };
      }
      if (normalizedUrl.endsWith('/auth/nonce')) {
        return { ok: true, json: async () => ({ nonce: 'wizard-admin-nonce' }) };
      }
      const publicVerificationResponse = respondToPublicWorkerVerification(normalizedUrl, options);
      if (publicVerificationResponse) return publicVerificationResponse;
      if (normalizedUrl.endsWith('/admin/set-config') || normalizedUrl.endsWith('/admin/set-secrets')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    });

    try {
      window.history.replaceState({}, '', '/session/new?sponsored=sponsor-tx-id');
      sessionStorage.setItem(
        'ce:sessionWizardDraft:v1',
        JSON.stringify({
          draft: {
            networkChainId: 84532,
            blockLimits: {
              start: mockSelectorSourceStartBlock,
              end: null,
            },
            contracts: {
              sbtFactory: {
                address: mockSelectorSourceFactory,
                chainId: 84532,
              },
            },
            __registry: {
              chainId: 84532,
              registryChainId: 84532,
            },
          },
        }),
      );
      renderLoggedInSessionWizard({
        initialSponsoredBundleId: 'sponsor-tx-id',
        initialSponsoredBundleKey: 'sponsor-secret',
      });

      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
        target: { value: 'Sponsored Publish Bundle File Retry' },
      });

      // Metadata goes to Arweave and the session registers on-chain: the registry path.
      selectRegistryHosting();

      setCloudflareApiToken('cf-test-token');
      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-sponsored-file-retry' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_ARWEAVE_JWK), {
        target: { value: '{"kty":"RSA","n":"sponsored-file-retry"}' },
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent(
            'Failed to fetch bundle (404).',
          );
        },
        { timeout: 8000 },
      );
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_BUNDLE_FILE_INPUT), {
        target: { files: [bundleFile] },
      });

      await act(async () => {
        presentFixture<(value: ReturnType<typeof buildMockSponsoredBundle>) => void>(resolveSponsoredBundle)(
          buildMockSponsoredBundle(),
        );
        await sponsoredBundleReady;
      });

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SPONSORED_STATUS)).toHaveTextContent(
            'Sponsored resources applied: OpenAI key, Arweave wallet, faucet funding, Lit API key, deploy access.',
          );
        },
        { timeout: 8000 },
      );

      const publishButton = await screen.findByTestId(E2E_TESTIDS.WIZARD_PUBLISH);
      await waitFor(
        () => {
          expect(publishButton).not.toBeDisabled();
        },
        { timeout: 8000 },
      );
      fireEvent.click(publishButton);

      await waitFor(
        () => {
          expect(
            jest
              .mocked(fetchRuntime.fetch)
              .mock.calls.some(([url]) => String(url).endsWith('/sponsored/redeem-deploy')),
          ).toBe(true);
        },
        { timeout: 8000 },
      );
      await waitFor(
        () => {
          expect(arweaveClient.uploadDataToArweave).toHaveBeenCalled();
        },
        { timeout: 8000 },
      );
      expect(workerAuth.buildSignedBootstrapAdminAuth).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
      if (originalUploadDataToArweave) {
        arweaveClient.uploadDataToArweave.mockImplementation(originalUploadDataToArweave);
      } else {
        arweaveClient.uploadDataToArweave.mockReset();
      }
      if (originalRegisterSessionOnChain) {
        mockRegisterSessionOnChain.mockImplementation(originalRegisterSessionOnChain);
      } else {
        mockRegisterSessionOnChain.mockReset();
      }
      workerAuth.normalizeWorkerUrl.mockImplementation(presentFixture(originalNormalizeWorkerUrl));
    }
  });

  it('sends the configured release, not a manual URL override, with a sponsored retry', async () => {
    const originalFetch = global.fetch;
    const { WORKER_BUNDLE_URL } =
      require('../../variables/publicDeploymentConfig.js') as typeof import('../../variables/publicDeploymentConfig') as typeof import('../../variables/publicDeploymentConfig') as typeof import('../../variables/publicDeploymentConfig');
    const { arweaveClient } = jest.mocked(
      jest.mocked(
        jest.mocked(
          require('../../utilities/arweave/arweaveClient.js') as typeof import('../../utilities/arweave/arweaveClient'),
        ) as typeof import('../../utilities/arweave/arweaveClient'),
      ) as typeof import('../../utilities/arweave/arweaveClient'),
    );
    const workerAuth = jest.mocked(
      jest.mocked(
        jest.mocked(
          require('../../utilities/worker/workerAuth.js') as typeof import('../../utilities/worker/workerAuth'),
        ) as typeof import('../../utilities/worker/workerAuth'),
      ) as typeof import('../../utilities/worker/workerAuth'),
    );
    const originalUploadDataToArweave = arweaveClient.uploadDataToArweave.getMockImplementation();
    const originalRegisterSessionOnChain = mockRegisterSessionOnChain.getMockImplementation();
    const originalNormalizeWorkerUrl = workerAuth.normalizeWorkerUrl.getMockImplementation();
    const manualBundleUrl = 'https://assets.example.test/sponsored-sessionCorsWorker.bundle.js';
    let resolveSponsoredBundle: ((value: ReturnType<typeof buildMockSponsoredBundle>) => void) | undefined;
    const sponsoredBundleReady = new Promise<ReturnType<typeof buildMockSponsoredBundle>>((resolve) => {
      resolveSponsoredBundle = resolve;
    });

    mockRegisterSessionOnChain.mockResolvedValue({ txs: [] });
    arweaveClient.uploadDataToArweave.mockResolvedValue('a'.repeat(43));
    workerAuth.buildSignedBootstrapAdminAuth.mockClear();
    mockDecryptWithPassword.mockReturnValueOnce(sponsoredBundleReady);
    workerAuth.normalizeWorkerUrl.mockImplementation((value = '') => String(value || '').trim());
    const respondToPublicWorkerVerification = createPublicWorkerVerificationResponder();

    fetchRuntime.fetch = jest.fn(async (url: Parameters<FetchFixture>[0], options: RequestInit = {}) => {
      const normalizedUrl = String(url);
      if (normalizedUrl.endsWith('/deploy')) {
        const payload = JSON.parse(fixtureString(options.body));
        expect(payload.bundleUrl).toBe(WORKER_BUNDLE_URL);
        expect(payload.bundleText).toBeUndefined();
        return {
          ok: false,
          status: 502,
          json: async () => ({ error: 'Failed to fetch bundle (404).' }),
        };
      }
      if (normalizedUrl.endsWith('/sponsored/redeem-deploy')) {
        const payload = JSON.parse(fixtureString(options.body));
        expect(payload.deployPayload.bundleUrl).toBe(WORKER_BUNDLE_URL);
        expect(payload.deployPayload.bundleUrl).not.toBe(manualBundleUrl);
        expect(payload.deployPayload.bundleText).toBeUndefined();
        return {
          ok: true,
          json: async () => ({
            ok: true,
            workerUrl: 'https://sponsored-deployed.example.test',
            writesSessionConfig: true,
            writesSessionSecrets: false,
          }),
        };
      }
      if (normalizedUrl.endsWith('/auth/nonce')) {
        return { ok: true, json: async () => ({ nonce: 'wizard-admin-nonce' }) };
      }
      const publicVerificationResponse = respondToPublicWorkerVerification(normalizedUrl, options);
      if (publicVerificationResponse) return publicVerificationResponse;
      if (normalizedUrl.endsWith('/admin/set-config') || normalizedUrl.endsWith('/admin/set-secrets')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    });

    try {
      window.history.replaceState({}, '', '/session/new?sponsored=sponsor-tx-id');
      sessionStorage.setItem(
        'ce:sessionWizardDraft:v1',
        JSON.stringify({
          draft: {
            networkChainId: 84532,
            blockLimits: {
              start: mockSelectorSourceStartBlock,
              end: null,
            },
            contracts: {
              sbtFactory: {
                address: mockSelectorSourceFactory,
                chainId: 84532,
              },
            },
            __registry: {
              chainId: 84532,
              registryChainId: 84532,
            },
          },
        }),
      );
      renderLoggedInSessionWizard({
        initialSponsoredBundleId: 'sponsor-tx-id',
        initialSponsoredBundleKey: 'sponsor-secret',
      });

      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), {
        target: { value: 'Sponsored Publish Manual URL Retry' },
      });

      // Metadata goes to Arweave and the session registers on-chain: the registry path.
      selectRegistryHosting();

      setCloudflareApiToken('cf-test-token');
      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-sponsored-url-retry' },
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_ARWEAVE_JWK), {
        target: { value: '{"kty":"RSA","n":"sponsored-url-retry"}' },
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent(
            'Failed to fetch bundle (404).',
          );
        },
        { timeout: 8000 },
      );
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_BUNDLE_URL_OVERRIDE), {
        target: { value: manualBundleUrl },
      });

      await act(async () => {
        presentFixture<(value: ReturnType<typeof buildMockSponsoredBundle>) => void>(resolveSponsoredBundle)(
          buildMockSponsoredBundle(),
        );
        await sponsoredBundleReady;
      });

      await waitFor(
        () => {
          expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SPONSORED_STATUS)).toHaveTextContent(
            'Sponsored resources applied: OpenAI key, Arweave wallet, faucet funding, Lit API key, deploy access.',
          );
        },
        { timeout: 8000 },
      );

      const publishButton = await screen.findByTestId(E2E_TESTIDS.WIZARD_PUBLISH);
      await waitFor(
        () => {
          expect(publishButton).not.toBeDisabled();
        },
        { timeout: 8000 },
      );
      fireEvent.click(publishButton);

      await waitFor(
        () => {
          expect(
            jest
              .mocked(fetchRuntime.fetch)
              .mock.calls.some(([url]) => String(url).endsWith('/sponsored/redeem-deploy')),
          ).toBe(true);
        },
        { timeout: 8000 },
      );
      await waitFor(
        () => {
          expect(arweaveClient.uploadDataToArweave).toHaveBeenCalled();
        },
        { timeout: 8000 },
      );
      expect(workerAuth.buildSignedBootstrapAdminAuth).not.toHaveBeenCalled();
      expect(screen.queryByTestId(E2E_TESTIDS.WIZARD_BUNDLE_URL_OVERRIDE)).not.toBeInTheDocument();
    } finally {
      global.fetch = originalFetch;
      if (originalUploadDataToArweave) {
        arweaveClient.uploadDataToArweave.mockImplementation(originalUploadDataToArweave);
      } else {
        arweaveClient.uploadDataToArweave.mockReset();
      }
      if (originalRegisterSessionOnChain) {
        mockRegisterSessionOnChain.mockImplementation(originalRegisterSessionOnChain);
      } else {
        mockRegisterSessionOnChain.mockReset();
      }
      workerAuth.normalizeWorkerUrl.mockImplementation(presentFixture(originalNormalizeWorkerUrl));
    }
  });
});
