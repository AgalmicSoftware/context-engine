import { fetchRuntime, presentFixture, fixtureRecord, type FetchFixture } from '../../utilities/web3/web3.testUtils';
import {
  E2E_TESTIDS,
  workerCapabilitiesReply,
  TEST_ADMIN_ADDRESS,
  fireEvent,
  openSetupSection,
  renderSessionWizard,
  rerenderSessionWizard,
  resetSessionWizardWorkerPanelTestState,
  screen,
  setCloudflareApiToken,
  waitFor,
  within,
} from './SessionWizard.workerPanel.testUtils';

const WORKER_URL = 'https://quick-path-worker.example.test';

// A deploy helper and a Session Worker that keep the written config.
const installQuickPathFetch = () => {
  let persistedConfig: Record<string, unknown> | null = null;
  let configWrites = 0;
  let finishVerification = () => {};
  const verificationHeld = new Promise<void>((resolve) => {
    finishVerification = resolve;
  });
  const fetchMock: jest.MockedFunction<FetchFixture> = jest.fn(async (url, init = {}) => {
    const normalizedUrl = String(url);
    if (normalizedUrl.endsWith('/deploy')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          workerUrl: WORKER_URL,
          configVerified: true,
          writesSessionConfig: true,
          writesSessionSecrets: true,
        }),
      };
    }
    if (normalizedUrl.includes('/capabilities?')) return workerCapabilitiesReply();
    if (normalizedUrl.endsWith('/admin/set-config')) {
      persistedConfig = fixtureRecord(JSON.parse(String(init.body || '{}')).config);
      configWrites += 1;
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (normalizedUrl.endsWith('/session-config') || normalizedUrl.includes('/session-config?')) {
      // The first write and read are the deploy's. The read after the publish's write is the last step.
      if (configWrites > 1) await verificationHeld;
      const { litCredentials: _privateLitDescriptor, ...publicConfig } = persistedConfig || {};
      if (publicConfig.ai) publicConfig.ai = { models: fixtureRecord(publicConfig.ai).models };
      return { ok: true, status: 200, json: async () => ({ config: publicConfig }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  });
  fetchRuntime.fetch = fetchMock;
  return { fetchMock, finishVerification };
};

const callsTo = (fetchMock: jest.MockedFunction<FetchFixture>, suffix: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith(suffix));
const configReads = (fetchMock: jest.MockedFunction<FetchFixture>) =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes('/session-config'));

describe('SessionWizard quick path', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    resetSessionWizardWorkerPanelTestState();
    window.history.replaceState({}, '', '/new');
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('creates a Worker-hosted session from a name, a Cloudflare token and an AI key after the passkey sign-in', async () => {
    const { fetchMock, finishVerification } = installQuickPathFetch();
    const toggleLoginModal = jest.fn();
    const view = renderSessionWizard({ account: '', loginComplete: false, toggleLoginModal });

    const createButton = await screen.findByTestId(E2E_TESTIDS.WIZARD_PUBLISH);
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Quick Salon' } });
    const missing = screen.getByTestId('ce-setup-missing');
    expect(missing).toHaveTextContent('Enter your Cloudflare API token');
    expect(missing).toHaveTextContent('Enter the OpenAI key.');
    expect(createButton).toBeDisabled();

    const tokenLink = screen.getByRole('link', { name: 'Create Cloudflare token from this link' });
    expect(tokenLink).toHaveAttribute('target', '_blank');
    expect(screen.queryByText(/Choose one account. Check that/)).not.toBeInTheDocument();
    const url = new URL((tokenLink as HTMLAnchorElement).href);
    expect(url.origin).toBe('https://dash.cloudflare.com');
    expect(JSON.parse(url.searchParams.get('permissionGroupKeys') || '[]')).toEqual([
      { key: 'workers_scripts', type: 'edit' },
      { key: 'workers_kv_storage', type: 'edit' },
    ]);
    // The two keys sit outside every More: Hosting's token and the AI key.
    setCloudflareApiToken('cf-quick-token');
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'sk-quick-key' } });
    expect(screen.queryByTestId('ce-setup-missing')).not.toBeInTheDocument();
    expect(createButton).toBeEnabled();

    expect(createButton).toHaveAccessibleName('Sign in');
    fireEvent.click(createButton);
    expect(toggleLoginModal).toHaveBeenCalledWith(true);
    expect(screen.getByText('Sign in, then choose Create session to confirm.')).toBeInTheDocument();
    expect(callsTo(fetchMock, '/deploy')).toHaveLength(0);

    // A later login by itself must not start a deployment.
    rerenderSessionWizard(view, { account: TEST_ADMIN_ADDRESS, loginComplete: true, toggleLoginModal });
    expect(callsTo(fetchMock, '/deploy')).toHaveLength(0);
    expect(createButton).toHaveAccessibleName('Create session');
    expect(screen.queryByText('Sign in, then choose Create session to confirm.')).not.toBeInTheDocument();
    fireEvent.click(createButton);
    await waitFor(() => expect(callsTo(fetchMock, '/deploy')).toHaveLength(1), { timeout: 8000 });
    expect(JSON.parse(String(presentFixture(callsTo(fetchMock, '/deploy')[0][1]).body)).apiToken).toBe(
      'cf-quick-token',
    );
    // URLs appear only once the session is verified and published. Hold the final check
    // open to see that: every mock answers at once, so it could otherwise already be done.
    await waitFor(() => expect(configReads(fetchMock).length).toBeGreaterThan(1), { timeout: 8000 });
    expect(callsTo(fetchMock, '/admin/set-config').length).toBeGreaterThan(1);
    expect(screen.queryByRole('link', { name: /\/session\/quick-salon/ })).not.toBeInTheDocument();

    finishVerification();
    await waitFor(() => expect(createButton).toHaveTextContent('Session created'), { timeout: 8000 });
    const finalWrite = JSON.parse(
      String(presentFixture(presentFixture(callsTo(fetchMock, '/admin/set-config').at(-1))[1]).body),
    );
    expect(finalWrite.config).toMatchObject({
      slug: 'quick-salon',
      sessionName: 'Quick Salon',
      sessionModeProfile: expect.objectContaining({ authority: { mode: 'worker_canonical' } }),
    });
    expect(finalWrite.config.configRevision).toEqual(expect.any(String));
    const sessionUrl = `${window.location.origin}/session/quick-salon?worker=${encodeURIComponent(WORKER_URL)}`;
    expect(screen.getByRole('link', { name: sessionUrl })).toHaveAttribute('href', sessionUrl);

    // Secrets are request-only: the token and key never reach browser storage.
    const stored = JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage });
    expect(stored).not.toContain('cf-quick-token');
    expect(stored).not.toContain('sk-quick-key');
  }, 20000);

  it('blocks Create before deployment for duplicate or incomplete draft questions, including after editing ends', async () => {
    const { fetchMock } = installQuickPathFetch();
    const toggleLoginModal = jest.fn();
    const view = renderSessionWizard({ account: '', loginComplete: false, toggleLoginModal });
    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Questions' } });
    setCloudflareApiToken('cf-draft-token');
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'sk-draft' } });
    const create = screen.getByTestId(E2E_TESTIDS.WIZARD_PUBLISH);
    expect(create).toBeEnabled();
    openSetupSection('questions');
    fireEvent.click(screen.getByRole('button', { name: /Open answer/ }));
    for (const value of ['Today?', 'Tomorrow?']) {
      fireEvent.change(screen.getByTestId('ce-setup-question-prompt'), { target: { value } });
      fireEvent.click(screen.getByTestId('ce-setup-question-add'));
    }
    fireEvent.click(create);
    expect(screen.getByText('Sign in, then choose Create session to confirm.')).toBeInTheDocument();
    const second = within(screen.getAllByTestId('ce-setup-question')[1]);
    fireEvent.click(second.getByRole('button', { name: 'Edit suggested question' }));
    const input = second.getByRole('textbox', { name: 'Edit suggested question' });
    fireEvent.change(input, { target: { value: ' TODAY? ' } });
    expect(screen.queryByTestId('ce-setup-create-stage')).toBeNull();
    rerenderSessionWizard(view, { account: TEST_ADMIN_ADDRESS, loginComplete: true, toggleLoginModal });
    expect(create).toBeDisabled();
    fireEvent.click(second.getByRole('button', { name: 'Done editing' }));
    expect(screen.getByTestId('ce-setup-missing')).toHaveTextContent('Questions 1 and 2 have the same ID.');
    expect(create).toBeDisabled();
    fireEvent.click(second.getByRole('button', { name: 'Edit suggested question' }));
    const edit = second.getByRole('textbox', { name: 'Edit suggested question' });
    fireEvent.change(edit, { target: { value: '' } });
    expect(create).toBeDisabled();
    fireEvent.change(edit, { target: { value: 'Next week?' } });
    expect(create).toBeEnabled();
    expect(callsTo(fetchMock, '/deploy')).toHaveLength(0);
  }, 20000);

  it('blocks Create while a conflict remains and shows its plain message beside the option', async () => {
    renderSessionWizard({ account: TEST_ADMIN_ADDRESS, loginComplete: true, toggleLoginModal: jest.fn() });
    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Rules' } });
    setCloudflareApiToken('cf-rules-token');
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'sk-rules' } });
    const createButton = screen.getByTestId(E2E_TESTIDS.WIZARD_PUBLISH);
    expect(createButton).toBeEnabled();

    openSetupSection('access');
    fireEvent.click(screen.getByLabelText('SBTs grant permissions'));
    const access = screen.getByTestId('ce-setup-section-access');
    expect(within(access).getByTestId('ce-setup-conflict-sbt_authorization_requires_condition')).toHaveTextContent(
      'SBT permissions need at least one SBT rule.',
    );
    expect(createButton).toBeDisabled();

    fireEvent.click(screen.getByLabelText('SBTs grant permissions'));
    expect(screen.queryByTestId('ce-setup-conflict-sbt_authorization_requires_condition')).not.toBeInTheDocument();
    expect(createButton).toBeEnabled();
  });
});
