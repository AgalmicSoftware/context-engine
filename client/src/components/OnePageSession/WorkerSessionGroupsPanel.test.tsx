import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import { buildSignedAdminActionAuth, getWorkerSessionToken } from '../../utilities/worker/workerAuth';
import {
  dispatchWorkerGroupsChanged,
  subscribeWorkerGroupsChanged,
  type WorkerGroupsChangedDetail,
} from '../../utilities/worker/workerGroupChangeEvents';
import { postSignedAdminWorkerRequest } from '../../utilities/worker/signedAdminWorkerRequest';
import WorkerSessionGroupsPanel from './WorkerSessionGroupsPanel';

const mockMembershipPanel = jest.fn();
const mockParticipantCreatePanel = jest.fn();

jest.mock('../../utilities/worker/workerAuth', () => ({
  buildSignedAdminActionAuth: jest.fn(),
  getWorkerSessionToken: jest.fn(),
}));
const mockWorkerGroupChangeListeners = new Set<(detail: WorkerGroupsChangedDetail) => void>();

jest.mock('../../utilities/worker/workerGroupChangeEvents', () => ({
  dispatchWorkerGroupsChanged: jest.fn((detail: WorkerGroupsChangedDetail) => {
    mockWorkerGroupChangeListeners.forEach((listener) => listener(detail));
    return detail;
  }),
  subscribeWorkerGroupsChanged: jest.fn((listener: (detail: WorkerGroupsChangedDetail) => void) => {
    mockWorkerGroupChangeListeners.add(listener);
    return () => mockWorkerGroupChangeListeners.delete(listener);
  }),
}));
jest.mock('../../utilities/worker/signedAdminWorkerRequest', () => ({
  postSignedAdminWorkerRequest: jest.fn(),
}));
jest.mock('./WorkerGroupMembershipPanel', () => (props: unknown) => {
  mockMembershipPanel(props);
  return <div data-testid="membership-panel">Memberships</div>;
});
jest.mock('./WorkerParticipantGroupCreatePanel', () => (props: unknown) => {
  mockParticipantCreatePanel(props);
  return <div data-testid="participant-create-panel">Participant create</div>;
});

const mockGetWorkerSessionToken = getWorkerSessionToken as jest.MockedFunction<typeof getWorkerSessionToken>;
const mockBuildSignedAdminActionAuth = buildSignedAdminActionAuth as jest.MockedFunction<
  typeof buildSignedAdminActionAuth
>;
const mockPostSignedAdminWorkerRequest = postSignedAdminWorkerRequest as jest.MockedFunction<
  typeof postSignedAdminWorkerRequest
>;
const mockDispatchWorkerGroupsChanged = dispatchWorkerGroupsChanged as jest.MockedFunction<
  typeof dispatchWorkerGroupsChanged
>;
const mockSubscribeWorkerGroupsChanged = subscribeWorkerGroupsChanged as jest.MockedFunction<
  typeof subscribeWorkerGroupsChanged
>;

const ADMIN = '0x00000000000000000000000000000000000000aa';
const SESSION_ID = '0x11111111111111111111111111111111';
const OTHER_SESSION_ID = '0x22222222222222222222222222222222';
const sessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
const publicSessionModeProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
publicSessionModeProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
publicSessionModeProfile.storage.payloadAccessControl = { gate: 'none', encryption: 'none' };
publicSessionModeProfile.encryption = { mode: 'none' };
publicSessionModeProfile.results.visibility = 'public_full_if_storage_public';
publicSessionModeProfile.export.scope = 'all_session';
const sessionConfig = {
  slug: 'demo-sh',
  sessionIdHex: SESSION_ID,
  corsWorkerUrl: 'https://demo-sh-worker.example',
  adminAddress: ADMIN,
  networkChainId: 11155420,
  sessionModeProfile,
};

describe('WorkerSessionGroupsPanel', () => {
  beforeEach(() => {
    mockBuildSignedAdminActionAuth.mockResolvedValue({
      address: ADMIN,
      signature: '0xsigned',
      action: 'groups/list',
      slug: 'demo-sh',
      bodyHash: '0xbody',
      nonce: 'nonce',
      audience: 'https://demo-sh-worker.example',
      expiration: 2_000_000_000,
    });
    mockPostSignedAdminWorkerRequest.mockImplementation(async (args) => {
      await args.signAdminAction?.({
        action: String(args.action || ''),
        body: args.body || {},
        chainId: 11155420,
        workerUrl: String(args.workerUrl || ''),
      });
      const baseUrl = String(args.workerUrl || '');
      if (args.action === 'groups/create') {
        const group = (args.body?.group || {}) as Record<string, unknown>;
        const data = {
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'demo-sh',
          group: {
            groupId: 'created-group',
            sessionSlug: 'demo-sh',
            label: String(group.label || ''),
            description: String(group.description || ''),
            imageUrl: String(group.imageUrl || ''),
            joinMode: group.joinMode === 'open' ? 'open' : 'admin_add',
            memberVisibility: ['members', 'session'].includes(String(group.memberVisibility || ''))
              ? String(group.memberVisibility)
              : 'admin_only',
          },
        };
        return {
          baseUrl,
          response: new Response(JSON.stringify(data), { status: 200 }),
          data,
        };
      }
      const data = { ok: true, sessionId: SESSION_ID, sessionSlug: 'demo-sh', groups: [] };
      return {
        baseUrl,
        response: new Response(JSON.stringify(data), { status: 200 }),
        data,
      };
    });
  });

  afterEach(() => {
    mockWorkerGroupChangeListeners.clear();
    jest.clearAllMocks();
  });

  it.each([
    [1200, true],
    [-200, true],
    [100, false],
  ])('reveals an opened creation panel at y=%s only when needed', async (top, shouldScroll) => {
    const scroll = jest.fn();
    const originalScroll = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scroll;
    const bounds = jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
      top,
      bottom: top + 600,
      height: 600,
      left: 0,
      right: 300,
      width: 300,
      x: 0,
      y: top,
      toJSON: () => ({}),
    });
    let callback: FrameRequestCallback | undefined;
    const frame = jest.spyOn(window, 'requestAnimationFrame').mockImplementation((next) => {
      callback = next;
      return 1;
    });
    try {
      const props = {
        account: ADMIN,
        provider: 'wagmi',
        networkChainId: 11155420,
        sessionConfig,
        sessionSlug: 'demo-sh',
        scrollToCreate: true,
      };
      const view = render(<WorkerSessionGroupsPanel {...props} showCreate={false} />);
      expect(frame).not.toHaveBeenCalled();
      view.rerender(<WorkerSessionGroupsPanel {...props} showCreate={true} />);
      await act(async () => {
        callback?.(0);
      });
      expect(scroll).toHaveBeenCalledTimes(shouldScroll ? 1 : 0);
      view.rerender(<WorkerSessionGroupsPanel {...props} showCreate={false} />);
      expect(scroll).toHaveBeenCalledTimes(shouldScroll ? 1 : 0);
    } finally {
      frame.mockRestore();
      bounds.mockRestore();
      HTMLElement.prototype.scrollIntoView = originalScroll;
    }
  });

  it('hands a link’s group to the membership panel', async () => {
    mockGetWorkerSessionToken.mockResolvedValue('worker-session-token');
    const onRequestedGroupHandled = jest.fn();
    render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={sessionConfig}
        sessionSlug="demo-sh"
        showCreate={false}
        inlineDetails
        requestedGroupId="table-3"
        onRequestedGroupHandled={onRequestedGroupHandled}
      />,
    );
    expect(await screen.findByTestId('membership-panel')).toBeInTheDocument();
    expect(mockMembershipPanel).toHaveBeenLastCalledWith(
      expect.objectContaining({ inlineDetails: true, requestedGroupId: 'table-3', onRequestedGroupHandled }),
    );
  });

  it('loads the worker credential and creates through the real native admin component for the exact session', async () => {
    mockGetWorkerSessionToken.mockResolvedValue('worker-session-token');

    render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={sessionConfig}
        sessionSlug="demo-sh"
        showCreate={true}
      />,
    );

    expect(await screen.findByTestId('membership-panel')).toBeInTheDocument();
    expect(screen.getByTestId('ce-admin-worker-groups')).toBeInTheDocument();
    expect(mockMembershipPanel).toHaveBeenCalledWith(
      expect.objectContaining({
        workerUrl: 'https://demo-sh-worker.example',
        workerToken: 'worker-session-token',
        canReadGroups: true,
        sessionId: SESSION_ID,
        sessionSlug: 'demo-sh',
      }),
    );
    expect(mockGetWorkerSessionToken).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionSlug: 'demo-sh',
        workerUrl: 'https://demo-sh-worker.example',
        context: expect.objectContaining({ chainId: 1 }),
      }),
    );
    fireEvent.change(screen.getByTestId('ce-admin-worker-group-create-label'), {
      target: { value: 'Native reviewers' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));
    await waitFor(() =>
      expect(mockPostSignedAdminWorkerRequest).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'groups/create',
          path: '/admin/groups/create',
          workerUrl: 'https://demo-sh-worker.example',
          body: expect.objectContaining({
            sessionId: SESSION_ID,
            group: expect.objectContaining({ label: 'Native reviewers' }),
          }),
        }),
      ),
    );
    expect(await screen.findByText('Group created.')).toBeInTheDocument();
    expect(mockDispatchWorkerGroupsChanged).toHaveBeenCalledWith({
      sessionSlug: 'demo-sh',
      sessionId: SESSION_ID,
    });
    expect(mockBuildSignedAdminActionAuth).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'groups/create',
        body: expect.objectContaining({ sessionId: SESSION_ID }),
        slug: 'demo-sh',
        workerUrl: 'https://demo-sh-worker.example',
        context: expect.objectContaining({ chainId: 1 }),
      }),
    );
    expect(screen.queryByLabelText(/network|contract address|rpc|gas|mint/i)).not.toBeInTheDocument();
  });

  it('offers Manage group on a group’s page to its admins and the session’s, where the Worker lets them run it', async () => {
    const MEMBER = '0x00000000000000000000000000000000000000bb';
    const GROUP_ADMIN = '0x00000000000000000000000000000000000000cc';
    const group = {
      groupId: 'hosts',
      sessionSlug: 'demo-sh',
      label: 'Hosts',
      joinMode: 'open',
      memberVisibility: 'session',
      adminAddresses: [GROUP_ADMIN],
    };
    mockGetWorkerSessionToken.mockResolvedValue('worker-session-token');
    const toolsFor = async (account: string, config: Record<string, unknown>) => {
      mockMembershipPanel.mockClear();
      const view = render(
        <WorkerSessionGroupsPanel
          account={account}
          provider="wagmi"
          networkChainId={11155420}
          sessionConfig={config}
          sessionSlug="demo-sh"
          showCreate={false}
        />,
      );
      await waitFor(() =>
        expect(mockMembershipPanel).toHaveBeenLastCalledWith(
          expect.objectContaining({ workerToken: 'worker-session-token' }),
        ),
      );
      const { renderGroupAdminTools } = mockMembershipPanel.mock.calls[mockMembershipPanel.mock.calls.length - 1][0];
      const tools = renderGroupAdminTools(group);
      view.unmount();
      return tools;
    };
    const offered = { ...sessionConfig, groupAdmins: true };
    expect(await toolsFor(MEMBER, offered)).toBeNull();
    // A Worker from before groups had several admins gives them no powers.
    expect(await toolsFor(GROUP_ADMIN, sessionConfig)).toBeNull();
    expect(await toolsFor(ADMIN, offered)).not.toBeNull();
    const before = window.location.href;
    try {
      window.history.replaceState(null, '', '/group/hosts/admin?sessionSlug=demo-sh');
      const manage = render(<div>{await toolsFor(ADMIN, offered)}</div>);
      expect(screen.getByText('Manage Hosts')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Close managing Hosts' }));
      expect(window.location.pathname + window.location.search).toBe('/group/hosts?sessionSlug=demo-sh');
      fireEvent.click(screen.getByRole('button', { name: 'Manage Hosts' }));
      expect(window.location.pathname + window.location.search).toBe('/group/hosts/admin?sessionSlug=demo-sh');
      manage.unmount();
      expect(await toolsFor(MEMBER, offered)).toBeNull();
      group.groupId = 'admin';
      window.history.replaceState(null, '', '/group/admin?sessionSlug=demo-sh&invite=example#example');
      const sameName = render(<div>{await toolsFor(ADMIN, offered)}</div>);
      fireEvent.click(screen.getByRole('button', { name: 'Manage Hosts' }));
      expect(window.location.pathname + window.location.search + window.location.hash).toBe(
        '/group/admin/admin?sessionSlug=demo-sh',
      );
      sameName.unmount();
      group.groupId = 'hosts';
    } finally {
      window.history.replaceState(null, '', before);
    }
    const tools = await toolsFor(GROUP_ADMIN.replace('cc', 'CC'), offered);

    mockPostSignedAdminWorkerRequest.mockClear();
    render(<div>{tools}</div>);
    // Viewing the page asks for no signature.
    expect(mockPostSignedAdminWorkerRequest).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Manage Hosts' }));
    expect(screen.getByRole('button', { name: 'Close managing Hosts' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Manage Hosts')).toBeInTheDocument();
    await waitFor(() =>
      expect(mockPostSignedAdminWorkerRequest).toHaveBeenCalledWith(expect.objectContaining({ action: 'groups/list' })),
    );
    expect(screen.queryByTestId('ce-admin-worker-group-create-label')).not.toBeInTheDocument();
  });

  it('forwards the session header refresh state to the membership list', async () => {
    const refreshControlTarget = document.createElement('div');
    const publicSessionConfig = {
      ...sessionConfig,
      sessionModeProfile: publicSessionModeProfile,
    };
    const { rerender } = render(
      <WorkerSessionGroupsPanel
        account=""
        provider={null}
        networkChainId={null}
        sessionConfig={publicSessionConfig}
        sessionSlug="demo-sh"
        showCreate={false}
        refreshNonce={4}
        refreshControlTarget={refreshControlTarget}
        groupIdFilter="community"
        inlineDetails
        showEmptyState={false}
        showLoadingState={false}
        showGroupDescriptions={false}
        showMembershipListHeader={false}
      />,
    );

    expect(await screen.findByTestId('membership-panel')).toBeInTheDocument();
    expect(mockMembershipPanel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        refreshNonce: 4,
        refreshControlTarget,
        groupIdFilter: 'community',
        inlineDetails: true,
        showEmptyState: false,
        showLoadingState: false,
        selectedGroupId: '',
        showDescriptions: false,
        showListHeader: false,
      }),
    );

    rerender(
      <WorkerSessionGroupsPanel
        account=""
        provider={null}
        networkChainId={null}
        sessionConfig={publicSessionConfig}
        sessionSlug="demo-sh"
        showCreate={false}
        refreshNonce={5}
        groupIdFilter="community"
        showGroupDescriptions={false}
        showMembershipListHeader={false}
      />,
    );

    expect(mockMembershipPanel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        refreshNonce: 5,
        groupIdFilter: 'community',
        showDescriptions: false,
        showListHeader: false,
      }),
    );
  });

  it('refreshes the mounted membership list after an exact worker group change event', async () => {
    render(
      <WorkerSessionGroupsPanel
        account=""
        provider={null}
        networkChainId={null}
        sessionConfig={{
          ...sessionConfig,
          sessionModeProfile: publicSessionModeProfile,
        }}
        sessionSlug="demo-sh"
        showCreate={false}
        refreshNonce={7}
      />,
    );

    expect(await screen.findByTestId('membership-panel')).toBeInTheDocument();
    expect(mockSubscribeWorkerGroupsChanged).toHaveBeenCalledTimes(1);
    expect(mockMembershipPanel).toHaveBeenLastCalledWith(expect.objectContaining({ refreshNonce: 7 }));

    act(() => {
      dispatchWorkerGroupsChanged({ sessionSlug: 'other-session', sessionId: SESSION_ID });
      dispatchWorkerGroupsChanged({ sessionSlug: 'demo-sh', sessionId: OTHER_SESSION_ID });
    });
    expect(mockMembershipPanel).toHaveBeenLastCalledWith(expect.objectContaining({ refreshNonce: 7 }));

    act(() => {
      dispatchWorkerGroupsChanged({ sessionSlug: 'demo-sh', sessionId: SESSION_ID });
    });
    await waitFor(() =>
      expect(mockMembershipPanel).toHaveBeenLastCalledWith(expect.objectContaining({ refreshNonce: 8 })),
    );
  });

  it('unsubscribes the mounted membership list from worker group change events', async () => {
    const view = render(
      <WorkerSessionGroupsPanel
        account=""
        provider={null}
        networkChainId={null}
        sessionConfig={{
          ...sessionConfig,
          sessionModeProfile: publicSessionModeProfile,
        }}
        sessionSlug="demo-sh"
        showCreate={false}
      />,
    );

    expect(await screen.findByTestId('membership-panel')).toBeInTheDocument();
    const beforeUnmountCallCount = mockMembershipPanel.mock.calls.length;
    view.unmount();

    act(() => {
      dispatchWorkerGroupsChanged({ sessionSlug: 'demo-sh', sessionId: SESSION_ID });
    });

    expect(mockMembershipPanel).toHaveBeenCalledTimes(beforeUnmountCallCount);
  });

  it('asks a signed-out visitor to sign in without rendering contract management', () => {
    const toggleLoginModal = jest.fn();
    render(
      <WorkerSessionGroupsPanel
        account=""
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={sessionConfig}
        sessionSlug="demo-sh"
        showCreate={false}
        toggleLoginModal={toggleLoginModal}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(toggleLoginModal).toHaveBeenCalledWith(true);
    expect(getWorkerSessionToken).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ce-admin-worker-groups')).not.toBeInTheDocument();
  });

  it('shows public ungated groups to a signed-out visitor independently of creation policy', () => {
    const toggleLoginModal = jest.fn();
    render(
      <WorkerSessionGroupsPanel
        account=""
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={{
          ...sessionConfig,
          sessionName: 'Demo Session',
          groupCreationPolicy: 'admin_only',
          sessionModeProfile: publicSessionModeProfile,
        }}
        sessionSlug="demo-sh"
        showCreate={true}
        toggleLoginModal={toggleLoginModal}
      />,
    );

    expect(screen.getByTestId('membership-panel')).toBeInTheDocument();
    expect(mockMembershipPanel).toHaveBeenCalledWith(
      expect.objectContaining({
        allowAnonymousGroupDiscovery: true,
        canReadGroups: true,
        sessionId: SESSION_ID,
        sessionSlug: 'demo-sh',
      }),
    );
    expect(mockGetWorkerSessionToken).not.toHaveBeenCalled();
    expect(screen.getByTestId('ce-session-worker-group-create-active-session')).toHaveTextContent('Demo Session');
    expect(screen.getByTestId('ce-session-worker-group-create-active-session')).toHaveTextContent('/demo-sh');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(toggleLoginModal).toHaveBeenCalledWith(true);
    expect(screen.queryByTestId('ce-admin-worker-groups')).not.toBeInTheDocument();
    expect(screen.queryByTestId('participant-create-panel')).not.toBeInTheDocument();
  });

  it('shows the participant creation form before login for a public participant-created session', () => {
    const toggleLoginModal = jest.fn();
    render(
      <WorkerSessionGroupsPanel
        account=""
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={{
          ...sessionConfig,
          sessionName: 'Demo Session',
          groupCreationPolicy: 'participants',
          sessionModeProfile: publicSessionModeProfile,
        }}
        sessionSlug="demo-sh"
        showCreate={true}
        toggleLoginModal={toggleLoginModal}
      />,
    );

    expect(screen.getByTestId('membership-panel')).toBeInTheDocument();
    expect(screen.getByTestId('participant-create-panel')).toBeInTheDocument();
    expect(mockParticipantCreatePanel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        authenticationRequired: true,
        participantAddress: '',
        workerToken: '',
      }),
    );
    const participantProps = mockParticipantCreatePanel.mock.calls.at(-1)?.[0] as {
      onRequestAuthentication?: () => void;
    };
    participantProps.onRequestAuthentication?.();
    expect(toggleLoginModal).toHaveBeenCalledWith(true);
    expect(mockGetWorkerSessionToken).not.toHaveBeenCalled();
  });

  it('loads durable memberships for a signed-in account on every public groups render', async () => {
    mockGetWorkerSessionToken.mockResolvedValue('public-action-token');
    const publicConfig = {
      ...sessionConfig,
      sessionName: 'Demo Session',
      groupCreationPolicy: 'participants',
      sessionModeProfile: publicSessionModeProfile,
    };
    const firstRender = render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={publicConfig}
        sessionSlug="demo-sh"
        showCreate={false}
      />,
    );

    await waitFor(() => expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(mockMembershipPanel).toHaveBeenLastCalledWith(
        expect.objectContaining({
          allowAnonymousGroupDiscovery: true,
          workerToken: 'public-action-token',
        }),
      ),
    );

    firstRender.unmount();
    render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={publicConfig}
        sessionSlug="demo-sh"
        showCreate={false}
      />,
    );

    await waitFor(() => expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(mockMembershipPanel).toHaveBeenLastCalledWith(
        expect.objectContaining({
          allowAnonymousGroupDiscovery: true,
          workerToken: 'public-action-token',
        }),
      ),
    );
  });

  it('authenticates a remembered account when the user profile requests only its memberships', async () => {
    mockGetWorkerSessionToken.mockResolvedValue('profile-membership-token');
    render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={{
          ...sessionConfig,
          sessionModeProfile: publicSessionModeProfile,
        }}
        sessionSlug="demo-sh"
        showCreate={false}
        membershipsOnly={true}
      />,
    );

    await waitFor(() => expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(mockMembershipPanel).toHaveBeenLastCalledWith(
        expect.objectContaining({
          membershipsOnly: true,
          workerToken: 'profile-membership-token',
        }),
      ),
    );
  });

  it('re-authenticates a profile membership list for the newly active Cloudflare session', async () => {
    const nextSessionConfig = {
      ...sessionConfig,
      slug: 'next-session',
      sessionIdHex: OTHER_SESSION_ID,
      corsWorkerUrl: 'https://next-session-worker.example',
    };
    mockGetWorkerSessionToken.mockResolvedValueOnce('first-session-token').mockResolvedValueOnce('next-session-token');
    const { rerender } = render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="passkey_eoa"
        networkChainId={null}
        sessionConfig={sessionConfig}
        sessionSlug="demo-sh"
        showCreate={false}
        membershipsOnly={true}
      />,
    );

    await waitFor(() =>
      expect(mockMembershipPanel).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sessionId: SESSION_ID,
          sessionSlug: 'demo-sh',
          workerToken: 'first-session-token',
        }),
      ),
    );

    rerender(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="passkey_eoa"
        networkChainId={null}
        sessionConfig={nextSessionConfig}
        sessionSlug="next-session"
        showCreate={false}
        membershipsOnly={true}
      />,
    );

    await waitFor(() =>
      expect(mockMembershipPanel).toHaveBeenLastCalledWith(
        expect.objectContaining({
          membershipsOnly: true,
          sessionId: OTHER_SESSION_ID,
          sessionSlug: 'next-session',
          workerToken: 'next-session-token',
          workerUrl: 'https://next-session-worker.example',
        }),
      ),
    );
    expect(mockGetWorkerSessionToken).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sessionConfig: nextSessionConfig,
        sessionSlug: 'next-session',
        workerUrl: 'https://next-session-worker.example',
      }),
    );
  });

  it('keeps a private session sign-in-only when participants may create groups', () => {
    const toggleLoginModal = jest.fn();
    render(
      <WorkerSessionGroupsPanel
        account=""
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={{
          ...sessionConfig,
          groupCreationPolicy: 'participants',
        }}
        sessionSlug="demo-sh"
        showCreate={true}
        toggleLoginModal={toggleLoginModal}
      />,
    );

    expect(screen.queryByTestId('membership-panel')).not.toBeInTheDocument();
    expect(screen.getByText('Sign in to view or join this session’s groups.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(toggleLoginModal).toHaveBeenCalledWith(true);
    expect(mockGetWorkerSessionToken).not.toHaveBeenCalled();
  });

  it('uses only the validated hybrid profile chain for Worker auth signing context', async () => {
    const hybridProfile = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
    hybridProfile.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    hybridProfile.evm.registryChainId = 84532;
    hybridProfile.encryption = { mode: 'lit' };
    hybridProfile.storage.payloadAccessControl = {
      ...hybridProfile.storage.payloadAccessControl,
      encryption: 'lit',
    };
    mockGetWorkerSessionToken.mockResolvedValue('hybrid-worker-token');

    render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={{
          ...sessionConfig,
          networkChainId: 11155420,
          sessionModeProfile: hybridProfile,
        }}
        sessionSlug="demo-sh"
        showCreate={false}
      />,
    );

    await waitFor(() =>
      expect(mockGetWorkerSessionToken).toHaveBeenCalledWith(
        expect.objectContaining({
          context: expect.objectContaining({ chainId: 84532 }),
        }),
      ),
    );
  });

  it('keeps a non-admin account out of the worker create panel', async () => {
    mockGetWorkerSessionToken.mockResolvedValue('worker-session-token');
    render(
      <WorkerSessionGroupsPanel
        account="0x00000000000000000000000000000000000000bb"
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={sessionConfig}
        sessionSlug="demo-sh"
        showCreate={true}
      />,
    );

    await waitFor(() => expect(getWorkerSessionToken).toHaveBeenCalled());
    expect(screen.getByText('Only the configured session admin can create groups.')).toBeInTheDocument();
    expect(screen.queryByTestId('ce-admin-worker-groups')).not.toBeInTheDocument();
    expect(screen.queryByTestId('participant-create-panel')).not.toBeInTheDocument();
  });

  it('lets a non-admin participant create when the exact session policy enables it', async () => {
    mockGetWorkerSessionToken.mockResolvedValue('participant-worker-token');
    render(
      <WorkerSessionGroupsPanel
        account="0x00000000000000000000000000000000000000bb"
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={{
          ...sessionConfig,
          sessionId: SESSION_ID,
          sessionIdHex: undefined,
          groupCreationPolicy: 'participants',
        }}
        sessionSlug="demo-sh"
        showCreate={true}
      />,
    );

    expect(await screen.findByTestId('participant-create-panel')).toBeInTheDocument();
    expect(mockParticipantCreatePanel).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: SESSION_ID,
        sessionSlug: 'demo-sh',
        workerToken: 'participant-worker-token',
        workerUrl: 'https://demo-sh-worker.example',
      }),
    );
    expect(screen.queryByTestId('ce-admin-worker-groups')).not.toBeInTheDocument();
  });

  it('keeps signed-out create-only UX editable until final authentication', () => {
    const toggleLoginModal = jest.fn();
    render(
      <WorkerSessionGroupsPanel
        account=""
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={{
          ...sessionConfig,
          sessionName: 'Demo Session',
          groupCreationPolicy: 'participants',
        }}
        sessionName="Demo Session"
        sessionSlug="demo-sh"
        showCreate={true}
        createOnly={true}
        toggleLoginModal={toggleLoginModal}
      />,
    );

    expect(screen.getByTestId('participant-create-panel')).toBeInTheDocument();
    expect(mockParticipantCreatePanel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        authenticationRequired: true,
        sessionName: 'Demo Session',
        sessionSlug: 'demo-sh',
        workerToken: '',
      }),
    );
    expect(screen.queryByText(/on-chain|contract address|gas|RPC/i)).not.toBeInTheDocument();
    const participantProps = mockParticipantCreatePanel.mock.calls.at(-1)?.[0] as {
      onRequestAuthentication?: () => void;
    };
    participantProps.onRequestAuthentication?.();
    expect(toggleLoginModal).toHaveBeenCalledWith(true);
  });

  it('does not reuse a stale worker token after the active account changes', async () => {
    let resolveFirst: (token: string) => void = () => {};
    mockGetWorkerSessionToken
      .mockImplementationOnce(() => new Promise<string>((resolve) => (resolveFirst = resolve)))
      .mockResolvedValueOnce('second-account-token');
    const { rerender } = render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={sessionConfig}
        sessionSlug="demo-sh"
        showCreate={false}
      />,
    );

    rerender(
      <WorkerSessionGroupsPanel
        account="0x00000000000000000000000000000000000000bb"
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={sessionConfig}
        sessionSlug="demo-sh"
        showCreate={false}
      />,
    );
    await waitFor(() =>
      expect(mockMembershipPanel).toHaveBeenLastCalledWith(
        expect.objectContaining({ workerToken: 'second-account-token' }),
      ),
    );

    resolveFirst('stale-first-account-token');
    await Promise.resolve();
    expect(mockMembershipPanel).toHaveBeenLastCalledWith(
      expect.objectContaining({ workerToken: 'second-account-token' }),
    );
  });

  it('does not reuse a late token when only the canonical session identity changes', async () => {
    let resolveFirstIdentity: (token: string) => void = () => {};
    mockGetWorkerSessionToken
      .mockImplementationOnce(
        () =>
          new Promise<string>((resolve) => {
            resolveFirstIdentity = resolve;
          }),
      )
      .mockResolvedValueOnce('second-identity-token');

    const { rerender } = render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={sessionConfig}
        sessionSlug="demo-sh"
        showCreate={false}
      />,
    );
    await waitFor(() => expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(1));

    rerender(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={{ ...sessionConfig, sessionIdHex: OTHER_SESSION_ID }}
        sessionSlug="demo-sh"
        showCreate={false}
      />,
    );

    await waitFor(() =>
      expect(mockMembershipPanel).toHaveBeenLastCalledWith(
        expect.objectContaining({
          sessionId: OTHER_SESSION_ID,
          sessionSlug: 'demo-sh',
          workerToken: 'second-identity-token',
          workerUrl: 'https://demo-sh-worker.example',
        }),
      ),
    );

    await act(async () => {
      resolveFirstIdentity('stale-first-identity-token');
      await Promise.resolve();
    });
    expect(mockMembershipPanel).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sessionId: OTHER_SESSION_ID,
        workerToken: 'second-identity-token',
      }),
    );
  });

  it('fails closed before authentication when the config slug is not the requested session slug', () => {
    render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={sessionConfig}
        sessionSlug="another-session"
        showCreate={true}
      />,
    );

    expect(screen.getByText(/session’s settings could not be read/i)).toBeInTheDocument();
    expect(mockGetWorkerSessionToken).not.toHaveBeenCalled();
    expect(mockMembershipPanel).not.toHaveBeenCalled();
    expect(mockPostSignedAdminWorkerRequest).not.toHaveBeenCalled();
  });

  it.each([
    ['missing', { ...sessionConfig, sessionIdHex: undefined }],
    [
      'mismatched',
      {
        ...sessionConfig,
        sessionId: OTHER_SESSION_ID,
        sessionIdHex: SESSION_ID,
      },
    ],
  ])('fails closed before authentication when the canonical session identity is %s', (_label, invalidConfig) => {
    render(
      <WorkerSessionGroupsPanel
        account={ADMIN}
        provider="wagmi"
        networkChainId={11155420}
        sessionConfig={invalidConfig}
        sessionSlug="demo-sh"
        showCreate={true}
      />,
    );

    expect(screen.getByText(/session’s settings could not be read/i)).toBeInTheDocument();
    expect(mockGetWorkerSessionToken).not.toHaveBeenCalled();
    expect(mockMembershipPanel).not.toHaveBeenCalled();
    expect(mockPostSignedAdminWorkerRequest).not.toHaveBeenCalled();
  });
});
