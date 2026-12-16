import {
  deferred,
  fetchRuntime,
  presentFixture,
  fixtureRecord,
  type FetchFixture,
} from '../../utilities/web3/web3.testUtils';
import {
  E2E_TESTIDS,
  workerCapabilitiesReply,
  TEST_ADMIN_ADDRESS,
  act,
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
import { sessionRegistryReadsPort } from '../../domains/sessions/registry/sessionRegistryReadPorts';
import * as directory from '../../utilities/session/sessionDirectory';

const WORKER_URL = 'https://quick-path-worker.example.test';
const STAGED_WORKER = 'https://quick-path.demo.workers.dev';

// A deploy helper and a Session Worker that keep the written config.
const installQuickPathFetch = ({ recovery = false, failBeforeRetry = false, partial = false } = {}) => {
  let persistedConfig: Record<string, unknown> | null = null;
  let configWrites = 0;
  let attempts = 0;
  const badToken = deferred<void>();
  const deployCheck = deferred<void>();
  const verification = deferred<void>();
  const fetchMock: jest.MockedFunction<FetchFixture> = jest.fn(async (url, init = {}) => {
    const normalizedUrl = String(url);
    if (normalizedUrl.startsWith('/session-directory/v1/sessions/')) {
      return init.method === 'POST'
        ? { ok: true, status: 200, json: async () => JSON.parse(String(init.body)) }
        : { ok: false, status: 404 };
    }
    if (normalizedUrl.endsWith('/deploy')) {
      attempts += 1;
      if (failBeforeRetry && attempts === 2) {
        await badToken.promise;
        return { ok: false, status: 400, json: async () => ({ error: 'Invalid API Token' }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          workerUrl: recovery ? STAGED_WORKER : WORKER_URL,
          ...(recovery && attempts === 1 ? { recoveryKey: 'synthetic-recovery' } : {}),
          partial,
          configVerified: !partial,
          writesSessionConfig: !partial,
          writesSessionSecrets: !partial,
        }),
      };
    }
    if (normalizedUrl.includes('/capabilities?')) {
      const reply = workerCapabilitiesReply();
      if (!recovery) return reply;
      return { ...reply, json: async () => ({ features: [...(await reply.json()).features, 'session_directory_v1'] }) };
    }
    if (partial && normalizedUrl.endsWith('/admin/set-secrets')) {
      return { ok: false, status: 503, json: async () => ({ error: 'Required session secret sync was rejected.' }) };
    }
    if (normalizedUrl.endsWith('/admin/set-config')) {
      persistedConfig = fixtureRecord(JSON.parse(String(init.body || '{}')).config);
      configWrites += 1;
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (recovery && normalizedUrl.includes('/session-config?slug=')) {
      // The deployed Worker already serves this session while the signed config check is in flight.
      const { slug, sessionId, sessionModeProfile } = presentFixture(persistedConfig);
      const config = { slug, sessionId, sessionModeProfile, configRevision: 'seed' };
      return { ok: true, status: 200, json: async () => ({ ok: true, sessionSlug: slug, config }) };
    }
    if (normalizedUrl.endsWith('/session-config') || normalizedUrl.includes('/session-config?')) {
      if (recovery && configWrites === 1) await deployCheck.promise;
      if (failBeforeRetry && attempts === 1 && configWrites === 1) {
        return { ok: false, status: 400, json: async () => ({ error: 'Verification failed' }) };
      }
      // The first write and read are the deploy's. The read after the publish's write is the last step.
      if (!partial && configWrites > 1) await verification.promise;
      const { litCredentials: _privateLitDescriptor, ...publicConfig } = persistedConfig || {};
      if (publicConfig.ai) publicConfig.ai = { models: fixtureRecord(publicConfig.ai).models };
      return { ok: true, status: 200, json: async () => ({ config: publicConfig }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  });
  fetchRuntime.fetch = fetchMock;
  return { fetchMock, finishVerification: verification.resolve, deployCheck, badToken };
};

const callsTo = (fetchMock: jest.MockedFunction<FetchFixture>, suffix: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith(suffix));
const configReads = (fetchMock: jest.MockedFunction<FetchFixture>) =>
  fetchMock.mock.calls.filter(([url]) => String(url).includes('/session-config'));

const enableDirectory = () => {
  jest.useFakeTimers();
  const enabled = jest.spyOn(directory, 'sessionDirectoryEnabled').mockReturnValue(true);
  const local = jest.spyOn(sessionRegistryReadsPort, 'getSessionConfig').mockReturnValue(null);
  const asId = jest.spyOn(sessionRegistryReadsPort, 'formatSessionId').mockReturnValue('');
  return () => {
    enabled.mockRestore();
    local.mockRestore();
    asId.mockRestore();
    jest.useRealTimers();
  };
};

describe('SessionWizard quick path', () => {
  const originalFetch = global.fetch;
  beforeEach(() => {
    resetSessionWizardWorkerPanelTestState();
    window.history.replaceState({}, '', '/new');
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('finishes Create with the original public link after a slow recovery confirmation and Worker check', async () => {
    const restore = enableDirectory();
    try {
      const { fetchMock, finishVerification, deployCheck } = installQuickPathFetch({ recovery: true });
      renderSessionWizard({ account: TEST_ADMIN_ADDRESS, loginComplete: true });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Slow Workshop' } });
      setCloudflareApiToken('cf-test-token');
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'test-key' } });
      expect(await screen.findByTestId(E2E_TESTIDS.WIZARD_SLUG_AVAILABLE)).toHaveAccessibleName('Available');
      const create = screen.getByTestId(E2E_TESTIDS.WIZARD_PUBLISH);
      expect(create).toHaveAccessibleName('Create session');
      fireEvent.click(create);
      const saved = await screen.findByTestId('ce-recovery-key-saved');
      await act(async () => jest.advanceTimersByTimeAsync(120_000));
      fireEvent.click(saved);
      await waitFor(() => expect(callsTo(fetchMock, '/admin/set-config')).toHaveLength(1));
      await act(async () => jest.advanceTimersByTimeAsync(500));
      expect(callsTo(fetchMock, '/session-config?slug=slow-workshop')).toHaveLength(1);
      expect(screen.queryByTestId(E2E_TESTIDS.WIZARD_SLUG_TAKEN)).not.toBeInTheDocument();
      await act(async () => {
        deployCheck.resolve();
        finishVerification();
      });
      await waitFor(() => expect(create).toHaveTextContent('Session created'));
      expect(callsTo(fetchMock, '/deploy')).toHaveLength(1);
      expect(
        callsTo(fetchMock, '/session-directory/v1/sessions/slow-workshop').map(([, init]) => init?.method),
      ).toEqual(['GET', 'POST']);
      const short = window.location.origin + '/session/slow-workshop';
      expect(await screen.findByRole('link', { name: short })).toHaveAttribute('href', short);
    } finally {
      restore();
    }
  });

  it.each([false, true])('keeps the staged Worker name through a rejected retry (reload: %s)', async (reload) => {
    const restore = enableDirectory();
    try {
      const { fetchMock, finishVerification, deployCheck, badToken } = installQuickPathFetch({
        recovery: true,
        failBeforeRetry: true,
      });
      const open = () => renderSessionWizard({ account: TEST_ADMIN_ADDRESS, loginComplete: true });
      const create = () => screen.getByTestId(E2E_TESTIDS.WIZARD_PUBLISH);
      const enterKey = () =>
        fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'test-key' } });
      const view = open();
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Retry Workshop' } });
      setCloudflareApiToken('fixture-host');
      enterKey();
      await screen.findByTestId(E2E_TESTIDS.WIZARD_SLUG_AVAILABLE);
      fireEvent.click(create());
      fireEvent.click(await screen.findByTestId('ce-recovery-key-saved'));
      await waitFor(() => expect(callsTo(fetchMock, '/admin/set-config')).toHaveLength(1));
      await act(async () => jest.advanceTimersByTimeAsync(500));
      await act(async () => deployCheck.resolve());
      await waitFor(() =>
        expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent('Verification failed'),
      );
      if (reload) {
        view.unmount();
        open();
        enterKey();
        openSetupSection('hosting');
        const target = screen.getByTestId(E2E_TESTIDS.WIZARD_WORKER_URL);
        // Even a copy of the same session at another origin must still count as taken.
        fireEvent.change(target, { target: { value: 'https://another.demo.workers.dev' } });
        await act(async () => jest.advanceTimersByTimeAsync(500));
        expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SLUG_TAKEN)).toBeVisible();
        fireEvent.change(target, { target: { value: STAGED_WORKER } });
        await act(async () => jest.advanceTimersByTimeAsync(500));
      }
      setCloudflareApiToken('fixture-rejected');
      expect(screen.queryByTestId(E2E_TESTIDS.WIZARD_SLUG_TAKEN)).not.toBeInTheDocument();
      expect(create()).toBeEnabled();
      fireEvent.click(create());
      await waitFor(() => expect(callsTo(fetchMock, '/deploy')).toHaveLength(2));
      await act(async () => jest.advanceTimersByTimeAsync(500));
      await act(async () => badToken.resolve());
      await waitFor(() =>
        expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent('Invalid API Token'),
      );
      setCloudflareApiToken('fixture-corrected');
      expect(screen.queryByTestId(E2E_TESTIDS.WIZARD_SLUG_TAKEN)).not.toBeInTheDocument();
      expect(create()).toBeEnabled();
      expect(
        callsTo(fetchMock, '/session-directory/v1/sessions/retry-workshop').every(([, init]) => init?.method === 'GET'),
      ).toBe(true);
      finishVerification();
      fireEvent.click(create());
      await waitFor(() => expect(create()).toHaveTextContent('Session created'));
      const short = window.location.origin + '/session/retry-workshop';
      expect(await screen.findByRole('link', { name: short })).toHaveAttribute('href', short);
    } finally {
      restore();
    }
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

  it('keeps a partial deployment failure visible beside Create when key setup fails', async () => {
    const { fetchMock } = installQuickPathFetch({ partial: true });
    renderSessionWizard({ account: TEST_ADMIN_ADDRESS, loginComplete: true });
    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'New workshop' } });
    setCloudflareApiToken('fixture-host');
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'fixture-voice' } });
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_PUBLISH));
    await waitFor(() => expect(callsTo(fetchMock, '/admin/set-secrets')).toHaveLength(1));
    const create = within(screen.getByTestId(E2E_TESTIDS.SETUP_CREATE));
    expect(await create.findByRole('alert')).toHaveTextContent('We couldn’t finish setting up hosting.');
    expect(callsTo(fetchMock, '/deploy')).toHaveLength(1);
    expect(screen.queryByText('Session created')).toBeNull();
  });

  it.each([
    [
      'Multiple accounts are available for this token. Restrict the token to exactly one account and retry.',
      'Choose just one account when you create the Cloudflare token.',
    ],
    ['No accounts found for token.', 'Choose just one account when you create the Cloudflare token.'],
    ['Authentication error', 'Workers Scripts and Workers KV Storage'],
    ['Invalid API Token', 'Workers Scripts and Workers KV Storage'],
    ['Failed to fetch bundle (404).', 'We couldn’t finish setting up hosting.'],
  ])('shows the failed hosting step beside Create and links back without a retry for %s', async (message, hint) => {
    const deploy = jest.fn(async (url: Parameters<FetchFixture>[0]) =>
      String(url).endsWith('/deploy')
        ? { ok: false, status: 502, json: async () => ({ error: message }) }
        : { ok: true, status: 200, json: async () => ({ ok: true }) },
    );
    fetchRuntime.fetch = deploy;
    renderSessionWizard({ account: TEST_ADMIN_ADDRESS, loginComplete: true });
    fireEvent.change(await screen.findByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'New workshop' } });
    const token = setCloudflareApiToken('fixture-host');
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SECRET_OPENAI_KEY), { target: { value: 'fixture-voice' } });
    const create = within(screen.getByTestId(E2E_TESTIDS.SETUP_CREATE));
    expect(create.queryByRole('alert')).toBeNull();
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.WIZARD_PUBLISH));
    await waitFor(() => expect(screen.getByTestId(E2E_TESTIDS.WIZARD_DEPLOY_STATUS)).toHaveTextContent(message));
    const feedback = await create.findByRole('alert');
    expect(feedback).toHaveTextContent(hint);
    expect(feedback).not.toHaveTextContent('fixture-host');
    fireEvent.click(within(feedback).getByRole('button', { name: 'Hosting and storage' }));
    expect(token).toHaveFocus();
    if (!message.startsWith('Failed to fetch')) {
      setCloudflareApiToken('fixture-replacement');
      expect(create.queryByRole('alert')).toBeNull();
    }
    expect(deploy.mock.calls.filter(([url]) => String(url).endsWith('/deploy'))).toHaveLength(1);
  });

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
