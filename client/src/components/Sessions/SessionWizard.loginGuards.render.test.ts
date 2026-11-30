import {
  fetchRuntime,
  presentFixture,
  type FetchFixture,
  type WalletRequest,
} from '../../utilities/web3/web3.testUtils';
import {
  E2E_TESTIDS,
  TEST_ADMIN_ADDRESS,
  deployVerifiedWorkerForCurrentDraft,
  fireEvent,
  mockRegisterSessionOnChain,
  rerenderSessionWizard,
  renderSessionWizard,
  resetSessionWizardWorkerPanelTestState,
  screen,
  selectRegistryHosting,
  setCloudflareApiToken,
  waitFor,
} from './SessionWizard.workerPanel.testUtils';

describe('SessionWizard login guard rendering', () => {
  beforeEach(resetSessionWizardWorkerPanelTestState);

  it('prompts for login instead of attempting publish when publish is available but no wallet is connected', async () => {
    const { cryptoUtils } = jest.mocked(
      require('../../utilities/crypto/cryptography.js') as typeof import('../../utilities/crypto/cryptography'),
    );
    const originalGetProvider = cryptoUtils._getProvider.getMockImplementation();
    const providerRequest = jest.fn(async ({ method }: WalletRequest) => {
      if (method === 'eth_accounts') return [];
      if (method === 'eth_chainId') return '0x14a34';
      if (method === 'net_version') return '84532';
      if (method === 'eth_requestAccounts') {
        throw new Error('publish should open the login modal instead of requesting wallet accounts');
      }
      return [];
    });
    cryptoUtils._getProvider.mockImplementation(() => ({
      request: providerRequest,
    }));
    const toggleLoginModal = jest.fn();
    try {
      const view = renderSessionWizard({
        account: TEST_ADMIN_ADDRESS,
        loginComplete: true,
        toggleLoginModal,
      });

      const sessionNameInput = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      fireEvent.change(sessionNameInput, {
        target: { value: 'Login Required Publish Session' },
      });
      selectRegistryHosting();
      await deployVerifiedWorkerForCurrentDraft();
      rerenderSessionWizard(view, {
        account: '',
        loginComplete: false,
        toggleLoginModal,
      });

      fireEvent.change(screen.getByPlaceholderText(/ar:\/\/<txId>/i), {
        target: { value: 'ar://'.concat('a'.repeat(43)) },
      });

      const publishButton = await screen.findByTestId(E2E_TESTIDS.WIZARD_PUBLISH);
      await waitFor(() => {
        expect(publishButton).not.toBeDisabled();
      });

      fireEvent.click(publishButton);

      // Create asks for sign-in first and resumes only once login completes.
      await waitFor(() => {
        expect(toggleLoginModal).toHaveBeenCalledWith(true);
        expect(screen.getByTestId('ce-setup-create-stage')).toHaveTextContent(
          'Confirm with your passkey to create the session',
        );
      });
      expect(providerRequest.mock.calls.map(([payload]) => payload?.method)).not.toContain('eth_requestAccounts');
      expect(mockRegisterSessionOnChain).not.toHaveBeenCalled();
    } finally {
      cryptoUtils._getProvider.mockImplementation(presentFixture(originalGetProvider));
    }
  });

  it('prompts for login before direct worker deploy starts when no wallet session is active', async () => {
    const toggleLoginModal = jest.fn();
    const originalFetch = global.fetch;
    const fetchMock: jest.MockedFunction<FetchFixture> = jest.fn(async () => ({
      ok: true,
      json: async () => ({ ok: true }),
    }));
    fetchRuntime.fetch = fetchMock;

    try {
      renderSessionWizard({
        account: '',
        loginComplete: false,
        toggleLoginModal,
      });

      const sessionNameInput = await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      fireEvent.change(sessionNameInput, {
        target: { value: 'Login Before Deploy Session' },
      });
      expect(await screen.findByTestId(E2E_TESTIDS.WIZARD_SLUG)).toHaveTextContent(
        '/session/login-before-deploy-session',
      );

      setCloudflareApiToken('cf-test-token');
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_WORKER));

      await waitFor(() => {
        expect(toggleLoginModal).toHaveBeenCalledWith(true);
        expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent(
          'Connect your wallet to set the admin address.',
        );
      });
      expect(fetchMock.mock.calls.find(([url]) => String(url).endsWith('/deploy'))).toBeUndefined();
    } finally {
      global.fetch = originalFetch;
    }
  });
});
