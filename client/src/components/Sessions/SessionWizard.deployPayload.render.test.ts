import {
  fetchRuntime,
  partialEthers,
  presentFixture,
  fixtureString,
  type FetchFixture,
  type WalletRequest,
} from '../../utilities/web3/web3.testUtils';
import {
  E2E_TESTIDS,
  TEST_ADMIN_ADDRESS,
  ethers,
  fireEvent,
  openSetupSection,
  renderLoggedInSessionWizard,
  resetSessionWizardWorkerPanelTestState,
  screen,
  setCloudflareApiToken,
  waitFor,
} from './SessionWizard.workerPanel.testUtils';

describe('SessionWizard deploy payload rendering', () => {
  beforeEach(resetSessionWizardWorkerPanelTestState);

  it('preserves a restored anonymous IP zero limit when the cached draft only has wallet limits', async () => {
    sessionStorage.setItem(
      'ce:sessionWizardDraft:v1',
      JSON.stringify({
        draft: {
          sessionName: 'Restored Limit Session',
          slug: 'restored-limit-session',
          limits: { perWalletPerDay: 5 },
        },
        workerLimitPerWallet: '5',
        workerLimitPerAnonymousIp: '0',
      }),
    );

    renderLoggedInSessionWizard();
    openSetupSection('hosting');

    expect(await screen.findByLabelText('Authenticated requests per wallet per day')).toHaveValue(5);
    expect(screen.getByLabelText('Anonymous requests per IP per day')).toHaveValue(0);
  });

  it('ignores a stale cached Cloudflare account id in the deploy-helper payload', async () => {
    const originalFetch = global.fetch;
    const workerAuth = jest.mocked(
      require('../../utilities/worker/workerAuth.js') as typeof import('../../utilities/worker/workerAuth'),
    );
    const originalNormalizeWorkerUrl = workerAuth.normalizeWorkerUrl.getMockImplementation();
    const web3ProviderSpy = jest.spyOn(partialEthers(ethers).providers, 'Web3Provider').mockImplementation(() => ({
      getSigner: () => ({
        getAddress: jest.fn().mockResolvedValue(TEST_ADMIN_ADDRESS),
        signMessage: jest.fn().mockResolvedValue('0xsigned-admin-request'),
      }),
    }));
    const verifyMessageSpy = jest.spyOn(ethers.utils, 'verifyMessage').mockReturnValue(TEST_ADMIN_ADDRESS);
    sessionStorage.setItem(
      'ce:sessionWizardDraft:v1',
      JSON.stringify({
        deployForm: {
          accountId: 'cf-account-1',
        },
      }),
    );
    workerAuth.normalizeWorkerUrl.mockImplementation((value = '') => {
      const trimmed = String(value || '').trim();
      return trimmed || 'https://deploy-helper.example.test';
    });
    const fetchMock: jest.MockedFunction<FetchFixture> = jest.fn(async (url) => {
      const normalizedUrl = String(url);
      if (normalizedUrl.endsWith('/deploy')) {
        return {
          ok: true,
          json: async () => ({
            ok: true,
            workerUrl: 'https://deployed.example.test',
            writesSessionConfig: true,
            writesSessionSecrets: false,
          }),
        };
      }
      if (normalizedUrl.endsWith('/auth/nonce')) {
        return { ok: true, json: async () => ({ nonce: 'wizard-admin-nonce' }) };
      }
      if (normalizedUrl.endsWith('/admin/set-secrets')) {
        return { ok: true, json: async () => ({ ok: true }) };
      }
      return { ok: true, json: async () => ({ ok: true }) };
    });

    fetchRuntime.fetch = fetchMock;

    try {
      renderLoggedInSessionWizard({
        provider: {
          request: jest.fn(async ({ method }: WalletRequest) =>
            method === 'eth_accounts' ? [TEST_ADMIN_ADDRESS] : [],
          ),
        },
        toggleLoginModal: jest.fn(),
      });

      const sessionNameInput = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      fireEvent.change(sessionNameInput, {
        target: { value: 'Deploy Account Id Session' },
      });
      expect(await screen.findByTestId(E2E_TESTIDS.WIZARD_SLUG)).toHaveTextContent(
        '/session/deploy-account-id-session',
      );

      setCloudflareApiToken('cf-test-token');
      fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), {
        target: { value: 'sk-latest' },
      });

      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      let deployCall: Parameters<FetchFixture> | undefined;
      await waitFor(() => {
        deployCall = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/deploy'));
        expect(deployCall).toBeTruthy();
      });

      const deployPayload = JSON.parse(
        fixtureString(presentFixture(presentFixture<Parameters<FetchFixture>>(deployCall)[1]).body),
      );
      expect(deployPayload.accountId).toBeUndefined();
      expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/account'))).toBe(false);
    } finally {
      global.fetch = originalFetch;
      workerAuth.normalizeWorkerUrl.mockImplementation(presentFixture(originalNormalizeWorkerUrl));
      web3ProviderSpy.mockRestore();
      verifyMessageSpy.mockRestore();
    }
  });
});
