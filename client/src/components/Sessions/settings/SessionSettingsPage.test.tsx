import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

import { E2E_TESTIDS } from '../../../utilities/e2eTestIds.js';
import { SESSION_MODE_PRESET_IDS, cloneSessionModePreset } from '../../../utilities/session/sessionModeProfile';
import { WorkerSignInNeededError } from '../../../utilities/worker/workerAuth';
import SessionSettingsPage from './SessionSettingsPage';
import { startGoogleTabSignIn, takeGoogleTabReturn } from '../../../utilities/session/googleTab';
import { isSessionAdmin } from '../../../utilities/session/sessionCapabilityProjection';

const mockFetchBootstrap = jest.fn();
const mockUpsertBootstrap = jest.fn();
const mockSignAdminAction = jest.fn(async (_options: unknown) => ({ signature: '0xsigned' }));
const mockUploadMetadata = jest.fn();
const mockUpdateMetadataOnChain = jest.fn();
const mockUpsertRegistryCache = jest.fn();
const mockReadWallet = jest.fn();

import { defaultSessionSetupProfile, setSessionAccessGroups } from '../setup/sessionSetupProfile';
const mockWordingList = jest.fn();
const mockShareQuestions = jest.fn();
const mockWordingSave = jest.fn();
jest.mock('../../../domains/surveys/workerQuestionRevisions', () => ({
  loadPublishedQuestionWordings: (...args: unknown[]) => mockWordingList(...args),
  sharePublishedQuestions: (...args: unknown[]) => mockShareQuestions(...args),
  correctPublishedQuestion: (...args: unknown[]) => mockWordingSave(...args),
}));
const mockPublishQuestions = jest.fn();
jest.mock('../../../domains/surveys/workerCanonicalAuthoringPort', () => ({
  workerCanonicalAuthoringPort: { publishQuestions: (...args: unknown[]) => mockPublishQuestions(...args) },
}));
jest.mock('../../../utilities/session/sessionWorkerDiscovery', () => ({
  ...(jest.requireActual('../../../utilities/session/sessionWorkerDiscovery') as object),
  fetchWorkerCanonicalSessionBootstrap: (...args: unknown[]) => mockFetchBootstrap(...args),
}));
jest.mock('../../../utilities/session/sessionWorkerConfigCache', () => ({
  ...(jest.requireActual('../../../utilities/session/sessionWorkerConfigCache') as object),
  upsertWorkerCanonicalSessionBootstrap: (...args: unknown[]) => mockUpsertBootstrap(...args),
}));
jest.mock('../../../utilities/worker/workerAuth', () => ({
  ...(jest.requireActual('../../../utilities/worker/workerAuth') as object),
  buildSignedAdminActionAuth: (options: unknown) => mockSignAdminAction(options),
}));

jest.mock('../../../domains/sessions/registry/sessionRegistryAdminPorts', () => ({
  adminSessionRegistryPorts: {
    reads: { upsertSessionRegistryCache: (input: unknown) => mockUpsertRegistryCache(input) },
    writes: {
      uploadSessionMetadata: (metadata: unknown, options: unknown) => mockUploadMetadata(metadata, options),
      updateSessionMetadataOnChain: (input: unknown) => mockUpdateMetadataOnChain(input),
    },
  },
}));

// Whether the Worker counts a separate AI daily limit, as its capabilities say.
const mockCountsAiLimit = jest.fn();
const mockRunsWorkersAi = jest.fn();
const mockKeepsOpenRouterZdr = jest.fn();
const mockShowsPublicNames = jest.fn();
const mockHasAgentSignIn = jest.fn();
const mockTakesManualInput = jest.fn();
const mockHasGoogleSignInSwitch = jest.fn();
const mockGoogleClientId = jest.fn();
jest.mock('../../../domains/worker/workerRelease', () => ({
  ...(jest.requireActual('../../../domains/worker/workerRelease') as object),
  readWorkerTakesGroupAccess: async () => true,
  readWorkerCountsAiLimit: (...args: unknown[]) => mockCountsAiLimit(...args),
  readWorkerRunsWorkersAi: (...args: unknown[]) => mockRunsWorkersAi(...args),
  readWorkerKeepsOpenRouterZdr: (...args: unknown[]) => mockKeepsOpenRouterZdr(...args),
  readWorkerShowsPublicNames: (...args: unknown[]) => mockShowsPublicNames(...args),
  readWorkerHasAgentSignIn: (...args: unknown[]) => mockHasAgentSignIn(...args),
  readWorkerTakesManualInput: (...args: unknown[]) => mockTakesManualInput(...args),
  readWorkerHasGoogleSignInSwitch: (...args: unknown[]) => mockHasGoogleSignInSwitch(...args),
}));
jest.mock('../../../utilities/session/googleSignIn', () => ({
  ...(jest.requireActual('../../../utilities/session/googleSignIn') as object),
  googleClientId: () => mockGoogleClientId(),
}));

jest.mock('./sessionSettingsWallet', () => ({
  readSigningWallet: (provider: unknown) => mockReadWallet(provider),
}));

const mockListContextSources = jest.fn();
jest.mock('../../../utilities/docLibrary/contextSources', () => ({
  ...(jest.requireActual('../../../utilities/docLibrary/contextSources') as object),
  listContextSources: (...args: unknown[]) => mockListContextSources(...args),
}));

const ADMIN = '0x00000000000000000000000000000000000000aa';
const OTHER_ACCOUNT = '0x00000000000000000000000000000000000000cc';
const WORKER = 'https://edit-salon.example.workers.dev';
const SESSION_ID = `0x${'1f'.repeat(16)}`;

const workerConfig = (overrides: Record<string, unknown> = {}) => ({
  slug: 'edit-salon',
  sessionId: SESSION_ID,
  adminAddress: ADMIN,
  corsWorkerUrl: WORKER,
  configRevision: 'rev-1',
  authzEpoch: 3,
  sessionName: 'Edit salon',
  sessionInfo: 'Before.',
  groupCreationPolicy: 'participants',
  interviewModeEnabled: true,
  interviewMode: { openingMode: 'auto', enabled: true, provider: 'openai', realtimeModel: 'gpt-live-1' },
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
  ...overrides,
});

const bootstrapOf = (config: Record<string, unknown>) => ({
  config,
  configRevision: config.configRevision,
  sessionId: SESSION_ID,
  sessionSlug: 'edit-salon',
  workerOrigin: WORKER,
});

const renderPage = (props: Partial<React.ComponentProps<typeof SessionSettingsPage>> = {}) =>
  render(
    <SessionSettingsPage
      embedded
      account={ADMIN}
      loginComplete
      toggleLoginModal={jest.fn()}
      sessionSlug="edit-salon"
      sessionConfig={workerConfig()}
      workerOrigin={WORKER}
      {...props}
    />,
  );

describe('SessionSettingsPage', () => {
  const originalFetch = global.fetch;
  let posted: Array<Record<string, unknown>> = [];

  beforeEach(() => {
    jest.clearAllMocks();
    posted = [];
    mockListContextSources.mockResolvedValue([]);
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig()));
    mockCountsAiLimit.mockResolvedValue(true);
    mockRunsWorkersAi.mockResolvedValue(false);
    mockKeepsOpenRouterZdr.mockResolvedValue(true);
    mockShowsPublicNames.mockResolvedValue(false);
    mockHasAgentSignIn.mockResolvedValue(false);
    mockTakesManualInput.mockResolvedValue(false);
    mockHasGoogleSignInSwitch.mockResolvedValue(false);
    mockGoogleClientId.mockReturnValue('');
    global.fetch = jest.fn(async (url: unknown, init: RequestInit = {}) => {
      posted.push({ url: String(url), body: JSON.parse(String(init.body || '{}')) });
      return { ok: true, status: 200, json: async () => ({ ok: true }) } as Response;
    }) as unknown as typeof fetch;
  });
  afterEach(() => {
    global.fetch = originalFetch;
  });

  it.each(['same', 'different admin', 'different Worker', 'different session', 'revoked', 'expired'])(
    'recovers only this admin’s edits after a Google return (%s)',
    async (scenario) => {
      window.history.replaceState(null, '', '/admin?part=settings');
      try {
        const first = renderPage();
        await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
        fireEvent.change(screen.getByTestId('ce-wizard-session-info'), { target: { value: 'Unsaved idea' } });
        expect(sessionStorage.length).toBe(0);
        let destination = '';
        startGoogleTabSignIn('editor-test', (link) => {
          destination = link;
        });
        expect(destination).not.toContain('Unsaved');
        expect(localStorage.getItem('ce:googleTab:v1')).toBeNull();
        const state = new URL(destination).searchParams.get('state')!;
        first.unmount();
        expect(takeGoogleTabReturn(state, 'editor-test')).toBeTruthy();
        if (scenario === 'expired') {
          const key = 'ce:googleSettings:v1';
          const entry = JSON.parse(sessionStorage.getItem(key)!);
          sessionStorage.setItem(key, JSON.stringify({ ...entry, started: Date.now() - 301000 }));
        }
        const account = scenario === 'different admin' ? OTHER_ACCOUNT : ADMIN;
        const workerOrigin = scenario === 'different Worker' ? 'https://other.example.test' : WORKER;
        const saved = workerConfig({
          adminAddress: scenario === 'revoked' ? OTHER_ACCOUNT : account,
          sessionName: 'Updated by another organiser',
          corsWorkerUrl: workerOrigin,
          ...(scenario === 'different session' ? { sessionId: '0x' + '22'.repeat(16) } : {}),
        });
        mockFetchBootstrap.mockResolvedValue(bootstrapOf(saved));
        mockUpsertBootstrap.mockClear();
        const second = renderPage({
          account,
          workerOrigin,
          sessionConfig: scenario === 'revoked' ? workerConfig() : saved,
        });
        if (scenario === 'revoked') expect(screen.getByTestId('ce-wizard-session-info')).toHaveValue('Before.');
        await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
        if (scenario === 'revoked') {
          expect(screen.queryByTestId('ce-wizard-session-info')).toBeNull();
        } else {
          expect(screen.getByTestId('ce-wizard-session-info')).toHaveValue(
            scenario === 'same' ? 'Unsaved idea' : 'Before.',
          );
          expect(screen.getByTestId('ce-wizard-session-name')).toHaveValue('Updated by another organiser');
        }
        expect(mockSignAdminAction).not.toHaveBeenCalled();
        expect(posted.some(({ url }) => String(url).includes('set-config'))).toBe(false);
        second.unmount();
        renderPage();
        expect(screen.getByTestId('ce-wizard-session-info')).toHaveValue('Before.');
      } finally {
        sessionStorage.clear();
        window.history.replaceState(null, '', '/');
      }
    },
  );

  it('keeps typing while it checks access for settings that came back from Google', async () => {
    try {
      window.history.replaceState(null, '', '/admin?part=settings');
      const first = renderPage();
      await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
      fireEvent.change(screen.getByTestId('ce-wizard-session-info'), { target: { value: 'Before the trip' } });
      let target = '';
      startGoogleTabSignIn('test', (link) => {
        target = link;
      });
      first.unmount();
      expect(takeGoogleTabReturn(new URL(target).searchParams.get('state')!, 'test')).toBeTruthy();
      let resolveBootstrap: (value: unknown) => void = () => {};
      mockFetchBootstrap.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveBootstrap = resolve;
        }),
      );
      renderPage();
      expect(screen.getByTestId('ce-wizard-session-info')).toHaveValue('Before.');
      fireEvent.change(screen.getByTestId('ce-wizard-session-name'), { target: { value: 'Typed after returning' } });
      await act(async () => {
        resolveBootstrap(bootstrapOf(workerConfig()));
      });
      expect(screen.getByTestId('ce-wizard-session-name')).toHaveValue('Typed after returning');
      expect(screen.getByTestId('ce-wizard-session-info')).toHaveValue('Before the trip');
    } finally {
      sessionStorage.clear();
      window.history.replaceState(null, '', '/');
    }
  });

  it('hides unsaved settings between signing out and another admin signing in', async () => {
    const config = workerConfig({ adminAddresses: [ADMIN, OTHER_ACCOUNT] });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    const original = renderPage({ sessionConfig: config });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.change(screen.getByTestId('ce-wizard-session-info'), { target: { value: 'First admin only' } });
    const next = (
      <SessionSettingsPage
        embedded
        account={OTHER_ACCOUNT}
        loginComplete={false}
        sessionSlug="edit-salon"
        sessionConfig={config}
        workerOrigin={WORKER}
      />
    );
    original.rerender(next);
    expect(screen.queryByTestId('ce-wizard-session-info')).toBeNull();
    original.rerender(React.cloneElement(next, { loginComplete: true }));
    expect(screen.getByTestId('ce-wizard-session-info')).toHaveValue('Before.');
  });
  it('keeps the saved Google sign-in opt-out under Access and identity in Settings', async () => {
    const saved = workerConfig({ googleSignInEnabled: false });
    mockHasGoogleSignInSwitch.mockResolvedValue(true);
    mockGoogleClientId.mockReturnValue('configured-google-client');
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(saved));
    renderPage({ sessionConfig: saved });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-participation'));
    fireEvent.click(screen.getByTestId('ce-setup-more-access'));

    const access = screen.getByRole('region', { name: 'Access and identity' });
    const checkbox = within(access).getByRole('checkbox', { name: 'Offer Google sign-in' });
    expect(checkbox).not.toBeChecked();
    expect(
      within(screen.getByRole('region', { name: 'Participation' })).queryByRole('checkbox', {
        name: 'Offer Google sign-in',
      }),
    ).not.toBeInTheDocument();
    fireEvent.click(checkbox);
    expect(within(access).getByRole('checkbox', { name: 'Offer Google sign-in' })).toBeChecked();
    expect(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE)).toBeEnabled();
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent('Offer Google sign-in');
  });

  it('exports a template listing the session’s files by name and privacy, without their contents', async () => {
    mockFetchBootstrap.mockResolvedValue(
      bootstrapOf(
        workerConfig({
          sessionContext: {
            title: 'Context',
            paragraphs: ['Notes.'],
            links: [{ label: 'Site', url: 'https://example.org/' }],
          },
        }),
      ),
    );
    let complete: (value: unknown) => void = () => {};
    mockListContextSources.mockReturnValue(new Promise((resolve) => (complete = resolve)));
    const createObjectURL = jest.fn((_blob: Blob) => 'blob:template');
    Object.assign(URL, { createObjectURL, revokeObjectURL: jest.fn() });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    const download = screen.getByTestId(E2E_TESTIDS.SETUP_TEMPLATE_EXPORT);
    expect(download).toBeDisabled();
    expect(screen.getByTestId(E2E_TESTIDS.SETUP_TEMPLATE_SHARE)).toBeDisabled();
    await act(async () =>
      complete([
        { id: 'pdf-1', kind: 'file', title: 'deck.pdf', adminsOnly: true, lockedGroupIds: [] },
        {
          id: 'link-1',
          kind: 'link',
          title: 'Essay',
          url: 'https://example.org/essay',
          adminsOnly: false,
          lockedGroupIds: [],
        },
      ]),
    );
    expect(download).toBeEnabled();
    fireEvent.click(download);
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(createObjectURL.mock.calls[0][0]);
    });
    const template = JSON.parse(text);
    expect(template.contextFiles).toEqual([{ name: 'deck.pdf', adminsOnly: true }]);
    expect(template.sessionContext).toEqual({
      title: 'Context',
      paragraphs: ['Notes.'],
      links: [{ label: 'Site', url: 'https://example.org/' }],
      html: '',
    });
    fireEvent.click(screen.getByTestId('ce-setup-more-context'));
    expect(screen.getByTestId('ce-context-sources')).toHaveTextContent('deck.pdf');
    expect(mockListContextSources).toHaveBeenCalledTimes(1);
    click.mockRestore();
  });

  it('distinguishes an unavailable source list from a confirmed empty one', async () => {
    mockListContextSources.mockRejectedValueOnce(new Error('Files unavailable.'));
    renderPage();
    expect(await screen.findByText('Files unavailable.')).toBeInTheDocument();
    const download = screen.getByTestId(E2E_TESTIDS.SETUP_TEMPLATE_EXPORT);
    expect(download).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(download).toBeEnabled());
    expect(mockListContextSources).toHaveBeenCalledTimes(2);
  });

  it('allows template export and share without a Worker sign-in, omitting files and admin addresses', async () => {
    mockListContextSources.mockRejectedValueOnce(new WorkerSignInNeededError());
    const createObjectURL = jest.fn((_blob: Blob) => 'blob:template-unsigned');
    Object.assign(URL, { createObjectURL, revokeObjectURL: jest.fn() });
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderPage({
      sessionConfig: workerConfig({
        adminAddresses: [ADMIN],
        resultsAdminAddresses: [OTHER_ACCOUNT],
      }),
    });
    const download = screen.getByTestId(E2E_TESTIDS.SETUP_TEMPLATE_EXPORT);
    const share = screen.getByTestId(E2E_TESTIDS.SETUP_TEMPLATE_SHARE);
    await waitFor(() => expect(download).toBeEnabled());
    expect(share).toBeEnabled();

    fireEvent.click(download);
    const text = await new Promise<string>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.readAsText(createObjectURL.mock.calls[0][0]);
    });
    const template = JSON.parse(text);
    expect(template.contextFiles).toEqual([]);
    expect(template).not.toHaveProperty('adminAddress');
    expect(template).not.toHaveProperty('adminAddresses');
    expect(template).not.toHaveProperty('resultsAdminAddresses');
    expect(screen.getByText(/Template downloaded\./)).toHaveTextContent(/Sign in/i);

    fireEvent.click(screen.getByTestId('ce-template-import'));
    fireEvent.change(screen.getByTestId('ce-template-paste'), {
      target: {
        value: JSON.stringify({
          format: 'ce.session-template/v1',
          sessionName: 'Imported session title',
          contextFiles: [{ name: 'deck.pdf', adminsOnly: true }],
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    const changes = screen.getByTestId('ce-template-changes');
    expect(changes).toHaveTextContent('sessionName');
    expect(changes).not.toHaveTextContent('contextFiles');
    click.mockRestore();
  });

  it('shows anyone who isn’t an admin the session’s settings to read, with no way to change them', async () => {
    const coAdmin = '0x00000000000000000000000000000000000000bb';
    const config = workerConfig({ adminAddresses: [coAdmin] });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    renderPage({ account: OTHER_ACCOUNT, sessionConfig: config });
    const page = await screen.findByTestId(E2E_TESTIDS.SESSION_SETTINGS_PAGE);
    expect(page).toHaveAttribute('data-page', 'about');
    expect(screen.getByRole('heading', { level: 1, name: 'About this session' })).toBeInTheDocument();
    expect(within(screen.getByTestId('ce-session-facts')).getByText('Access and identity')).toBeInTheDocument();
    const admins = screen.getByTestId('ce-session-about-admins');
    expect(admins).toHaveTextContent(`${ADMIN} · Original admin`);
    expect(admins).toHaveTextContent(`${coAdmin} · Full admin`);
    // Every section is there, closed, and its fields take no edits once opened.
    fireEvent.click(screen.getByTestId(`${E2E_TESTIDS.SETUP_MORE_PREFIX}access`));
    const access = screen.getByTestId(`${E2E_TESTIDS.SETUP_SECTION_PREFIX}access`);
    const fields = within(access)
      .getAllByRole('group')
      .find((group) => group.tagName === 'FIELDSET');
    expect(fields).toBeDisabled();
    expect(screen.queryByTestId(`${E2E_TESTIDS.SETUP_SECTION_PREFIX}basics`)).not.toBeInTheDocument();
    expect(screen.queryByTestId(`${E2E_TESTIDS.SETUP_SECTION_PREFIX}questions`)).not.toBeInTheDocument();
    expect(screen.queryByTestId('mock-context-sources-panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open console' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the session' })).toBeInTheDocument();
  });

  it('shows an admin the same page at /about, with their role and a way to the console', async () => {
    renderPage({ about: true });
    expect(await screen.findByText('You’re the original admin.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open console' }).getAttribute('href')).toContain('/admin?sessionSlug=');
    expect(screen.queryByTestId('ce-settings-admin-only')).not.toBeInTheDocument();
    expect(screen.queryByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE)).not.toBeInTheDocument();
    expect(screen.queryByTestId('mock-context-sources-panel')).not.toBeInTheDocument();
  });

  it('is admin-only', async () => {
    const toggleLoginModal = jest.fn();
    renderPage({ account: '', loginComplete: false, toggleLoginModal });
    const adminOnly = await screen.findByTestId('ce-settings-admin-only');
    expect(adminOnly).toHaveTextContent('Sign in as a session admin to change its settings.');
    // The button starts the sentence, so it can't read as a separate word below it.
    const signIn = within(adminOnly).getByRole('button', { name: 'Sign in' });
    expect(signIn).toHaveClass('primaryButton');
    fireEvent.click(signIn);
    expect(toggleLoginModal).toHaveBeenCalledWith(true);
    cleanup();
    renderPage({ account: OTHER_ACCOUNT });
    // A passkey makes its own address, so the page says which account it is looking at.
    expect(await screen.findByTestId('ce-settings-admin-only')).toHaveTextContent(
      `Only this session’s admins can change its settings. You’re signed in as ${OTHER_ACCOUNT}.`,
    );
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();
    expect(isSessionAdmin(workerConfig({ adminAddresses: ['0xBB'] }), '0xbb')).toBe(true);
    expect(isSessionAdmin(workerConfig(), '0x00000000000000000000000000000000000000cc')).toBe(false);
  });

  it('shows slug, session ID, Worker URL and hosting as fixed facts, not inputs', async () => {
    renderPage();
    await waitFor(() => expect(mockFetchBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-hosting'));
    const locked = screen.getByTestId('ce-settings-locked');
    expect(locked).toHaveTextContent('edit-salon');
    expect(locked).toHaveTextContent(SESSION_ID);
    expect(locked).toHaveTextContent(WORKER);
    expect(within(locked).queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-setup-authority')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-setup-storage')).not.toBeInTheDocument();
  });

  it('takes the colours being edited at once, before they are saved', async () => {
    const { container } = renderPage();
    await waitFor(() => expect(mockFetchBootstrap).toHaveBeenCalled());
    const scope = () => container.querySelector('[data-ce-session-color-scope]');
    expect(scope()).toHaveAttribute('data-ce-session-color-scheme', 'context-engine');
    fireEvent.click(screen.getByTestId('ce-setup-appearance-toggle'));
    fireEvent.click(screen.getByRole('radio', { name: 'Amber' }));
    expect(scope()).toHaveAttribute('data-ce-session-color-scheme', 'amber');
    expect(scope()).toContainElement(screen.getByTestId('ce-setup-section-basics'));
    expect(screen.getByTestId('ce-setup-section-basics').closest('.page')).toHaveClass('sessionColored');
  });

  it('shares one group listing as the admin opens the context section', async () => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    const reads = () => posted.filter(({ url }) => String(url).includes('/groups/list?'));
    await waitFor(() => expect(reads()).toHaveLength(1));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-setup-more-context'));
    });
    expect(reads()).toHaveLength(1);
  });

  it('gives every element a unique id with all sections open', async () => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    document.querySelectorAll('[data-testid^="ce-setup-more-"]').forEach((caret) => {
      if (caret.getAttribute('aria-expanded') === 'false') fireEvent.click(caret);
    });
    const ids = Array.from(document.querySelectorAll('[id]'), (element) => element.id);
    expect(ids.filter((id, index) => ids.indexOf(id) !== index)).toEqual([]);
  });

  it('lists which edits sign participants out, then saves only the changed fields', async () => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    const save = screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE);
    expect(save).toBeDisabled();

    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Reverse Alignment' } });
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent('Name');
    expect(screen.queryByTestId('ce-settings-authority-changes')).not.toBeInTheDocument();
    expect(save).toHaveTextContent(/^Save$/);

    fireEvent.click(screen.getByTestId('ce-setup-more-groups'));
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_GROUP_CREATION_POLICY), { target: { value: 'admin_only' } });
    expect(screen.getByTestId('ce-settings-authority-changes')).toHaveTextContent('Who can create groups');
    expect(save).toHaveTextContent('Save and sign participants out');

    mockFetchBootstrap.mockResolvedValue(
      bootstrapOf(workerConfig({ sessionName: 'Reverse Alignment', groupCreationPolicy: 'admin_only', authzEpoch: 4 })),
    );
    await act(async () => {
      fireEvent.click(save);
    });
    await waitFor(() => expect(screen.getByTestId('ce-settings-status')).toHaveTextContent('Settings saved.'));
    const write = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
    expect(write?.body).toEqual({
      sessionSlug: 'edit-salon',
      config: { sessionName: 'Reverse Alignment', groupCreationPolicy: 'admin_only' },
      signature: '0xsigned',
    });
    expect(mockSignAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'set-config',
        sessionId: SESSION_ID,
        sessionAuthorityMode: 'worker_canonical',
      }),
    );
    expect(save).toBeDisabled();
  });

  it.each([
    [undefined, undefined],
    [false, undefined],
    [false, true],
    [true, false],
  ] as const)(
    'preserves research settings unless explicitly imported (saved %s, template %s)',
    async (saved, sharing) => {
      const config = workerConfig({ interviewMode: { shareDraftChangesByDefault: saved } });
      mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
      renderPage({ sessionConfig: config });
      await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
      fireEvent.click(screen.getByTestId('ce-template-import'));
      fireEvent.change(screen.getByTestId('ce-template-paste'), {
        target: {
          value: JSON.stringify({
            format: 'ce.session-template/v1',
            sessionName: 'Imported session',
            interviewMode: { steeringPrompt: 'Be brief', shareDraftChangesByDefault: sharing },
          }),
        },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Check' }));
      const changes = screen.getByTestId('ce-template-changes');
      expect(changes.textContent?.includes('interviewMode.shareDraftChangesByDefault')).toBe(sharing !== undefined);
      fireEvent.click(screen.getByTestId('ce-template-import-apply'));
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
      await waitFor(() => expect(posted.some(({ url }) => String(url).endsWith('/admin/set-config'))).toBe(true));
      const write = posted.find(({ url }) => String(url).endsWith('/admin/set-config'));
      expect(write?.body).toHaveProperty('config.interviewMode.steeringPrompt', 'Be brief');
      if ((sharing ?? saved) === false)
        expect(write?.body).toHaveProperty('config.interviewMode.shareDraftChangesByDefault', false);
      else expect(write?.body).not.toHaveProperty('config.interviewMode.shareDraftChangesByDefault');
    },
  );

  it.each([false, true])('imports questions without changing other fields (unsaved edit %s)', async (editing) => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    const name = screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME) as HTMLInputElement;
    const original = name.value;
    const info = screen.getByDisplayValue('Before.');
    const save = screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE);
    expect(save).toBeDisabled();
    if (editing) fireEvent.change(info, { target: { value: 'Keep this edit.' } });
    fireEvent.click(screen.getByTestId('ce-template-import'));
    fireEvent.change(screen.getByTestId('ce-template-paste'), {
      target: {
        value: JSON.stringify({
          format: 'ce.session-template/v1',
          questions: [{ type: 'binary', prompt: 'Should we repeat this workshop?' }],
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    expect(screen.getByTestId(E2E_TESTIDS.SETUP_TEMPLATE_CHANGES)).not.toHaveTextContent(original);
    fireEvent.click(screen.getByTestId('ce-template-import-apply'));
    expect(name).toHaveValue(original);
    expect(info).toHaveValue(editing ? 'Keep this edit.' : 'Before.');
    if (editing) expect(save).toBeEnabled();
    else expect(save).toBeDisabled();
    expect(screen.queryByText(/review the sections, then save or create/i)).toBeNull();
    expect(screen.queryByText(/review the changes, then save/i)).toBeNull();
    expect(screen.getByTestId('ce-setup-questions-publish')).toHaveTextContent('Add 1 question to the session');
  });

  it('imports a template but keeps the session’s fixed hosting, and queues its questions', async () => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-template-import'));
    fireEvent.change(screen.getByTestId('ce-template-paste'), {
      target: {
        value: JSON.stringify({
          format: 'ce.session-template/v1',
          sessionName: 'From a template',
          questions: [{ prompt: 'Adapting institutions deserves investment.', type: 'binary' }],
          sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED),
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    fireEvent.click(screen.getByTestId('ce-template-import-apply'));

    expect(screen.getByTestId('ce-settings-status')).toHaveTextContent('keeps its own hosting and access settings');
    expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME)).toHaveValue('From a template');
    expect(screen.getByTestId('ce-setup-summary-questions')).toHaveTextContent('1 question');
    expect(screen.getByTestId('ce-setup-questions-publish')).toHaveTextContent('Add 1 question to the session');
    // In the console, Settings shows the Questions section while a template's questions wait there.
    const board = screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_PAGE).querySelector('[data-show]');
    expect(board).toHaveAttribute('data-waiting');
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent('Name');
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig({ sessionName: 'From a template' })));
    const save = screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE);
    fireEvent.click(save);
    const name = screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
    fireEvent.change(name, { target: { value: 'Edit salon' } }); // back to the pre-save value
    await screen.findByText('Settings saved.');
    expect(name).toHaveValue('Edit salon');
    expect(save).toBeEnabled();
    expect(screen.getByTestId('ce-setup-summary-questions')).toHaveTextContent('1 question');
    expect(mockPublishQuestions).not.toHaveBeenCalled();

    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig()));
    fireEvent.click(save);
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalledTimes(3));
    expect(save).toBeDisabled();
    mockPublishQuestions.mockResolvedValueOnce({ uploadedQuestions: [{}] });
    fireEvent.click(screen.getByTestId('ce-setup-questions-publish'));
    await screen.findByText('Added 1 question.');
    expect(mockPublishQuestions).toHaveBeenCalledTimes(1);
    expect(mockPublishQuestions.mock.calls[0][0].questions).toEqual([
      expect.objectContaining({ prompt: 'Adapting institutions deserves investment.', sessionName: 'Edit salon' }),
    ]);
    const writes = posted.filter((entry) => String(entry.url).endsWith('/admin/set-config'));
    expect(writes.map(({ body }) => body)).toEqual([
      expect.objectContaining({ config: expect.objectContaining({ sessionName: 'From a template' }) }),
      expect.objectContaining({ config: expect.objectContaining({ sessionName: 'Edit salon' }) }),
    ]);
    expect(screen.queryByTestId('ce-setup-questions-publish')).not.toBeInTheDocument();
    // The section stays, with the line that says the question was added.
    expect(board).toHaveAttribute('data-waiting');
  });

  it('lets an admin select a password group for the whole session, including an unlisted one, only on Save', async () => {
    const profile = defaultSessionSetupProfile();
    profile.results.visibility = 'participant_aggregate';
    const config = workerConfig({ sessionModeProfile: profile, groupJoinChoices: true });
    const postSignedRequest = jest.fn(async (..._args: unknown[]) => ({
      data: {
        sessionId: SESSION_ID,
        sessionSlug: config.slug,
        groups: [
          {
            groupId: 'north',
            label: 'North',
            joinMode: 'group_password',
            passwordSet: true,
            listed: false,
            memberVisibility: 'members',
          },
          { groupId: 'open', label: 'Public team', joinMode: 'open', listed: true, memberVisibility: 'session' },
          {
            groupId: 'west',
            label: 'West',
            joinMode: 'group_password',
            passwordSet: false,
            memberVisibility: 'members',
          },
        ].map((g) => ({ ...g, sessionSlug: config.slug })),
      },
    }));
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    const onAccessSaved = jest.fn();
    renderPage({ sessionConfig: config, postSignedRequest, onAccessSaved });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-access'));
    expect(postSignedRequest).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Choose groups' }));
    const chosen = await screen.findByRole('checkbox', { name: 'North' });
    expect(screen.getByRole('checkbox', { name: 'Public team' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'West' })).toBeDisabled();
    expect(postSignedRequest).toHaveBeenCalledWith({
      action: 'groups/list',
      path: '/admin/groups/list',
      body: { sessionId: SESSION_ID },
    });
    fireEvent.click(chosen);
    expect(chosen).toBeChecked();
    expect(chosen).toBeEnabled();
    expect(screen.getByText(/Only selected groups and session admins/)).toBeVisible();
    expect(screen.getByTestId('ce-setup-summary-access')).toHaveTextContent('Group access');
    expect(screen.getByTestId(E2E_TESTIDS.SETUP_ENCRYPTION)).toBeDisabled();
    fireEvent.click(chosen);
    expect(chosen).toBeChecked();
    fireEvent.click(screen.getByRole('button', { name: 'Keep restriction' }));
    expect(chosen).toBeChecked();
    expect(posted.some((entry) => String(entry.url).endsWith('/admin/set-config'))).toBe(false);
    await act(async () => {
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
    });
    const write = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
    const rule = {
      match: 'any',
      conditions: [
        { kind: 'worker_role', role: 'admin' },
        { kind: 'worker_group', groupIds: ['north'] },
      ],
    };
    expect(onAccessSaved).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionModeProfile: expect.objectContaining({
          storage: expect.objectContaining({
            payloadAccessControl: expect.objectContaining({ accessConditions: rule }),
          }),
        }),
      }),
    );
    expect(write?.body).toMatchObject({
      config: {
        sessionModeProfile: {
          results: { visibility: 'participant_aggregate' },
          storage: { payloadAccessControl: { accessConditions: rule } },
        },
        storageProfile: { payloadAccessControl: { accessConditions: rule } },
      },
    });
  });

  it('shares eligible earlier questions in one tick, leaving restricted items alone', async () => {
    const profile = defaultSessionSetupProfile();
    profile.results.visibility = 'participant_aggregate';
    setSessionAccessGroups(profile, ['north']);
    const config = workerConfig({ sessionModeProfile: profile, groupJoinChoices: true });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    const one = { id: 'q1', prompt: 'Where do you read?', ref: 'ref1', canEdit: true, canShare: true, history: [] };
    const two = { ...one, id: 'q2', prompt: 'What should change?', ref: 'ref2' };
    const locked = { ...one, id: 'q3', prompt: 'Restricted question', canEdit: false, canShare: false };
    mockWordingList
      .mockResolvedValueOnce([one, two, locked])
      .mockResolvedValueOnce([
        { ...one, canShare: false, ref: 'new-ref' },
        { ...two, canShare: false, ref: 'newer-ref' },
        locked,
      ]);
    let confirm!: () => void;
    mockShareQuestions.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        confirm = resolve;
      }),
    );
    renderPage({ show: 'questions', sessionConfig: config });
    fireEvent.click(await screen.findByRole('button', { name: 'Published questions' }));
    const allow = await screen.findByRole('checkbox', { name: 'Let invitees to north read existing questions (2)' });
    const panel = within(screen.getByTestId('ce-published-questions'));
    expect(panel.getAllByRole('checkbox')).toHaveLength(1);
    expect(allow).not.toBeChecked();
    expect(panel.queryByRole('button', { name: /Share questions/ })).toBeNull();
    expect(allow).toHaveAccessibleDescription(/Shares immediately. Group Password links allow reading before sign-in/);
    expect(panel.getAllByText('Included when sharing')).toHaveLength(2);
    expect(screen.getByText(locked.prompt).closest('article')).not.toHaveTextContent('Included when sharing');
    expect(mockShareQuestions).not.toHaveBeenCalled();
    fireEvent.click(allow);
    expect(allow).toBeDisabled();
    expect(allow).toBeChecked();
    expect(panel.getByText('Sharing questions…')).toBeVisible();
    expect(panel.queryByRole('button', { name: /Share questions/ })).toBeNull();
    expect(panel.queryByText('Questions shared with invitees.')).toBeNull();
    expect(mockShareQuestions).toHaveBeenCalledTimes(1);
    await act(async () => confirm());
    expect(await screen.findByText('Questions shared with invitees.')).toBeVisible();
    expect(mockShareQuestions).toHaveBeenCalledWith(expect.objectContaining({ account: ADMIN }), [one, two]);
    expect(panel.queryByRole('checkbox')).toBeNull();
    expect(mockWordingSave).not.toHaveBeenCalled();
  });

  it('confirms a successful share on a second read without repeating the write', async () => {
    const profile = defaultSessionSetupProfile();
    setSessionAccessGroups(profile, ['north']);
    const config = workerConfig({ sessionModeProfile: profile, groupJoinChoices: true });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    const question = { id: 'q1', prompt: 'Which book?', ref: 'ref1', canEdit: true, canShare: true, history: [] };
    mockWordingList
      .mockResolvedValueOnce([question])
      .mockRejectedValueOnce(new Error('interrupted'))
      .mockResolvedValueOnce([{ ...question, ref: 'new-ref', canShare: false }]);
    mockShareQuestions.mockResolvedValueOnce(undefined);
    renderPage({ show: 'questions', sessionConfig: config });
    fireEvent.click(await screen.findByRole('button', { name: 'Published questions' }));
    const allow = await screen.findByRole('checkbox', { name: /Let invitees to north read existing questions/ });
    expect(screen.queryByText('Included when sharing')).not.toBeInTheDocument();
    fireEvent.click(allow);
    expect(await screen.findByText('Questions shared with invitees.')).toBeVisible();
    expect(screen.queryByText(/Couldn’t confirm all/)).toBeNull();
    expect(mockShareQuestions).toHaveBeenCalledTimes(1);
    expect(mockWordingList).toHaveBeenCalledTimes(3);
  });

  it('shows only the unconfirmed questions on retry and never repeats the share automatically', async () => {
    const profile = defaultSessionSetupProfile();
    setSessionAccessGroups(profile, ['north']);
    const config = workerConfig({ sessionModeProfile: profile, groupJoinChoices: true });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    const first = { id: 'q1', prompt: 'Which book?', ref: 'ref1', canEdit: true, canShare: true, history: [] };
    const other = { ...first, id: 'q2', prompt: 'Which author?', ref: 'ref2' };
    const shared = { ...first, ref: 'new-ref', canShare: false };
    mockWordingList
      .mockResolvedValueOnce([first, other])
      .mockResolvedValueOnce([shared, other])
      .mockResolvedValueOnce([shared, { ...other, ref: 'latest', canShare: false }]);
    mockShareQuestions.mockRejectedValueOnce(new Error('interrupted')).mockResolvedValueOnce(undefined);
    renderPage({ show: 'questions', sessionConfig: config });
    fireEvent.click(await screen.findByRole('button', { name: 'Published questions' }));
    const allow = await screen.findByRole('checkbox', { name: /Let invitees to north read existing questions \(2\)/ });
    expect(screen.queryByText('Included when sharing')).not.toBeInTheDocument();
    fireEvent.click(allow);
    const retry = await screen.findByRole('checkbox', { name: /Let invitees to north read existing questions \(1\)/ });
    expect(retry).not.toBeChecked();
    expect(screen.getByText(/Couldn’t confirm all questions/)).toBeVisible();
    expect(screen.getByText('Included when sharing').closest('article')).toHaveTextContent(other.prompt);
    expect(mockShareQuestions).toHaveBeenCalledTimes(1);
    fireEvent.click(retry);
    expect(await screen.findByText('Questions shared with invitees.')).toBeVisible();
    expect(screen.queryByText('Included when sharing')).not.toBeInTheDocument();
    expect(mockShareQuestions).toHaveBeenLastCalledWith(expect.objectContaining({ account: ADMIN }), [other]);
  });

  it('requires separate sharing approval when changing an earlier question under a group rule', async () => {
    const profile = defaultSessionSetupProfile();
    profile.results.visibility = 'participant_aggregate';
    setSessionAccessGroups(profile, ['north']);
    const config = workerConfig({ sessionModeProfile: profile, groupJoinChoices: true });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    const old = {
      id: 'q1',
      prompt: 'Where?',
      ref: 'ref1',
      canEdit: true,
      canShare: true,
      choices: ['Here', 'There'],
      history: [],
    };
    mockWordingList
      .mockResolvedValueOnce([old])
      .mockResolvedValueOnce([{ ...old, ref: 'new-ref', prompt: 'Where exactly?', canShare: false }]);
    mockWordingSave.mockResolvedValueOnce('new-ref');
    renderPage({ show: 'questions', sessionConfig: config });
    fireEvent.click(await screen.findByRole('button', { name: 'Published questions' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit wording' }));
    fireEvent.change(screen.getByLabelText('New wording'), { target: { value: 'Where exactly?' } });
    const button = screen.getByRole('button', { name: 'Save wording' });
    expect(button).toBeDisabled();
    expect(screen.getByText('Here · There')).toBeInTheDocument();
    const share = screen.getByRole('checkbox', { name: /Share this wording with invitees to north/i });
    expect(share).not.toBeChecked();
    fireEvent.click(share);
    fireEvent.click(button);
    expect(await screen.findByText('Wording saved.')).toBeVisible();
    expect(mockWordingSave).toHaveBeenCalledWith(
      expect.anything(),
      { ...old, shareWithInvitees: true },
      'Where exactly?',
    );
  });

  it('reviews a wording correction separately from drafts, then shows its history', async () => {
    const current = { id: 'q1', prompt: 'First wording?', createdAtMs: 1, ref: 'first', canEdit: true, history: [] };
    mockWordingList
      .mockResolvedValueOnce([current])
      .mockResolvedValueOnce([{ ...current, prompt: 'New wording?', ref: 'second', history: [current] }]);
    mockWordingSave.mockRejectedValueOnce(new Error('question_correction_stale')).mockResolvedValueOnce('second');
    renderPage({ show: 'questions' });
    expect(mockWordingList).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'Published questions' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit wording' }));
    const field = screen.getByLabelText('New wording');
    expect(field).toHaveFocus();
    expect(field).toHaveValue('First wording?');
    const publish = screen.getByRole('button', { name: 'Save wording' });
    expect(publish).toBeDisabled();
    fireEvent.change(field, { target: { value: 'New wording?' } });
    expect(mockWordingSave).not.toHaveBeenCalled();
    expect(publish).toBeEnabled();
    fireEvent.click(publish);
    expect(await screen.findByText(/changed since you opened/)).toBeInTheDocument();
    expect(field).toHaveValue('New wording?');
    expect(mockWordingSave).toHaveBeenCalledWith(expect.objectContaining({ account: ADMIN }), current, 'New wording?');
    fireEvent.click(publish);
    expect(await screen.findByText('Wording saved.')).toBeInTheDocument();
    expect(screen.getByText('New wording?')).toBeInTheDocument();
    fireEvent.click(screen.getByText('History'));
    expect(screen.getByText('First wording?')).toBeInTheDocument();
    expect(mockPublishQuestions).not.toHaveBeenCalled();
    expect(posted.some((entry) => String(entry.url).endsWith('/admin/set-config'))).toBe(false);
  });

  it('shows no correction editor to a participant or a signed-out visitor', async () => {
    for (const account of [OTHER_ACCOUNT, '']) {
      const view = renderPage({ show: 'questions', account, loginComplete: !!account });
      await act(async () => {});
      expect(screen.queryByText('Published questions')).not.toBeInTheDocument();
      view.unmount();
    }
    expect(mockWordingList).not.toHaveBeenCalled();
  });

  it('keeps a question edited while the questions upload', async () => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-template-import'));
    fireEvent.change(screen.getByTestId('ce-template-paste'), {
      target: {
        value: JSON.stringify({
          format: 'ce.session-template/v1',
          questions: [
            { prompt: 'Adapting institutions deserves investment.', type: 'binary' },
            { prompt: 'Cities should plant more trees.', type: 'binary' },
          ],
        }),
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    fireEvent.click(screen.getByTestId('ce-template-import-apply'));
    fireEvent.click(screen.getByTestId(`${E2E_TESTIDS.SETUP_MORE_PREFIX}questions`));

    mockPublishQuestions.mockRejectedValueOnce(new Error('Question upload failed.'));
    fireEvent.click(screen.getByTestId('ce-setup-questions-publish'));
    await screen.findByText('Question upload failed.');
    expect(screen.getByTestId('ce-setup-questions-publish')).toHaveTextContent('Add 2 questions');

    let finishUpload: (value: unknown) => void = () => {};
    mockPublishQuestions.mockReturnValue(
      new Promise((resolve) => {
        finishUpload = resolve;
      }),
    );
    fireEvent.click(screen.getByTestId('ce-setup-questions-publish'));
    await screen.findByText('Adding…');
    const second = within(screen.getAllByTestId('ce-setup-question')[1]);
    fireEvent.click(second.getByRole('button', { name: 'Edit suggested question' }));
    const prompt = second.getByRole('textbox', { name: 'Edit suggested question' });
    fireEvent.change(prompt, { target: { value: 'Cities should plant shade trees.' } });
    await act(async () => {
      finishUpload({ uploadedQuestions: [{}, {}] });
    });

    expect(await screen.findByText('Added 2 questions.')).toBeInTheDocument();
    const kept = within(screen.getByTestId('ce-setup-question')).getByRole('textbox', {
      name: 'Edit suggested question',
    });
    expect(kept).toBe(prompt);
    expect(kept).toHaveFocus();
    expect(kept).toHaveValue('Cities should plant shade trees.');
    expect(screen.getByTestId('ce-setup-questions-publish')).toHaveTextContent('Add 1 question to the session');
  });

  it('opens the session in the app, and leaves the group recorder link to the console’s Share part', async () => {
    renderPage();
    const open = await screen.findByRole('link', { name: 'Open the session' });
    expect(open).toHaveAttribute('data-ce-control-appearance', 'raised');
    // It opens the session in the app, so the page and an unlocked account key stay.
    expect(open).toHaveAttribute('data-app-link');
    expect(screen.queryByTestId('ce-settings-group-recorder-link')).not.toBeInTheDocument();
  });

  it('sends an admin opening /settings to the console’s Settings part, on the same Worker', async () => {
    window.history.replaceState({}, '', '/session/town-hall/settings');
    renderPage({ embedded: false });
    await waitFor(() => expect(window.location.pathname).toBe('/admin'));
    const params = new URLSearchParams(window.location.search);
    expect(params.get('part')).toBe('settings');
    expect(params.get('worker')).toBe(WORKER);
    expect(screen.queryByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE)).not.toBeInTheDocument();
    window.history.replaceState({}, '', '/');
  });

  it('leaves anyone who isn’t an admin on /settings, reading it as the About page', async () => {
    window.history.replaceState({}, '', '/session/edit-salon/settings');
    renderPage({ embedded: false, account: OTHER_ACCOUNT });
    expect(await screen.findByRole('heading', { name: 'About this session', level: 1 })).toBeInTheDocument();
    await act(async () => {});
    expect(window.location.pathname).toBe('/session/edit-salon/settings');
    window.history.replaceState({}, '', '/');
  });

  it('explains on /settings, rather than sending to the console, when the session’s settings can’t be edited', async () => {
    window.history.replaceState({}, '', '/session/edit-salon/settings');
    renderPage({ embedded: false, sessionConfig: workerConfig({ sessionModeProfile: undefined }) });
    expect(await screen.findByTestId('ce-settings-unsupported')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/session/edit-salon/settings');
    window.history.replaceState({}, '', '/');
  });

  it('sends the API keys link to the Worker secrets row of the console’s Hosting part', async () => {
    renderPage();
    const keys = await screen.findByRole('link', { name: 'Admin' });
    const url = new URL(keys.getAttribute('href') || '');
    expect(url.pathname).toBe('/admin');
    expect(url.searchParams.get('part')).toBe('hosting');
    expect(url.searchParams.get('open')).toBe('workerSecrets');
  });

  it('is a board in the console: sections open with Edit, and the console says which of them show', async () => {
    const view = renderPage();
    const page = screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_PAGE);
    // Settings shows every section but Questions; Content shows Questions alone. The same page serves both, so
    // an edit made under one is still there, unsaved, under the other.
    expect(page.querySelector('[data-show]')).toHaveAttribute('data-show', 'settings');
    // On the board the template's buttons say what they do.
    expect(await screen.findByRole('button', { name: 'Export as template' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import template' })).toBeInTheDocument();
    const more = screen.getByTestId('ce-setup-more-hosting');
    expect(more).toHaveTextContent('Edit');
    fireEvent.click(more);
    expect(more).toHaveTextContent('Done');
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Typed' } });
    view.rerender(
      <SessionSettingsPage
        embedded
        show="questions"
        account={ADMIN}
        loginComplete
        toggleLoginModal={jest.fn()}
        sessionSlug="edit-salon"
        sessionConfig={workerConfig()}
        workerOrigin={WORKER}
      />,
    );
    expect(page.querySelector('[data-show]')).toHaveAttribute('data-show', 'questions');
    expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME)).toHaveValue('Typed');
    // Questions alone shows the question lists too, which nothing else in the console reaches.
    expect(screen.getByTestId('ce-settings-default-filters')).toBeInTheDocument();
  });

  it('reads the Worker’s copy again when the console changed the session, keeping unsaved edits', async () => {
    const props = {
      embedded: true,
      account: ADMIN,
      loginComplete: true,
      toggleLoginModal: jest.fn(),
      sessionSlug: 'edit-salon',
      sessionConfig: workerConfig(),
      workerOrigin: WORKER,
    };
    const view = render(<SessionSettingsPage {...props} />);
    await waitFor(() => expect(mockFetchBootstrap).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Typed first' } });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig({ sessionInfo: 'Changed in the console.' })));
    view.rerender(<SessionSettingsPage {...props} revision={1} />);
    await waitFor(() => expect(mockFetchBootstrap).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME)).toHaveValue('Typed first');
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent('Name');
    expect(screen.getByTestId('ce-settings-content-changes')).not.toHaveTextContent('Description');
  });

  it('keeps More and Less, and shows every section, away from the console', async () => {
    renderPage({ embedded: false, account: OTHER_ACCOUNT });
    expect(await screen.findByRole('heading', { name: 'About this session', level: 1 })).toBeInTheDocument();
    expect(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_PAGE).querySelector('[data-show]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument();
  });

  it('edits AI only when the Worker says it merges ai, keeping a saved model that is not offered', async () => {
    const ai = {
      models: {
        fast: { provider: 'openai', model: 'gpt-legacy-fast' },
        thinking: { provider: 'openai', model: 'gpt-5' },
      },
      reasoningEffort: 'low',
      taskReasoningEffort: { generate: 'medium' },
    };
    renderPage({ sessionConfig: workerConfig({ ai }) });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    expect(screen.getByTestId('ce-settings-ai-locked')).toHaveTextContent('this Session Worker is older');
    expect(screen.queryByTestId('ce-setup-ai-fast')).not.toBeInTheDocument();
    cleanup();

    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig({ ai, setConfigMergesAi: true })));
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    expect(screen.getByTestId('ce-setup-ai-fast')).toHaveValue('gpt-legacy-fast');
    expect(screen.getByTestId('ce-settings-ai-task-generate')).toHaveValue('medium');
    fireEvent.change(screen.getByTestId('ce-setup-ai-effort'), { target: { value: 'high' } });
    fireEvent.change(screen.getByTestId('ce-settings-ai-task-new'), { target: { value: 'interview-map' } });
    fireEvent.click(screen.getByTestId('ce-settings-ai-task-add'));
    expect(screen.getByTestId('ce-settings-authority-changes')).toHaveTextContent('AI models and effort');

    await act(async () => {
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
    });
    const write = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
    expect((write?.body as Record<string, unknown>).config).toEqual({
      ai: { reasoningEffort: 'high', taskReasoningEffort: { generate: 'medium', 'interview-map': 'high' } },
    });
  });

  it('lets the Session Agent answer on Cloudflare only on a Worker with the AI binding', async () => {
    const models = {
      fast: { provider: 'openai', model: 'gpt-5.6-terra' },
      thinking: { provider: 'openai', model: 'gpt-5.6-sol' },
    };
    const config = workerConfig({
      ai: { models },
      setConfigMergesAi: true,
      sessionAgentReady: true,
      sessionAgent: { audiences: [] },
    });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    renderPage({ sessionConfig: config });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    });
    expect(mockRunsWorkersAi).toHaveBeenCalledWith(WORKER, 'edit-salon', undefined);
    expect(screen.getByTestId('ce-setup-session-agent')).toBeChecked();
    const providers = () =>
      [...(screen.getByTestId('ce-ai-session-agent-provider') as HTMLSelectElement).options].map((o) => o.value);
    expect(providers()).not.toContain('cloudflare');
    cleanup();

    mockUpsertBootstrap.mockClear();
    mockRunsWorkersAi.mockResolvedValue(true);
    renderPage({ sessionConfig: config });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    await waitFor(() => expect(providers()).toContain('cloudflare'));
    fireEvent.change(screen.getByTestId('ce-ai-session-agent-provider'), { target: { value: 'cloudflare' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
    });
    // The Worker merges ai one level deep, so models go whole and unticking later removes the entry.
    const write = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
    expect((write?.body as Record<string, unknown>).config).toEqual({
      ai: { models: { ...models, 'session-agent': { provider: 'workers-ai', model: '@cf/zai-org/glm-5.3' } } },
    });
  });

  it('keeps each use on its own provider, and the Session Agent’s own model, when an AI field is edited', async () => {
    const models = {
      fast: { provider: 'anthropic', model: 'claude-sonnet-5-5' },
      thinking: { provider: 'openrouter', model: 'deepseek/deepseek-v4-pro' },
      'session-agent': { provider: 'openai', model: 'gpt-6.1-sol' },
    };
    const config = workerConfig({
      ai: { models },
      setConfigMergesAi: true,
      sessionAgentReady: true,
      sessionAgent: { audiences: [] },
    });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    renderPage({ sessionConfig: config });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    });
    // Each row shows what is saved, the thinking model with its own provider's list.
    expect(screen.getByTestId('ce-setup-ai-thinking-provider')).toHaveValue('openrouter');
    expect(screen.getByTestId('ce-setup-ai-thinking')).toHaveValue('deepseek/deepseek-v4-pro');
    expect(screen.getByTestId('ce-ai-session-agent-provider')).toHaveValue('openai');
    expect(screen.getByTestId('ce-setup-ai-agent')).toHaveValue('gpt-6.1-sol');
    fireEvent.change(screen.getByTestId('ce-setup-ai-fast'), { target: { value: 'claude-haiku-5-5' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
    });
    const write = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
    expect((write?.body as Record<string, unknown>).config).toEqual({
      ai: { models: { ...models, fast: { provider: 'anthropic', model: 'claude-haiku-5-5' } } },
    });
  });

  it('shows the Session Agent’s model row for a session with only group agents on', async () => {
    const models = {
      fast: { provider: 'openai', model: 'gpt-5.6-terra' },
      thinking: { provider: 'openai', model: 'gpt-5.6-sol' },
    };
    const open = async (extra: Record<string, unknown>) => {
      const config = workerConfig({ ai: { models }, setConfigMergesAi: true, sessionAgentReady: true, ...extra });
      mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
      renderPage({ sessionConfig: config });
      await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
      await act(async () => {
        fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
      });
    };
    // Neither is on: nothing answers with that model, so there is no row.
    await open({});
    expect(screen.queryByTestId('ce-ai-session-agent-provider')).not.toBeInTheDocument();
    cleanup();
    mockUpsertBootstrap.mockClear();
    // Group agents answer with it even with the session's own agent off.
    await open({ groupAgents: { answers: 'general' } });
    expect(screen.getByTestId('ce-setup-session-agent')).not.toBeChecked();
    expect(screen.getByTestId('ce-ai-session-agent-provider')).toHaveValue('openai');
  });

  it('offers OpenRouter only on a Worker that keeps it to zero-data-retention providers', async () => {
    const onOpenRouter = { provider: 'openrouter', model: 'z-ai/glm-5.4' };
    const config = workerConfig({
      ai: { models: { fast: { provider: 'openai', model: 'gpt-5.6-terra' }, thinking: onOpenRouter } },
      setConfigMergesAi: true,
    });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    mockKeepsOpenRouterZdr.mockResolvedValue(false);
    renderPage({ sessionConfig: config });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    });
    const choice = (id: string) =>
      [...(screen.getByTestId(id) as HTMLSelectElement).options].find((option) => option.value === 'openrouter');
    // An older Worker sends OpenRouter no filter: no use moves onto it, and one already there stays as saved.
    expect(await screen.findByTestId('ce-settings-ai-openrouter-old-worker')).toHaveTextContent('Update the Worker');
    expect(choice('ce-setup-ai-provider')).toBeDisabled();
    expect(choice('ce-setup-ai-thinking-provider')).toBeEnabled();
    expect(screen.getByTestId('ce-setup-ai-thinking')).toHaveValue('z-ai/glm-5.4');
    cleanup();

    mockKeepsOpenRouterZdr.mockResolvedValue(true);
    renderPage({ sessionConfig: config });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    });
    await waitFor(() => expect(choice('ce-setup-ai-provider')).toBeEnabled());
    expect(screen.queryByTestId('ce-settings-ai-openrouter-old-worker')).not.toBeInTheDocument();
  });

  it('keeps a saved Cloudflare choice changeable on a Worker without the binding, and leaving it removes it', async () => {
    const models = {
      fast: { provider: 'openai', model: 'gpt-5.6-terra' },
      thinking: { provider: 'openai', model: 'gpt-5.6-sol' },
    };
    const config = workerConfig({
      ai: { models: { ...models, 'session-agent': { provider: 'workers-ai', model: '@cf/zai-org/glm-5.3' } } },
      setConfigMergesAi: true,
      sessionAgentReady: true,
      sessionAgent: { audiences: [] },
    });
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(config));
    renderPage({ sessionConfig: config });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    });
    const provider = screen.getByTestId('ce-ai-session-agent-provider');
    expect(provider).toHaveValue('cloudflare');
    expect(screen.getByTestId('ce-ai-session-agent-cloudflare-redeploy')).toHaveTextContent('Redeploy the Worker');
    fireEvent.change(provider, { target: { value: 'openai' } });
    expect(screen.queryByTestId('ce-ai-session-agent-cloudflare-redeploy')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
    });
    const write = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
    expect((write?.body as Record<string, unknown>).config).toEqual({ ai: { models } });
  });

  it('shows the ID lists read-only, with the reason, on an older Worker', async () => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-questions'));
    expect(screen.getByTestId('ce-settings-lists-locked')).toHaveTextContent('this Session Worker is older');
    expect(screen.getByTestId('ce-settings-list-BLOCKED_QUESTION_IDS')).toHaveAttribute('readonly');
    expect(screen.getByTestId('ce-settings-default-filters')).not.toHaveAttribute('readonly');
  });

  it('edits the question list settings in the Questions section and saves them without a sign-out', async () => {
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig({ setConfigMergesAi: true })));
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    expect(screen.queryByTestId('ce-settings-lists-locked')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ce-settings-list-BLOCKED_QUESTION_IDS')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ce-setup-more-questions'));
    fireEvent.change(screen.getByTestId('ce-settings-list-BLOCKED_QUESTION_IDS'), { target: { value: 'q-1\nq-2' } });
    fireEvent.change(screen.getByTestId('ce-settings-default-filters'), { target: { value: 'tag=housing' } });
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent('Hidden questions');
    expect(screen.getByTestId('ce-settings-authority-changes')).toHaveTextContent('Default filters');

    fireEvent.change(screen.getByTestId('ce-settings-default-filters'), { target: { value: '{"selectedTags":' } });
    expect(screen.getByText(/Default filters must be a JSON object/)).toBeInTheDocument();
    expect(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE)).toBeDisabled();
  });

  it('offers the results admin list only on a Worker that builds atlases', async () => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-results'));
    expect(screen.queryByTestId('ce-setting-results-admins')).not.toBeInTheDocument();
  });

  it('sets the AI daily limit under AI, with its “?”, merging it through set-limits without a sign-out', async () => {
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig({ limits: { perWalletPerDay: 300 } })));
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    const field = await screen.findByTestId('ce-settings-ai-daily-limit');
    expect(field).toHaveValue(null);
    expect(document.getElementById(field.getAttribute('aria-describedby') || '')).toHaveTextContent(
      'Saving or reading answers, transcription and voice interview connections aren’t counted.',
    );
    fireEvent.change(field, { target: { value: '25' } });
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent('AI requests per person a day');
    expect(screen.queryByTestId('ce-settings-authority-changes')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Reverse Alignment' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
    });
    await waitFor(() => expect(screen.getByTestId('ce-settings-status')).toHaveTextContent('Settings saved.'));
    // set-config replaces limits whole, so the limit goes alone to set-limits, which merges it.
    const writes = posted.filter((entry) => String(entry.url).includes('/admin/'));
    expect(writes.map((entry) => [String(entry.url).replace(WORKER, ''), entry.body])).toEqual([
      [
        '/admin/set-config',
        { sessionSlug: 'edit-salon', config: { sessionName: 'Reverse Alignment' }, signature: '0xsigned' },
      ],
      ['/admin/set-limits', { sessionSlug: 'edit-salon', limits: { aiPerWalletPerDay: 25 }, signature: '0xsigned' }],
    ]);
  });

  it('has no AI daily limit on a Worker that does not count one', async () => {
    mockCountsAiLimit.mockResolvedValue(false);
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    });
    expect(mockCountsAiLimit).toHaveBeenCalledWith(WORKER, 'edit-salon', undefined);
    expect(document.getElementById('ce-setup-questions-prompt')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-settings-ai-daily-limit')).not.toBeInTheDocument();
  });

  it.each([25, 30])('retries only the latest limit (%i) after a partial save', async (retryLimit) => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    global.fetch = jest.fn(async (url: unknown, init: RequestInit = {}) => {
      posted.push({ url: String(url), body: JSON.parse(String(init.body || '{}')) });
      const refused = String(url).endsWith('/admin/set-limits');
      return {
        ok: !refused,
        status: refused ? 400 : 200,
        json: async () => (refused ? { error: 'Limit refused.' } : { ok: true }),
      } as Response;
    }) as unknown as typeof fetch;
    fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    fireEvent.change(await screen.findByTestId('ce-settings-ai-daily-limit'), { target: { value: '25' } });
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Reverse Alignment' } });
    mockFetchBootstrap.mockClear();
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig({ sessionName: 'Reverse Alignment' })));
    await act(async () => {
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
      fireEvent.change(screen.getByTestId('ce-settings-ai-daily-limit'), { target: { value: String(retryLimit) } });
    });
    await waitFor(() =>
      expect(screen.getByTestId('ce-settings-status')).toHaveTextContent(
        'Other settings saved. The AI limit wasn’t: Limit refused.',
      ),
    );
    expect(mockFetchBootstrap).toHaveBeenCalled();
    expect(posted.filter((entry) => String(entry.url).includes('/admin/')).map((entry) => entry.body)).toEqual([
      { sessionSlug: 'edit-salon', config: { sessionName: 'Reverse Alignment' }, signature: '0xsigned' },
      { sessionSlug: 'edit-salon', limits: { aiPerWalletPerDay: 25 }, signature: '0xsigned' },
    ]);
    // The name is saved; the AI limit stays typed, ready to save again.
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent(
      /^Keeps everyone signed inAI requests per person a day$/,
    );
    expect(screen.getByTestId('ce-settings-ai-daily-limit')).toHaveValue(retryLimit);
    fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
    await waitFor(() =>
      expect(posted.filter((entry) => String(entry.url).endsWith('/admin/set-limits'))).toHaveLength(2),
    );
    expect(posted.filter((entry) => String(entry.url).endsWith('/admin/set-config'))).toHaveLength(1);
    expect(posted.filter((entry) => String(entry.url).endsWith('/admin/set-limits'))[1].body).toMatchObject({
      limits: { aiPerWalletPerDay: retryLimit },
    });
  });

  describe('a save that fails part way', () => {
    const refuse = (path: string) => {
      global.fetch = jest.fn(async (url: unknown, init: RequestInit = {}) => {
        posted.push({ url: String(url), body: JSON.parse(String(init.body || '{}')) });
        const refused = String(url).endsWith(path);
        return {
          ok: !refused,
          status: refused ? 400 : 200,
          json: async () => (refused ? { error: 'Refused.' } : { ok: true }),
        } as Response;
      }) as unknown as typeof fetch;
    };
    const edit = async ({ name = '', limit = '', beforeSave = () => {} }) => {
      renderPage();
      await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
      beforeSave();
      fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
      if (limit) fireEvent.change(screen.getByTestId('ce-settings-ai-daily-limit'), { target: { value: limit } });
      if (name) fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: name } });
      await act(async () => {
        fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
      });
    };
    const writes = () => posted.filter((entry) => String(entry.url).includes('/admin/')).map((entry) => entry.url);

    it('reports a refused AI limit as not saved when nothing else was', async () => {
      refuse('/admin/set-limits');
      await edit({ limit: '25' });
      await waitFor(() => expect(screen.getByTestId('ce-settings-status')).toHaveTextContent('Refused.'));
      expect(screen.getByTestId('ce-settings-status')).not.toHaveTextContent('saved');
      expect(writes()).toEqual([`${WORKER}/admin/set-limits`]);
    });

    it('says both what saved and that reloading failed after a partial save', async () => {
      refuse('/admin/set-limits');
      await edit({
        limit: '25',
        name: 'Reverse Alignment',
        beforeSave: () => mockFetchBootstrap.mockRejectedValue(new Error('Worker unreachable.')),
      });
      await waitFor(() =>
        expect(screen.getByTestId('ce-settings-status')).toHaveTextContent(
          'Other settings saved. The AI limit wasn’t: Refused. Reloading them failed: Worker unreachable.',
        ),
      );
      expect(screen.getByTestId('ce-settings-ai-daily-limit')).toHaveValue(25);
      await act(async () => {
        fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
      });
      expect(writes()).toEqual(['set-config', 'set-limits', 'set-limits'].map((path) => `${WORKER}/admin/${path}`));
    });

    it('sends no AI limit when the other settings are refused', async () => {
      refuse('/admin/set-config');
      await edit({ limit: '25', name: 'Reverse Alignment' });
      await waitFor(() => expect(screen.getByTestId('ce-settings-status')).toHaveTextContent('Refused.'));
      expect(writes()).toEqual([`${WORKER}/admin/set-config`]);
    });

    it('can revert an accepted change while the post-save reload is failing', async () => {
      renderPage();
      await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
      const save = screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE);
      const input = screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      fireEvent.change(input, { target: { value: 'Edited' } });
      mockFetchBootstrap.mockRejectedValueOnce(new Error('Worker unreachable.'));
      fireEvent.click(save);
      fireEvent.change(input, { target: { value: 'Edit salon' } });
      await waitFor(() => expect(screen.getByTestId('ce-settings-status')).toHaveTextContent('Settings saved.'));
      expect(input).toHaveValue('Edit salon');
      expect(save).toBeEnabled();
      await act(async () => {
        fireEvent.click(save);
      });
      expect(writes()).toEqual([`${WORKER}/admin/set-config`, `${WORKER}/admin/set-config`]);
    });

    it('says the settings saved when only reloading them fails', async () => {
      refuse('/never');
      await edit({
        name: 'Reverse Alignment',
        beforeSave: () => mockFetchBootstrap.mockRejectedValue(new Error('Worker unreachable.')),
      });
      await waitFor(() =>
        expect(screen.getByTestId('ce-settings-status')).toHaveTextContent(
          'Settings saved. Reloading them failed: Worker unreachable.',
        ),
      );
      const save = screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE);
      expect(save).toBeDisabled();
      fireEvent.change(screen.getByTestId('ce-settings-ai-daily-limit'), { target: { value: '25' } });
      await act(async () => {
        fireEvent.click(save);
      });
      expect(writes()).toEqual([`${WORKER}/admin/set-config`, `${WORKER}/admin/set-limits`]);
    });
  });

  it('offers the Session Agent only on a Worker that answers it, and says why otherwise', async () => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    expect(screen.queryByTestId('ce-setup-session-agent')).not.toBeInTheDocument();
    expect(screen.getByTestId('ce-settings-session-agent-locked')).toHaveTextContent(
      'this Session Worker is older and refuses it. Update the Worker to use it.',
    );
    cleanup();

    mockUpsertBootstrap.mockClear();
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig({ sessionAgentReady: true })));
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    expect(screen.getByTestId('ce-setup-session-agent')).not.toBeChecked();
    expect(screen.queryByTestId('ce-settings-session-agent-locked')).not.toBeInTheDocument();
  });

  it('offers members-only results only on a Worker that shows them', async () => {
    const membersOption = () =>
      within(screen.getByTestId(E2E_TESTIDS.SETUP_RESULTS_VISIBILITY)).getByRole('option', {
        name: 'Session members see all answers',
      });
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-results'));
    expect(membersOption()).toBeDisabled();
    cleanup();

    mockUpsertBootstrap.mockClear();
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig({ memberResults: true })));
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-results'));
    expect(membersOption()).toBeEnabled();
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.SETUP_RESULTS_VISIBILITY), {
      target: { value: 'session_member_full' },
    });
    expect(screen.getByTestId(E2E_TESTIDS.SETUP_RESULTS_VISIBILITY)).toHaveValue('session_member_full');
  });

  it('offers usernames for signed-out visitors only on a Worker that shows them, saved without a sign-out', async () => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-results'));
    expect(mockShowsPublicNames).toHaveBeenCalledWith(WORKER, workerConfig().slug, undefined);
    expect(screen.queryByTestId('ce-settings-names-public')).not.toBeInTheDocument();
    cleanup();

    mockUpsertBootstrap.mockClear();
    mockShowsPublicNames.mockResolvedValue(true);
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-results'));
    // Off unless turned on, a short label, and the description behind its "?".
    const box = await screen.findByTestId('ce-settings-names-public');
    expect(box).not.toBeChecked();
    expect(screen.getByLabelText('Show usernames to signed-out visitors')).toBe(box);
    expect(box).toHaveAttribute('aria-describedby', 'ce-settings-names-public-help');
    fireEvent.click(box);
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent(
      'Show usernames to signed-out visitors',
    );
    expect(screen.queryByTestId('ce-settings-authority-changes')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
    });
    const write = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
    expect(write?.body).toEqual({
      sessionSlug: workerConfig().slug,
      config: { namesPublic: true },
      signature: '0xsigned',
    });
  });

  it('saves interview settings with the hidden ones as they were stored', async () => {
    // Each hidden here because its parent is off or set otherwise. (What the AI may use for group suggestions is
    // left out: the save drops it while suggestions are off, hidden or not.)
    const interviewMode = {
      ...workerConfig().interviewMode,
      openingMode: 'owner',
      openingPrompt: 'What should change?',
      autoRegenerate: true,
      allowManualRefresh: false,
      researchDetail: 'full',
      keepDraftTextForAdmins: true,
      questionGrowthPercent: 35,
      fidelityMinimumPeople: 10,
    };
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig({ interviewMode })));
    renderPage({ sessionConfig: workerConfig({ interviewMode }) });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-participation'));
    expect(screen.queryByLabelText('Keep AI draft text for admins')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Regenerate opening when the question bank grows')).not.toBeInTheDocument();
    // The steering prompt sits with the other prompts, under AI.
    expect(screen.queryByLabelText('Interview steering prompt')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
    fireEvent.click(screen.getByRole('button', { name: 'Preview Interview steering prompt' }));
    expect(screen.getByText(/Ask one short question at a time/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Interview steering prompt'), { target: { value: 'Listen first.' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
    });
    const write = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
    expect((write?.body as { config: { interviewMode: unknown } }).config.interviewMode).toEqual(
      expect.objectContaining({ ...interviewMode, steeringPrompt: 'Listen first.' }),
    );
  });

  it('offers manual input only on a Worker that takes it, apart from the agent switches', async () => {
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    expect(mockTakesManualInput).toHaveBeenCalledWith(WORKER, workerConfig().slug, undefined);
    expect(screen.queryByTestId('ce-settings-manual-input')).not.toBeInTheDocument();
    cleanup();

    // Shown with agent access turned off, as it doesn't depend on it.
    mockUpsertBootstrap.mockClear();
    mockFetchBootstrap.mockResolvedValue(bootstrapOf(workerConfig({ agentParticipationEnabled: false })));
    mockHasAgentSignIn.mockResolvedValue(true);
    mockTakesManualInput.mockResolvedValue(true);
    renderPage();
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    // Off unless turned on, a short label, and the description behind its "?".
    const box = await screen.findByTestId('ce-settings-manual-input');
    expect(screen.getByTestId('ce-settings-agent-participation')).not.toBeChecked();
    expect(screen.queryByTestId('ce-settings-agent-sign-in-links')).not.toBeInTheDocument();
    expect(box).not.toBeChecked();
    expect(screen.getByLabelText('Manual input')).toBe(box);
    expect(box).toHaveAttribute('aria-describedby', 'ce-settings-manual-input-help');
    fireEvent.click(box);
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent('Manual input');
    expect(screen.queryByTestId('ce-settings-authority-changes')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
    });
    const write = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
    expect(write?.body).toEqual({
      sessionSlug: workerConfig().slug,
      config: { manualInputEnabled: true },
      signature: '0xsigned',
    });
  });

  it('adds and removes results admins and saves them without a sign-out', async () => {
    const existing = `0x${'cd'.repeat(20)}`;
    const added = `0x${'AB'.repeat(20)}`;
    mockFetchBootstrap.mockResolvedValue(
      bootstrapOf(
        workerConfig({ debateAtlas: true, resultsAdminAddresses: [existing.toUpperCase().replace('0X', '0x')] }),
      ),
    );
    const onResultsAdminsSaved = jest.fn();
    renderPage({ onResultsAdminsSaved });
    await waitFor(() => expect(mockUpsertBootstrap).toHaveBeenCalled());
    fireEvent.click(screen.getByTestId('ce-setup-more-results'));
    const list = screen.getByTestId('ce-setting-results-admins-list');
    expect(within(list).getByText(existing)).toBeInTheDocument();
    // The help names everything a results admin may start in Results.
    expect(
      screen.getByText(
        /^They can build the debate atlas and the risk matrix, and update the Session Agent, in Results\./,
      ),
    ).toBeInTheDocument();
    // A stored list in other letter case is not an edit.
    expect(screen.queryByTestId('ce-settings-content-changes')).not.toBeInTheDocument();

    const input = screen.getByTestId('ce-setting-results-admins');
    fireEvent.change(input, { target: { value: '0x1234' } });
    fireEvent.click(screen.getByTestId('ce-setting-results-admins-add'));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an address');
    fireEvent.change(input, { target: { value: existing } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByRole('alert')).toHaveTextContent('already a results admin');

    fireEvent.change(input, { target: { value: ` ${added} ` } });
    fireEvent.click(screen.getByTestId('ce-setting-results-admins-add'));
    expect(input).toHaveValue('');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: `Remove ${existing}` }));
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent('Results admins');
    expect(screen.queryByTestId('ce-settings-authority-changes')).not.toBeInTheDocument();
    const save = screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE);
    expect(save).toHaveTextContent(/^Save$/);

    expect(onResultsAdminsSaved).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(save);
    });
    await waitFor(() => expect(screen.getByTestId('ce-settings-status')).toHaveTextContent('Settings saved.'));
    expect(onResultsAdminsSaved).toHaveBeenCalledWith([added.toLowerCase()]);
    const write = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
    expect(write?.body).toEqual({
      sessionSlug: 'edit-salon',
      config: { resultsAdminAddresses: [added.toLowerCase()] },
      signature: '0xsigned',
    });
  });

  it('keeps typed edits when the Worker’s copy arrives after them', async () => {
    let resolveBootstrap: (value: unknown) => void = () => {};
    mockFetchBootstrap.mockReturnValue(new Promise((resolve) => (resolveBootstrap = resolve)));
    renderPage();
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Typed first' } });
    await act(async () => {
      resolveBootstrap(bootstrapOf(workerConfig({ sessionInfo: 'Saved elsewhere.' })));
    });
    expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME)).toHaveValue('Typed first');
    expect(screen.getByTestId('ce-settings-content-changes')).toHaveTextContent('Name');
    expect(screen.getByTestId('ce-settings-content-changes')).not.toHaveTextContent('Description');
  });

  it('drops a Worker copy that arrives after the page moved to another session', async () => {
    const otherWorker = 'https://other-salon.example.workers.dev';
    const other = workerConfig({ slug: 'other-salon', sessionName: 'Other salon', corsWorkerUrl: otherWorker });
    let resolveEarlier: (value: unknown) => void = () => {};
    mockFetchBootstrap
      .mockReturnValueOnce(new Promise((resolve) => (resolveEarlier = resolve)))
      .mockResolvedValueOnce({ ...bootstrapOf(other), sessionSlug: 'other-salon', workerOrigin: otherWorker });
    let resolveFiles: (value: unknown) => void = () => {};
    mockListContextSources.mockReturnValueOnce(new Promise((resolve) => (resolveFiles = resolve)));
    const view = renderPage();
    fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Local edits' } });
    view.rerender(
      <SessionSettingsPage
        embedded
        account={ADMIN}
        loginComplete
        toggleLoginModal={jest.fn()}
        key="other-salon" // MainSite keys settings by slug, Worker and session ID.
        sessionSlug="other-salon"
        sessionConfig={other}
        workerOrigin={otherWorker}
      />,
    );
    await waitFor(() => expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME)).toHaveValue('Other salon'));

    await act(async () => {
      resolveEarlier(bootstrapOf(workerConfig({ sessionName: 'Edit salon, late' })));
      resolveFiles([{ id: 'late', kind: 'file', title: 'late.pdf', lockedGroupIds: [] }]);
    });
    fireEvent.click(screen.getByTestId('ce-setup-more-context'));
    expect(screen.getByTestId('ce-context-sources')).not.toHaveTextContent('late.pdf');
    expect(screen.getByTestId(E2E_TESTIDS.SETUP_TEMPLATE_EXPORT)).toBeEnabled();
    expect(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME)).toHaveValue('Other salon');
    expect(mockUpsertBootstrap).toHaveBeenCalledTimes(1);
    expect(mockUpsertBootstrap).toHaveBeenCalledWith(expect.objectContaining({ slug: 'other-salon' }));
  });

  describe('an on-chain session', () => {
    const registryConfig = (registry: Record<string, unknown> = {}) => {
      const profile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.TRUSTLESS_PUBLIC_DECENTRALIZED);
      return {
        slug: 'edit-salon',
        sessionId: '1f1f1f1f-1f1f-1f1f-1f1f-1f1f1f1f1f1f',
        networkChainId: 11155420,
        sessionName: 'Chain salon',
        corsWorkerUrl: WORKER,
        sessionModeProfile: profile,
        blockLimits: { start: 100, end: null },
        contracts: { surveys: { address: `0x${'f1'.repeat(20)}`, chainId: 11155420 } },
        ai: { models: { fast: { provider: 'openai', model: 'gpt-5' } }, reasoningEffort: 'low' },
        __registry: {
          registryChainId: 11155420,
          chainId: 11155420,
          metadataURI: 'ar://old-metadata',
          encryptedMetadataURI: '',
          adminAddress: ADMIN,
          sessionIdHex: SESSION_ID,
          metadataLoadState: 'loaded',
          metadataDefaultedContractKeys: [],
          ...registry,
        },
      };
    };

    beforeEach(() => {
      mockUploadMetadata.mockResolvedValue({ metadataUri: 'ar://new-metadata' });
      mockUpdateMetadataOnChain.mockResolvedValue({ ok: true, txHash: '0xmetadatahash' });
      mockReadWallet.mockResolvedValue({ address: ADMIN, chainId: 11155420 });
    });

    it('offers the note on where the data goes, which the registry keeps without asking a Worker', async () => {
      renderPage({ sessionConfig: registryConfig(), workerOrigin: '' });
      fireEvent.click(await screen.findByTestId('ce-setup-more-participation'));
      expect(screen.getByLabelText('Where the data goes')).toBeInTheDocument();
    });

    it('has no AI daily limit, which only a Session Worker counts', async () => {
      renderPage({ sessionConfig: registryConfig(), workerOrigin: '' });
      fireEvent.click(await screen.findByTestId('ce-setup-more-ai'));
      expect(screen.getByTestId('ce-setup-ai-fast')).toBeInTheDocument();
      expect(screen.queryByTestId('ce-settings-ai-daily-limit')).not.toBeInTheDocument();
    });

    it('uses the same sections, adds the chain fields, and saves through the registry step by step', async () => {
      renderPage({ sessionConfig: registryConfig(), workerOrigin: '' });
      expect(mockFetchBootstrap).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('ce-setup-more-hosting'));
      expect(screen.getByTestId('ce-settings-registry-chain')).toHaveTextContent('11155420');
      expect(screen.getByTestId('ce-settings-block-start')).toHaveValue('100');
      fireEvent.click(screen.getByTestId('ce-setup-more-ai'));
      expect(screen.getByTestId('ce-setup-ai-fast')).toHaveValue('gpt-5');
      expect(screen.getByTestId('ce-settings-chain-needs')).toHaveTextContent('11155420');

      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Renamed' } });
      fireEvent.change(screen.getByTestId('ce-settings-faucet-amount'), { target: { value: '0.0005' } });
      await act(async () => {
        fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
      });

      await waitFor(() => expect(screen.getByTestId('ce-settings-status')).toHaveTextContent('Saved on chain.'));
      expect(mockUploadMetadata.mock.calls[0][0]).toMatchObject({
        sessionName: 'Renamed',
        faucet: { amountEth: '0.0005' },
      });
      expect(mockUpdateMetadataOnChain).toHaveBeenCalledWith(
        expect.objectContaining({ chainId: 11155420, slug: 'edit-salon', metadataURI: 'ar://new-metadata' }),
      );
      expect(mockUpsertRegistryCache).toHaveBeenCalled();
      const steps = within(screen.getByTestId('ce-settings-chain-steps')).getAllByRole('listitem');
      expect(steps.map((step) => step.getAttribute('data-state'))).toEqual(['done', 'done', 'done', 'done', 'done']);
      expect(screen.getByTestId('ce-settings-chain-tx')).toHaveAttribute(
        'href',
        expect.stringContaining('/tx/0xmetadatahash'),
      );
      const sync = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
      expect((sync?.body as Record<string, unknown>).config).toMatchObject({ sessionName: 'Renamed' });
      expect(mockSignAdminAction).toHaveBeenCalledWith(
        expect.objectContaining({ sessionAuthorityMode: 'evm_registry_canonical', sessionId: undefined }),
      );
      expect(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE)).toBeDisabled();
    });

    it('keeps post-submit edits while the registry update is pending', async () => {
      renderPage({ sessionConfig: registryConfig(), workerOrigin: '' });
      const name = screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME);
      const save = screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE);
      fireEvent.change(name, { target: { value: 'First edit' } });
      fireEvent.click(save);
      fireEvent.change(name, { target: { value: 'Second edit' } });
      await screen.findByText('Saved on chain.');
      expect(mockUploadMetadata.mock.calls[0][0]).toMatchObject({ sessionName: 'First edit' });
      expect(name).toHaveValue('Second edit');
      expect(save).toBeEnabled();
      expect(mockListContextSources).not.toHaveBeenCalled();
    });

    const save = async () => {
      await act(async () => {
        fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
      });
    };

    const failFirstSync = async () => {
      mockSignAdminAction.mockRejectedValueOnce(new Error('No reply.'));
      renderPage({ sessionConfig: registryConfig(), workerOrigin: '' });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Renamed' } });
      await save();
      await screen.findByTestId('ce-settings-retry-sync');
      fireEvent.click(screen.getByTestId('ce-setup-more-hosting'));
      fireEvent.change(screen.getByTestId('ce-settings-faucet-amount'), { target: { value: '0.0005' } });
    };

    it('sends unsynced fields with the next successful on-chain save', async () => {
      await failFirstSync();
      await save();
      await screen.findByText('Saved on chain.');
      const sync = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
      expect((sync?.body as Record<string, unknown>).config).toMatchObject({ sessionName: 'Renamed' });
      expect(screen.queryByTestId('ce-settings-retry-sync')).not.toBeInTheDocument();
    });

    it('keeps the last sync retry when a later upload fails before the registry write', async () => {
      await failFirstSync();
      mockUploadMetadata.mockRejectedValueOnce(new Error('Upload offline.'));
      await save();
      await screen.findByText('Upload offline.');
      fireEvent.click(screen.getByTestId('ce-settings-retry-sync'));
      await screen.findByText('Saved on chain. The Session Worker is synced now.');
      expect(mockUpdateMetadataOnChain).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE)).toBeEnabled();
    });

    it('keeps a failed Worker sync and retries it without saving on chain again', async () => {
      mockSignAdminAction.mockRejectedValueOnce(new Error('Admin authorization failed.'));
      renderPage({ sessionConfig: registryConfig(), workerOrigin: '' });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Renamed' } });
      await act(async () => {
        fireEvent.click(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE));
      });
      await waitFor(() =>
        expect(screen.getByTestId('ce-settings-status')).toHaveTextContent(
          'The Session Worker didn’t sync: Admin authorization failed.',
        ),
      );
      expect(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE)).toBeDisabled();

      await act(async () => {
        fireEvent.click(screen.getByTestId('ce-settings-retry-sync'));
      });
      await waitFor(() =>
        expect(screen.getByTestId('ce-settings-status')).toHaveTextContent('The Session Worker is synced now.'),
      );
      const sync = posted.find((entry) => String(entry.url).endsWith('/admin/set-config'));
      expect((sync?.body as Record<string, unknown>).config).toMatchObject({ sessionName: 'Renamed' });
      expect(screen.queryByTestId('ce-settings-retry-sync')).not.toBeInTheDocument();
      expect(mockUploadMetadata).toHaveBeenCalledTimes(1);
      expect(mockUpdateMetadataOnChain).toHaveBeenCalledTimes(1);
    });

    it('names the wallet it needs', () => {
      renderPage({ sessionConfig: registryConfig(), account: '0x00000000000000000000000000000000000000cc' });
      expect(screen.getByTestId('ce-settings-admin-only')).toHaveTextContent(`registry admin, ${ADMIN},`);
      expect(screen.getByTestId('ce-settings-admin-only')).toHaveTextContent(
        'You’re signed in as 0x00000000000000000000000000000000000000cc.',
      );
      cleanup();
      renderPage({ sessionConfig: registryConfig(), account: '', loginComplete: false });
      const adminOnly = screen.getByTestId('ce-settings-admin-only');
      expect(adminOnly).toHaveTextContent(`Sign in with the session’s registry admin wallet, ${ADMIN},`);
      expect(within(adminOnly).getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
    });

    it('refuses to save synthesized contract addresses until the admin confirms them', () => {
      renderPage({
        sessionConfig: registryConfig({ metadataLoadState: 'unavailable', metadataDefaultedContractKeys: ['surveys'] }),
      });
      fireEvent.change(screen.getByTestId(E2E_TESTIDS.WIZARD_SESSION_NAME), { target: { value: 'Renamed' } });
      expect(screen.getByText('Correct the contract addresses or confirm them before saving.')).toBeInTheDocument();
      expect(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE)).toBeDisabled();
      fireEvent.click(screen.getByTestId('ce-setup-more-hosting'));
      expect(screen.getByTestId('ce-settings-metadata-unavailable')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('ce-settings-contracts-checked'));
      expect(screen.getByTestId(E2E_TESTIDS.SESSION_SETTINGS_SAVE)).toBeEnabled();
    });
  });

  it('says when a session’s profile cannot be edited here', () => {
    renderPage({
      sessionConfig: workerConfig({ sessionModeProfile: { profileVersion: 1, authority: { mode: 'other' } } }),
    });
    expect(screen.getByTestId('ce-settings-unsupported')).toBeInTheDocument();
    expect(mockFetchBootstrap).not.toHaveBeenCalled();
  });
});
