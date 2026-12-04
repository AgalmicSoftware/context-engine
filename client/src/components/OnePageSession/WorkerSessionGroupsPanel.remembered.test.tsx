import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import { resolveWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery.js';
import {
  getWorkerSessionToken,
  subscribeWorkerSessionToken,
  WorkerSignInNeededError,
} from '../../utilities/worker/workerAuth';
import { rememberGroups } from '../../utilities/worker/rememberedGroups';
import { adoptTokenCaches } from '../../utilities/worker/workerAuthTokenCache';
import WorkerSessionGroupsPanel from './WorkerSessionGroupsPanel';

const mockMembershipPanel = jest.fn();

jest.mock('../../utilities/worker/workerAuth', () => {
  const actual = jest.requireActual<typeof import('../../utilities/worker/workerAuth')>(
    '../../utilities/worker/workerAuth',
  );
  return {
    buildSignedAdminActionAuth: jest.fn(),
    getWorkerSessionToken: jest.fn(),
    subscribeWorkerSessionToken: jest.fn(() => () => {}),
    isWorkerSignInNeededError: actual.isWorkerSignInNeededError,
    WorkerSignInNeededError: actual.WorkerSignInNeededError,
  };
});
jest.mock('./WorkerGroupMembershipPanel', () => (props: { workerToken?: string }) => {
  mockMembershipPanel(props);
  return <div data-testid="membership-panel">{props.workerToken}</div>;
});

const mockGetWorkerSessionToken = getWorkerSessionToken as jest.MockedFunction<typeof getWorkerSessionToken>;
const mockSubscribe = subscribeWorkerSessionToken as jest.MockedFunction<typeof subscribeWorkerSessionToken>;

const MEMBER = '0x00000000000000000000000000000000000000Bb';
const sessionConfig = {
  slug: 'remembered-groups',
  sessionIdHex: '0x33333333333333333333333333333333',
  corsWorkerUrl: 'https://remembered-worker.example',
  adminAddress: '0x00000000000000000000000000000000000000aa',
  networkChainId: 11155420,
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
};
const session = {
  sessionId: resolveWorkerCanonicalSessionIdHex(sessionConfig),
  sessionSlug: 'remembered-groups',
};

const publicProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
publicProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
publicProfile.storage.payloadAccessControl = { gate: 'none', encryption: 'none' };
publicProfile.encryption = { mode: 'none' };
publicProfile.results.visibility = 'public_full_if_storage_public';
publicProfile.export.scope = 'all_session';

const renderPanel = (account = MEMBER, props: Partial<React.ComponentProps<typeof WorkerSessionGroupsPanel>> = {}) =>
  render(
    <WorkerSessionGroupsPanel
      account={account}
      provider="passkey"
      networkChainId={11155420}
      sessionConfig={sessionConfig}
      sessionSlug="remembered-groups"
      showCreate={false}
      {...props}
    />,
  );

describe('WorkerSessionGroupsPanel remembered groups', () => {
  beforeEach(() => {
    localStorage.clear();
    adoptTokenCaches(MEMBER);
    rememberGroups(MEMBER, session, [
      { groupId: 'g1', label: 'Readers' },
      { groupId: 'g2', label: 'Makers' },
    ]);
  });
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('shows the remembered groups as the page loads without asking, and Sign in asks', async () => {
    mockGetWorkerSessionToken.mockRejectedValueOnce(new WorkerSignInNeededError());
    renderPanel();

    const remembered = screen.getByTestId('ce-session-worker-groups-remembered');
    expect(remembered.textContent).toContain('Your groups, remembered in this browser.');
    expect(screen.getByText('Readers')).toBeTruthy();
    expect(screen.getByText('Makers')).toBeTruthy();
    expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(1);
    expect(mockGetWorkerSessionToken.mock.calls[0][0]).toEqual(expect.objectContaining({ prompt: false }));

    const signIn = await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.queryByText('Authenticating with the session…')).toBeNull();
    expect(mockSubscribe).toHaveBeenCalled();

    mockGetWorkerSessionToken.mockResolvedValueOnce('member-token');
    fireEvent.click(signIn);
    expect(mockGetWorkerSessionToken.mock.calls[1][0]).toEqual(expect.objectContaining({ prompt: true }));
    expect(await screen.findByText('member-token')).toBeTruthy();
    expect(screen.queryByTestId('ce-session-worker-groups-remembered')).toBeNull();
  });

  it('loads the groups afresh after a sign-in elsewhere on the page', async () => {
    mockGetWorkerSessionToken.mockRejectedValueOnce(new WorkerSignInNeededError());
    renderPanel();
    await screen.findByRole('button', { name: 'Sign in' });

    mockGetWorkerSessionToken.mockResolvedValueOnce('elsewhere-token');
    const onSignIn = mockSubscribe.mock.calls[mockSubscribe.mock.calls.length - 1][0];
    await act(async () => onSignIn());

    expect(mockGetWorkerSessionToken.mock.calls[1][0]).toEqual(expect.objectContaining({ prompt: false }));
    expect(await screen.findByText('elsewhere-token')).toBeTruthy();
  });

  it('shows the groups straight away while a held sign-in loads them', async () => {
    mockGetWorkerSessionToken.mockResolvedValueOnce('held-token');
    renderPanel();

    expect(screen.getByText('Readers')).toBeTruthy();
    expect(await screen.findByText('held-token')).toBeTruthy();
    expect(screen.queryByText('Readers')).toBeNull();
  });

  it('asks as before with nothing remembered for this account', async () => {
    mockGetWorkerSessionToken.mockResolvedValueOnce('other-token');
    renderPanel('0x00000000000000000000000000000000000000cc');

    expect(screen.queryByTestId('ce-session-worker-groups-remembered')).toBeNull();
    await waitFor(() => expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(1));
    expect(mockGetWorkerSessionToken.mock.calls[0][0]).toEqual(expect.objectContaining({ prompt: true }));
  });

  it('shows only the live list, never the remembered one beside it, once a declined sign-in shows public groups', async () => {
    mockGetWorkerSessionToken.mockRejectedValueOnce(new WorkerSignInNeededError());
    renderPanel(MEMBER, { sessionConfig: { ...sessionConfig, sessionModeProfile: publicProfile } });
    const signIn = await screen.findByRole('button', { name: 'Sign in' });
    expect(screen.getByText('Readers')).toBeTruthy();

    mockGetWorkerSessionToken.mockRejectedValueOnce(new Error('The passkey prompt was dismissed.'));
    fireEvent.click(signIn);
    expect(await screen.findByTestId('membership-panel')).toBeTruthy();
    expect(screen.queryByTestId('ce-session-worker-groups-remembered')).toBeNull();
    expect(screen.queryByText('Readers')).toBeNull();
  });

  it('asks as before for a link to one group, so that group opens', async () => {
    mockGetWorkerSessionToken.mockResolvedValueOnce('linked-token');
    renderPanel(MEMBER, { requestedGroupId: 'g9', inlineDetails: true });

    expect(screen.queryByTestId('ce-session-worker-groups-remembered')).toBeNull();
    await waitFor(() => expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(1));
    expect(mockGetWorkerSessionToken.mock.calls[0][0]).toEqual(expect.objectContaining({ prompt: true }));
    expect(await screen.findByText('linked-token')).toBeTruthy();
  });

  it('offers Sign in, never a blank panel, when a sign-in it asked for still needs one', async () => {
    mockGetWorkerSessionToken.mockRejectedValueOnce(new WorkerSignInNeededError());
    renderPanel('0x00000000000000000000000000000000000000cc');

    expect(await screen.findByText('Sign in to view or join this session’s groups.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(screen.queryByTestId('ce-session-worker-groups-remembered')).toBeNull();
  });
});
