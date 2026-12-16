import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AgentClientLoginEnvelope } from '../../utilities/session/agentClientLogin';
import { normalizeWorkerCanonicalSessionIdHex } from '../../utilities/session/sessionWorkerDiscovery.js';
import { readRememberedGroups } from '../../utilities/worker/rememberedGroups';
import { adoptTokenCaches } from '../../utilities/worker/workerAuthTokenCache';
import WorkerGroupMembershipPanel from './WorkerGroupMembershipPanel';
import { resolveWorkerGroupJoinWindowDisplay } from './workerGroupDisplayHelpers';

const SESSION_ID = '0x11111111111111111111111111111111';
const OTHER_SESSION_ID = '0x22222222222222222222222222222222';

const createResponseDeferred = () => {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
};

const envelope: AgentClientLoginEnvelope = {
  v: 3,
  sessionId: SESSION_ID,
  sessionSlug: 'alpha',
  expiresAt: '2027-07-05T00:00:00.000Z',
  address: '0x00000000000000000000000000000000000000aa',
  capabilities: { readGroups: true },
  agentCredential: { kind: 'session_agent_browser_token', token: 'agent-browser-token' },
  workerCredential: { kind: 'session_worker_jwt', token: 'worker-jwt-token' },
  workerUrl: 'https://session-worker.example',
};

describe('WorkerGroupMembershipPanel', () => {
  beforeEach(() => {
    localStorage.clear();
    adoptTokenCaches(envelope.address);
    window.history.replaceState(
      {},
      '',
      '/session/alpha?worker=https%3A%2F%2Fworker.example&inv=must-not-copy&agentToken=must-not-copy',
    );
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: jest.fn().mockResolvedValue(undefined) },
    });
    Object.defineProperty(window, 'open', {
      configurable: true,
      value: jest.fn(),
    });
  });

  it('shows the same spinner while one group loads', () => {
    const fetchImpl = jest.fn(() => new Promise<Response>(() => undefined));

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        fetchImpl={fetchImpl as typeof fetch}
        selectedGroupId="reviewers"
      />,
    );

    expect(screen.getByRole('status')).toContainElement(screen.getByRole('img', { name: 'Loading group' }));
    expect(screen.queryByText(/Loading group/i, { ignore: 'title, script, style' })).not.toBeInTheDocument();
  });

  it('uses concise copy while the group collection is loading', () => {
    const fetchImpl = jest.fn(() => new Promise<Response>(() => undefined));

    render(<WorkerGroupMembershipPanel envelope={envelope} fetchImpl={fetchImpl as typeof fetch} />);

    // The report's centred spinner, not text, that screen readers still name.
    const status = screen.getByRole('status');
    expect(status).toHaveClass('workerGroupsLoadingState');
    expect(status).toContainElement(screen.getByRole('img', { name: 'Loading groups' }));
    expect(screen.queryByText(/Loading groups/i, { ignore: 'title, script, style' })).not.toBeInTheDocument();
    expect(screen.queryByText('Loading access groups…')).not.toBeInTheDocument();
  });

  it('can hide an empty local collection while keeping load failures visible', async () => {
    const fetchImpl = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const props = {
      allowAnonymousGroupDiscovery: true,
      canReadGroups: true,
      workerUrl: envelope.workerUrl,
      sessionId: SESSION_ID,
      sessionSlug: 'alpha',
      fetchImpl: fetchImpl as typeof fetch,
    };
    const { rerender } = render(<WorkerGroupMembershipPanel {...props} showEmptyState={false} />);
    await waitFor(() => expect(screen.queryByRole('img', { name: 'Loading groups' })).not.toBeInTheDocument());
    expect(screen.queryByText('No visible Groups are configured.')).not.toBeInTheDocument();
    rerender(<WorkerGroupMembershipPanel {...props} />);
    expect(screen.getByText('No visible Groups are configured.')).toBeInTheDocument();

    rerender(<WorkerGroupMembershipPanel {...props} showEmptyState={false} />);
    fetchImpl.mockRejectedValueOnce(new Error('Unable to load groups.'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh groups' }));
    await screen.findByText('Unable to load groups.');
    expect(screen.queryByText('No visible Groups are configured.')).not.toBeInTheDocument();
  });

  it('places one working refresh control in an external actions row and restores the local fallback', async () => {
    const refreshControlTarget = document.createElement('div');
    document.body.appendChild(refreshControlTarget);
    const fetchImpl = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const props = {
      allowAnonymousGroupDiscovery: true,
      canReadGroups: true,
      workerUrl: envelope.workerUrl,
      sessionId: SESSION_ID,
      sessionSlug: 'alpha',
      fetchImpl: fetchImpl as typeof fetch,
    };
    const view = render(<WorkerGroupMembershipPanel {...props} refreshControlTarget={refreshControlTarget} />);
    try {
      await screen.findByText('No visible Groups are configured.');
      expect(screen.getAllByRole('button', { name: 'Refresh groups' })).toHaveLength(1);
      expect(refreshControlTarget).toContainElement(screen.getByRole('button', { name: 'Refresh groups' }));
      fireEvent.click(screen.getByRole('button', { name: 'Refresh groups' }));
      await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
      await screen.findByText('No visible Groups are configured.');
      view.rerender(<WorkerGroupMembershipPanel {...props} />);
      expect(refreshControlTarget).toBeEmptyDOMElement();
      expect(view.container).toContainElement(screen.getByRole('button', { name: 'Refresh groups' }));
    } finally {
      view.unmount();
      refreshControlTarget.remove();
    }
  });

  it('can suppress a duplicate loading notice while still loading local groups and showing errors', async () => {
    const response = createResponseDeferred();
    const fetchImpl = jest.fn(() => response.promise);
    render(
      <WorkerGroupMembershipPanel
        allowAnonymousGroupDiscovery
        canReadGroups
        workerUrl={envelope.workerUrl}
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        showLoadingState={false}
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('img', { name: 'Loading groups' })).not.toBeInTheDocument();
    await act(async () => {
      response.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [
              {
                groupId: 'local',
                sessionSlug: 'alpha',
                label: 'Local community',
                joinMode: 'open',
                memberVisibility: 'session',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });
    expect(await screen.findByRole('article', { name: 'Local community' })).toBeInTheDocument();
    fetchImpl.mockRejectedValueOnce(new Error('Unable to load groups.'));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh groups' }));
    expect(await screen.findByText('Unable to load groups.')).toBeInTheDocument();
  });

  it.each(['Alpha Session', ''])(
    'identifies the owning session in member visibility (name: %s)',
    async (sessionName) => {
      const fetchImpl = jest.fn(
        async () =>
          new Response(
            JSON.stringify({
              ok: true,
              sessionId: SESSION_ID,
              sessionSlug: 'alpha',
              groups: [
                {
                  groupId: 'reviewers',
                  sessionSlug: 'alpha',
                  label: 'Reviewers',
                  joinMode: 'open',
                  memberVisibility: 'session',
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      );
      render(
        <WorkerGroupMembershipPanel
          allowAnonymousGroupDiscovery
          canReadGroups
          sessionId={SESSION_ID}
          sessionSlug="alpha"
          sessionName={sessionName}
          workerUrl="https://session-worker.example"
          selectedGroupId="reviewers"
          fetchImpl={fetchImpl as typeof fetch}
        />,
      );
      expect(await screen.findByTestId('ce-worker-group-member-visibility')).toHaveTextContent(
        sessionName ? 'Member visibility:Session: Alpha Session (alpha)' : 'Member visibility:Session: alpha',
      );
      expect(screen.getByRole('link', { name: /Back to Groups/i })).toHaveAttribute(
        'href',
        '/groups?sessionSlug=alpha&worker=https%3A%2F%2Fsession-worker.example',
      );
      // The session's name is a link to its page; an unlisted session keeps its Worker so the link opens.
      const session = screen.getByTestId('ce-worker-group-session-link');
      expect(session).toHaveTextContent(sessionName ? 'Alpha Session (alpha)' : 'alpha');
      expect(session).toHaveAttribute('href', '/session/alpha?worker=https%3A%2F%2Fsession-worker.example');
      // Both open in the app.
      expect(session).toHaveAttribute('data-app-link');
      expect(screen.getByRole('link', { name: /Back to Groups/i })).toHaveAttribute('data-app-link');
    },
  );

  it('links every group page to its session, also where the visibility line does not name it', async () => {
    const fetchImpl = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [
              {
                groupId: 'hosts',
                sessionSlug: 'alpha',
                label: 'Hosts',
                joinMode: 'open',
                memberVisibility: 'admin_only',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    render(
      <WorkerGroupMembershipPanel
        allowAnonymousGroupDiscovery
        canReadGroups
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        sessionName="Alpha Session"
        workerUrl="https://session-worker.example"
        selectedGroupId="hosts"
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );
    expect(await screen.findByTestId('ce-worker-group-member-visibility')).toHaveTextContent(
      'Member visibility:admin only',
    );
    expect(screen.getByTestId('ce-worker-group-session')).toHaveTextContent('Session:Alpha Session (alpha)');
    // One link to the session, not two.
    expect(screen.getAllByTestId('ce-worker-group-session-link')).toHaveLength(1);
    expect(screen.getByTestId('ce-worker-group-session-link')).toHaveAttribute(
      'href',
      '/session/alpha?worker=https%3A%2F%2Fsession-worker.example',
    );
  });

  it('formats active, expired, and unlimited join windows without depending on wall-clock time', () => {
    expect(resolveWorkerGroupJoinWindowDisplay({ nowMs: Date.parse('2026-01-01T00:00:00.000Z') })).toEqual({
      status: 'never',
      countdownText: '',
      fullDateText: '',
    });
    expect(
      resolveWorkerGroupJoinWindowDisplay({
        joinEndsAt: '2026-01-02T02:00:00.000Z',
        nowMs: Date.parse('2026-01-01T00:00:00.000Z'),
      }),
    ).toMatchObject({
      status: 'active',
      countdownText: '1d 2h',
    });
    expect(
      resolveWorkerGroupJoinWindowDisplay({
        joinEndsAt: '2025-12-31T23:59:59.000Z',
        nowMs: Date.parse('2026-01-01T00:00:00.000Z'),
      }),
    ).toMatchObject({
      status: 'expired',
      countdownText: '',
    });
  });

  it('names each of a group’s admins on its page, with the tools for those who run it beneath', async () => {
    const admins = ['0x00000000000000000000000000000000000000aa', '0x00000000000000000000000000000000000000bb'];
    const fetchImpl = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [
              {
                groupId: 'hosts',
                sessionSlug: 'alpha',
                label: 'Hosts',
                adminAddresses: admins,
                joinMode: 'open',
                memberVisibility: 'session',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const renderGroupAdminTools = jest.fn((group: { label: string }) => <div>Tools for {group.label}</div>);
    render(
      <WorkerGroupMembershipPanel
        allowAnonymousGroupDiscovery={true}
        canReadGroups={true}
        workerUrl="https://session-worker.example"
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        selectedGroupId="hosts"
        fetchImpl={fetchImpl as typeof fetch}
        renderGroupAdminTools={renderGroupAdminTools}
      />,
    );
    expect(await screen.findByText('Tools for Hosts')).toBeInTheDocument();
    expect(screen.getByTestId('ce-worker-group-admins')).toHaveTextContent(/^Admins:0x000\.\.\.00aa, 0x000\.\.\.00bb$/);
    admins.forEach((address) =>
      expect(screen.getByRole('link', { name: `View admin profile ${address}` })).toHaveAttribute('title', address),
    );
    expect(screen.getByTestId('ce-worker-group-detail')).toContainElement(screen.getByText('Tools for Hosts'));
  });

  it('shows public groups without a credential and asks for sign-in only when joining', async () => {
    const onSignIn = jest.fn();
    const fetchImpl = jest.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get('Authorization')).toBeNull();
      expect(new Headers(init?.headers).get('X-Session-Slug')).toBe('alpha');
      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groups: [
            {
              groupId: 'open-reviewers',
              sessionSlug: 'alpha',
              label: 'Open reviewers',
              description: 'Visible before sign-in.',
              tags: ['research', 'reviewers'],
              documentURLs: ['https://docs.example.test/brief'],
              memberLimit: 25,
              joinEndsAt: '2030-01-01T12:00:00.000Z',
              adminAddress: '0x00000000000000000000000000000000000000aa',
              joinMode: 'open',
              memberVisibility: 'session',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    render(
      <WorkerGroupMembershipPanel
        allowAnonymousGroupDiscovery={true}
        canReadGroups={true}
        workerUrl="https://session-worker.example"
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        fetchImpl={fetchImpl as typeof fetch}
        onSignIn={onSignIn}
      />,
    );

    const groupTitle = await screen.findByText('Open reviewers');
    const groupCard = screen.getByRole('article', { name: 'Open reviewers' });
    const refreshButton = screen.getByRole('button', { name: 'Refresh groups' });
    expect(screen.queryByText(/^Groups$/)).not.toBeInTheDocument();
    expect(refreshButton.parentElement).toHaveClass('agentListHeader', 'workerGroupsListActions');
    expect(refreshButton).toHaveClass('agentIconButton');
    expect(refreshButton).toHaveAttribute('title', 'Refresh groups');
    expect(refreshButton.querySelector('svg')).not.toBeNull();
    expect(groupTitle).toHaveClass('miniSbtName');
    expect(groupCard).toHaveClass('sbtItem', 'workerGroupCard');
    expect(groupCard.parentElement).toHaveClass('sbtGrid', 'workerGroupCardGrid');
    expect(screen.queryByRole('button', { name: 'Copy auto-join link for Open reviewers' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy Open reviewers group link' })).toBeInTheDocument();
    expect(screen.getByText('Visible before sign-in.')).toHaveClass('workerGroupCardDescription');
    expect(screen.queryByText(/visible without signing in/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Details')).not.toBeInTheDocument();
    expect(screen.queryByText('Tags: research, reviewers')).not.toBeInTheDocument();
    const openGroupDetailsButton = screen.getByRole('button', { name: 'Open group details for Open reviewers' });
    expect(openGroupDetailsButton).toHaveAttribute('data-ce-control-appearance', 'frameless');
    fireEvent.click(openGroupDetailsButton);
    expect(window.open).toHaveBeenCalledWith(
      'http://localhost/group/open-reviewers?sessionSlug=alpha&worker=https%3A%2F%2Fsession-worker.example',
      '_blank',
      'noopener,noreferrer',
    );
    const joinButton = screen.getByRole('button', { name: 'Sign in to join Open reviewers' });
    expect(joinButton).toHaveTextContent(/^Join$/);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    fireEvent.click(joinButton);
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it.each(['anonymous', 'signed-in', 'member'] as const)(
    'opens and closes linked group details inline for a %s participant',
    async (participant) => {
      const groups = ['community', 'other-membership', 'other-open-group'].map((groupId) => ({
        groupId,
        sessionSlug: 'alpha',
        label: groupId,
        joinMode: 'open',
        memberVisibility: 'session',
      }));
      const memberships = groups
        .filter(
          (group) =>
            group.groupId === 'other-membership' || (participant === 'member' && group.groupId === 'community'),
        )
        .map((group) => ({ group, member: { groupId: group.groupId, sessionSlug: 'alpha' } }));
      const fetchImpl = jest.fn(
        async (input: RequestInfo | URL) =>
          new Response(
            JSON.stringify({
              ok: true,
              sessionId: SESSION_ID,
              sessionSlug: 'alpha',
              ...(new URL(String(input)).pathname.endsWith('/groups/my-memberships') ? { memberships } : { groups }),
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
      );
      const props = {
        inlineDetails: true,
        canReadGroups: true,
        allowAnonymousGroupDiscovery: true,
        workerUrl: envelope.workerUrl,
        workerToken: participant === 'anonymous' ? '' : envelope.workerCredential?.token,
        sessionId: SESSION_ID,
        sessionSlug: 'alpha',
        fetchImpl: fetchImpl as typeof fetch,
      };
      const { rerender } = render(<WorkerGroupMembershipPanel {...props} groupIdFilter="community" />);

      await screen.findByRole('article', { name: 'community' });
      expect(screen.getAllByRole('article')).toHaveLength(1);
      expect(screen.getByRole('article', { name: 'community' })).toHaveClass('workerGroupCard');
      expect(screen.queryByTestId('ce-worker-group-detail')).not.toBeInTheDocument();
      expect(screen.queryByRole('link', { name: /Back to Groups/ })).not.toBeInTheDocument();
      expect(
        screen.getByRole('button', {
          name:
            participant === 'member'
              ? 'Leave community'
              : participant === 'anonymous'
                ? 'Sign in to join community'
                : 'Join community',
        }),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Open group details for community' }));
      const backButton = await screen.findByRole('button', { name: /Back to Groups/ });
      expect(screen.getByTestId('ce-worker-group-detail')).toBeInTheDocument();
      expect(backButton).toHaveFocus();
      // Its session is this page, so its session links load the page afresh rather than move within it.
      expect(screen.getAllByTestId('ce-worker-group-session-link')[0]).not.toHaveAttribute('data-app-link');
      expect(window.open).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe('/session/alpha');
      fireEvent.click(backButton);
      expect(screen.queryByTestId('ce-worker-group-detail')).not.toBeInTheDocument();
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Open group details for community' })).toHaveFocus(),
      );
      expect(
        fetchImpl.mock.calls.some(([input]) => /\/groups\/(join|leave)$/.test(new URL(String(input)).pathname)),
      ).toBe(false);

      fireEvent.click(screen.getByRole('button', { name: 'Open group details for community' }));
      await screen.findByTestId('ce-worker-group-detail');
      rerender(<WorkerGroupMembershipPanel {...props} groupIdFilter="missing-group" />);
      expect(screen.queryByRole('article')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Back to Groups/ })).not.toBeInTheDocument();
      await screen.findByText('This group is not visible or no longer exists.');
    },
  );

  it('opens the group a link asked for once the list shows it, until the person goes back', async () => {
    const group = (groupId: string) => ({
      groupId,
      sessionSlug: 'alpha',
      label: groupId,
      joinMode: 'open',
      memberVisibility: 'session',
    });
    let groups = [group('community')];
    const fetchImpl = jest.fn(
      async () =>
        new Response(JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const handled = jest.fn();
    // The session page holds the request and drops it when told.
    const Page = ({ refreshNonce = 0 }: { refreshNonce?: number }) => {
      const [requested, setRequested] = React.useState('members-only');
      return (
        <WorkerGroupMembershipPanel
          inlineDetails
          canReadGroups
          allowAnonymousGroupDiscovery
          workerUrl={envelope.workerUrl}
          sessionId={SESSION_ID}
          sessionSlug="alpha"
          fetchImpl={fetchImpl as typeof fetch}
          refreshNonce={refreshNonce}
          requestedGroupId={requested}
          onRequestedGroupHandled={() => {
            handled();
            setRequested('');
          }}
        />
      );
    };
    const { rerender } = render(<Page />);
    // Not listed for this reader: the list shows, and the request stands.
    expect(await screen.findByRole('article', { name: 'community' })).toBeInTheDocument();
    expect(screen.queryByTestId('ce-worker-group-detail')).not.toBeInTheDocument();
    // A read that lists it, as one after a sign-in does, opens its page with Back.
    groups = [group('community'), group('members-only')];
    rerender(<Page refreshNonce={1} />);
    expect(await screen.findByTestId('ce-worker-group-detail')).toHaveTextContent('members-only');
    expect(handled).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Back to Groups/ }));
    expect(handled).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('article', { name: 'community' })).toBeInTheDocument();
    // The next read does not open it again.
    const reads = fetchImpl.mock.calls.length;
    rerender(<Page refreshNonce={2} />);
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(reads + 1));
    expect(await screen.findByRole('article', { name: 'community' })).toBeInTheDocument();
    expect(screen.queryByTestId('ce-worker-group-detail')).not.toBeInTheDocument();
  });

  it('drops a link’s group request when the person opens another group', async () => {
    const groups = ['community', 'later'].map((groupId) => ({
      groupId,
      sessionSlug: 'alpha',
      label: groupId,
      joinMode: 'open',
      memberVisibility: 'session',
    }));
    const fetchImpl = jest.fn(
      async () =>
        new Response(
          JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups: groups.slice(0, 1) }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
    );
    const handled = jest.fn();
    render(
      <WorkerGroupMembershipPanel
        inlineDetails
        canReadGroups
        allowAnonymousGroupDiscovery
        workerUrl={envelope.workerUrl}
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        fetchImpl={fetchImpl as typeof fetch}
        requestedGroupId="later"
        onRequestedGroupHandled={handled}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open group details for community' }));
    expect(handled).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('ce-worker-group-detail')).toHaveTextContent('community');
  });

  it('renders a selected worker group in the normal full-detail layout', async () => {
    const fetchImpl = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [
              {
                groupId: 'open-reviewers',
                sessionSlug: 'alpha',
                label: 'Open reviewers',
                description: 'Visible before sign-in.',
                imageUrl: 'https://ar-io.dev/open-reviewers',
                tags: ['research', 'reviewers'],
                documentURLs: ['https://docs.example.test/brief'],
                memberLimit: 25,
                joinEndsAt: '2030-01-01T12:00:00.000Z',
                adminAddress: '0x00000000000000000000000000000000000000aa',
                joinMode: 'open',
                memberVisibility: 'session',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );

    render(
      <WorkerGroupMembershipPanel
        allowAnonymousGroupDiscovery={true}
        canReadGroups={true}
        workerUrl="https://session-worker.example"
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        selectedGroupId="open-reviewers"
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );

    expect(await screen.findByTestId('ce-worker-group-detail')).toHaveClass('sbtPage');
    expect(screen.getByRole('article', { name: 'Open reviewers' })).toHaveClass('sbtInfo', 'workerGroupDetailCard');
    expect(screen.getByText('Visible before sign-in.').parentElement).toHaveClass('workerGroupDetailDescription');
    expect(screen.getByText('Joining open')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'STATS' })).toBeInTheDocument();
    // Signed out there is no count to show (the Worker counts only for those signed in), so the limit stands alone.
    expect(screen.getByTestId('ce-worker-group-member-count')).toHaveTextContent('Members:– / 25');
    expect(screen.getByRole('button', { name: 'About the member count' })).toBeInTheDocument();
    expect(screen.queryByText('Member limit:')).not.toBeInTheDocument();
    expect(screen.getByText('Joining ends:')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Group actions' })).toContainElement(
      screen.getByRole('heading', { name: 'ACTIONS' }),
    );
    expect(screen.getByRole('heading', { name: 'MORE' })).toBeInTheDocument();
    expect(screen.getByText('Document URLs:')).toBeInTheDocument();
    expect(screen.queryByText('Tags:')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'research' })).toHaveAttribute('href', '/tag/research?session=alpha');
    expect(screen.getByRole('link', { name: 'reviewers' })).toHaveAttribute('href', '/tag/reviewers?session=alpha');
    const adminLink = screen.getByRole('link', {
      name: 'View admin profile 0x00000000000000000000000000000000000000aa',
    });
    expect(adminLink).toHaveTextContent('0x000...00aa');
    // The page was opened with its Worker, which the profile needs too.
    expect(adminLink).toHaveAttribute(
      'href',
      '/u/0x00000000000000000000000000000000000000aa?session=alpha&worker=https%3A%2F%2Fworker.example',
    );
    expect(adminLink).toHaveAttribute('title', '0x00000000000000000000000000000000000000aa');
    expect(adminLink).toHaveAttribute('rel', 'noopener noreferrer');
    // A Worker from before groups had several names one admin.
    expect(screen.getByTestId('ce-worker-group-admins')).toHaveTextContent(/^Admin:/);
    expect(screen.queryByText('Relevant documents and tags for this group.')).not.toBeInTheDocument();
    const moreInfo = screen.getByRole('button', { name: 'About group documents and tags' });
    expect(moreInfo.parentElement).toContainElement(screen.getByRole('heading', { name: 'MORE' }));
    fireEvent.click(moreInfo);
    await waitFor(() => expect(moreInfo).toHaveFocus());
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Relevant documents and tags for this group.');
    expect(screen.getByRole('link', { name: 'https://docs.example.test/brief' })).toHaveAttribute(
      'href',
      'https://docs.example.test/brief',
    );
    expect(screen.getByRole('link', { name: /back to groups/i })).toHaveAttribute(
      'href',
      '/groups?sessionSlug=alpha&worker=https%3A%2F%2Fsession-worker.example',
    );
    expect(screen.getByRole('button', { name: 'Sign in to join Open reviewers' })).toHaveTextContent(/^Join$/);
    expect(screen.queryByRole('button', { name: 'View Open reviewers members' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open group details for Open reviewers' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Copy auto-join link for Open reviewers' }));
    await waitFor(() =>
      expect(navigator.clipboard.writeText).toHaveBeenCalledWith(
        'http://localhost/session/alpha?joinGroup=open-reviewers&worker=https%3A%2F%2Fsession-worker.example',
      ),
    );
  });

  it('shows the member count in detail only when the signed-in participant membership supplies it', async () => {
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/my-memberships')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            memberships: [
              {
                group: {
                  groupId: 'members',
                  sessionSlug: 'alpha',
                  label: 'Members',
                  memberLimit: 10,
                  joinMode: 'admin_add',
                  memberVisibility: 'members',
                },
                member: { sessionSlug: 'alpha', principalKey: 'evm:0xaa' },
                memberCount: 4,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groups: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        selectedGroupId="members"
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );

    expect(await screen.findByTestId('ce-worker-group-detail')).toBeInTheDocument();
    expect(screen.getByText('Joining closed')).toBeInTheDocument();
    expect(screen.getByText('Members:')).toBeInTheDocument();
    expect(screen.getByText('4 / 10')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'About the member count' })).not.toBeInTheDocument();
    expect(screen.queryByText('Member limit:')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave Members' })).toBeInTheDocument();
  });

  // Joins stop at the lower of the two, as on the Worker.
  it.each([undefined, 5000])(
    "shows the session's most members in a group for a group limit of %s",
    async (memberLimit) => {
      const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
        const pathname = new URL(String(input)).pathname;
        if (pathname.endsWith('/groups/my-memberships')) {
          return new Response(
            JSON.stringify({
              ok: true,
              sessionId: SESSION_ID,
              sessionSlug: 'alpha',
              memberships: [
                {
                  group: {
                    groupId: 'unlimited',
                    sessionSlug: 'alpha',
                    label: 'Unlimited',
                    memberLimit,
                    joinMode: 'admin_add',
                    memberVisibility: 'admin_only',
                  },
                  member: { sessionSlug: 'alpha', principalKey: 'evm:0xaa' },
                  memberCount: 1,
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      });

      render(
        <WorkerGroupMembershipPanel
          envelope={envelope}
          selectedGroupId="unlimited"
          sessionConfig={{ groupMemberCeiling: 250 }}
          fetchImpl={fetchImpl as typeof fetch}
        />,
      );

      expect(await screen.findByTestId('ce-worker-group-detail')).toBeInTheDocument();
      expect(screen.getByText('Members:')).toBeInTheDocument();
      expect(screen.getByTestId('ce-worker-group-detail')).toHaveTextContent('1 / 250');
      expect(screen.queryByTitle('Unlimited')).not.toBeInTheDocument();
    },
  );

  it('opens a permission-visible member list and renders safe participant identities', async () => {
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/my-memberships')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            memberships: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (pathname.endsWith('/groups/members')) {
        expect(init?.method).toBe('POST');
        expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer worker-jwt-token');
        expect(JSON.parse(String(init?.body))).toEqual({
          groupId: 'reviewers',
          limit: 100,
          sessionId: SESSION_ID,
        });
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            group: {
              groupId: 'reviewers',
              sessionSlug: 'alpha',
              label: 'Reviewers',
              joinMode: 'open',
              memberVisibility: 'session',
            },
            members: [
              {
                groupId: 'reviewers',
                sessionSlug: 'alpha',
                principal: {
                  kind: 'evm_address',
                  address: '0x00000000000000000000000000000000000000aa',
                },
                principalKey: 'must-not-render',
              },
              {
                groupId: 'reviewers',
                sessionSlug: 'alpha',
                principal: { kind: 'telegram', principalId: 'telegram:12345' },
              },
              {
                groupId: 'reviewers',
                sessionSlug: 'alpha',
                principal: {
                  kind: 'passkey_account',
                  address: '0x00000000000000000000000000000000000000bb',
                },
              },
              {
                groupId: 'reviewers',
                sessionSlug: 'alpha',
                principal: { kind: 'agent', grantId: 'agent-grant-1' },
              },
            ],
            memberCount: 4,
            nextCursor: '',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groups: [
            {
              groupId: 'reviewers',
              sessionSlug: 'alpha',
              label: 'Reviewers',
              joinMode: 'open',
              memberVisibility: 'session',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        selectedGroupId="reviewers"
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );

    const viewMembersButton = await screen.findByRole('button', { name: 'View Reviewers members' });
    fireEvent.click(viewMembersButton);

    expect(await screen.findByText('Reviewers members')).toBeInTheDocument();
    expect(await screen.findByTitle('0x00000000000000000000000000000000000000aa')).toHaveAttribute(
      'href',
      '/u/0x00000000000000000000000000000000000000aa?session=alpha&worker=https%3A%2F%2Fworker.example',
    );
    expect(screen.getByText('Agent · telegram:12345')).toBeInTheDocument();
    expect(screen.getByTitle('0x00000000000000000000000000000000000000bb')).toHaveTextContent(/^Passkey · /);
    expect(screen.getByText('Agent · agent-grant-1')).toBeInTheDocument();
    expect(screen.getByText('(4)')).toBeInTheDocument();
    expect(screen.queryByText(/must-not-render/)).not.toBeInTheDocument();
    expect(
      fetchImpl.mock.calls.filter(([url]) => new URL(String(url)).pathname.endsWith('/groups/members')),
    ).toHaveLength(1);
  });

  it('reads past pages of members who left before saying nobody is in the group', async () => {
    const group = {
      groupId: 'reviewers',
      sessionSlug: 'alpha',
      label: 'Reviewers',
      joinMode: 'open',
      memberVisibility: 'session',
    };
    const json = (body: unknown) =>
      new Response(JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', ...(body as object) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/my-memberships')) return json({ memberships: [] });
      if (pathname.endsWith('/groups/members')) {
        const { cursor } = JSON.parse(String(init?.body));
        if (!cursor) return json({ group, members: [], memberCount: 1, nextCursor: 'page-2' });
        return json({
          group,
          members: [
            {
              groupId: 'reviewers',
              sessionSlug: 'alpha',
              principal: { kind: 'evm_address', address: '0x00000000000000000000000000000000000000cc' },
            },
          ],
          memberCount: 1,
          nextCursor: '',
        });
      }
      return json({ groups: [group] });
    });

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        selectedGroupId="reviewers"
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'View Reviewers members' }));

    expect(await screen.findByTitle('0x00000000000000000000000000000000000000cc')).toBeInTheDocument();
    expect(screen.queryByText('No members found.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument();
  });

  it('explains when an older session Worker does not expose the member directory', async () => {
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/my-memberships')) {
        return new Response(
          JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', memberships: [] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (pathname.endsWith('/groups/members')) {
        return new Response(JSON.stringify({ error: 'Not found.' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groups: [
            {
              groupId: 'reviewers',
              sessionSlug: 'alpha',
              label: 'Reviewers',
              joinMode: 'open',
              memberVisibility: 'session',
              memberCount: 5,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        selectedGroupId="reviewers"
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'View Reviewers members' }));
    expect(
      await screen.findByText(
        'Individual members are not available from this session’s current Worker. The total member count is still available.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('(5)')).toBeInTheDocument();
    expect(screen.queryByText(/worker_group_request_failed_404/)).not.toBeInTheDocument();
  });

  it('omits descriptions from minimized cards without changing the full-view default', async () => {
    const fetchImpl = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [
              {
                groupId: 'compact-reviewers',
                sessionSlug: 'alpha',
                label: 'Compact reviewers',
                description: 'Only show this description in the full Groups view.',
                joinMode: 'open',
                memberVisibility: 'session',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );

    render(
      <WorkerGroupMembershipPanel
        allowAnonymousGroupDiscovery={true}
        canReadGroups={true}
        workerUrl="https://session-worker.example"
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        fetchImpl={fetchImpl as typeof fetch}
        showDescriptions={false}
      />,
    );

    const groupCard = await screen.findByRole('article', { name: 'Compact reviewers' });
    expect(screen.queryByText('Only show this description in the full Groups view.')).not.toBeInTheDocument();
    expect(groupCard).not.toHaveAttribute('aria-describedby');
  });

  it('shows only joined Groups when embedded in the signed-in user profile', async () => {
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/my-memberships')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            memberships: [
              {
                group: {
                  groupId: 'joined-reviewers',
                  sessionSlug: 'alpha',
                  label: 'Joined reviewers',
                  joinMode: 'open',
                  memberVisibility: 'session',
                },
                member: {
                  groupId: 'joined-reviewers',
                  sessionSlug: 'alpha',
                  principalKey: 'evm:0xaa',
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groups: [
            {
              groupId: 'joined-reviewers',
              sessionSlug: 'alpha',
              label: 'Joined reviewers',
              joinMode: 'open',
              memberVisibility: 'session',
            },
            {
              groupId: 'available-reviewers',
              sessionSlug: 'alpha',
              label: 'Available reviewers',
              joinMode: 'open',
              memberVisibility: 'session',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        fetchImpl={fetchImpl as typeof fetch}
        membershipsOnly={true}
        showDescriptions={false}
        showListHeader={false}
      />,
    );

    expect(await screen.findByRole('article', { name: 'Joined reviewers' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Leave Joined reviewers' })).toBeInTheDocument();
    expect(screen.queryByText('Available reviewers')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Join Available reviewers' })).not.toBeInTheDocument();
  });

  it('hides the redundant list header and reloads when the parent refresh nonce changes', async () => {
    const fetchImpl = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const { rerender } = render(
      <WorkerGroupMembershipPanel
        allowAnonymousGroupDiscovery={true}
        canReadGroups={true}
        workerUrl="https://session-worker.example"
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        fetchImpl={fetchImpl as typeof fetch}
        refreshNonce={0}
        showListHeader={false}
      />,
    );

    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('button', { name: 'Refresh' })).not.toBeInTheDocument();

    rerender(
      <WorkerGroupMembershipPanel
        allowAnonymousGroupDiscovery={true}
        canReadGroups={true}
        workerUrl="https://session-worker.example"
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        fetchImpl={fetchImpl as typeof fetch}
        refreshNonce={1}
        showListHeader={false}
      />,
    );

    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));
  });

  it('uses only the worker JWT, shows self-memberships, and joins visible open groups', async () => {
    let joined = false;
    const fetchImpl = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsedUrl = new URL(url);
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer worker-jwt-token');
      expect(JSON.stringify(init)).not.toContain('agent-browser-token');
      if (parsedUrl.pathname.endsWith('/groups/join')) {
        joined = true;
        expect(JSON.parse(String(init?.body))).toEqual({ groupId: 'open-reviewers', sessionId: SESSION_ID });
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            group: {
              groupId: 'open-reviewers',
              sessionSlug: 'alpha',
              label: 'Open reviewers',
              joinMode: 'open',
              memberVisibility: 'session',
            },
            memberCount: 4,
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        );
      }
      if (parsedUrl.pathname.endsWith('/groups/leave')) {
        joined = false;
        expect(JSON.parse(String(init?.body))).toEqual({ groupId: 'open-reviewers', sessionId: SESSION_ID });
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groupId: 'open-reviewers',
            group: {
              groupId: 'open-reviewers',
              sessionSlug: 'alpha',
              label: 'Open reviewers',
              joinMode: 'open',
              memberVisibility: 'session',
            },
            memberCount: 3,
            principal: {
              kind: 'evm_address',
              address: '0x00000000000000000000000000000000000000aa',
            },
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        );
      }
      expect(parsedUrl.searchParams.get('sessionId')).toBe(SESSION_ID);
      if (parsedUrl.pathname.endsWith('/groups/my-memberships')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            memberships: [
              {
                group: {
                  groupId: joined ? 'open-reviewers' : 'members',
                  sessionSlug: 'alpha',
                  label: joined ? 'Open reviewers' : 'Members',
                  joinMode: joined ? 'open' : 'admin_add',
                  memberVisibility: 'session',
                },
                member: { sessionSlug: 'alpha', principalKey: 'evm:0xaa' },
                memberCount: joined ? 4 : 3,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groups: [
            {
              groupId: 'open-reviewers',
              sessionSlug: 'alpha',
              label: 'Open reviewers',
              description: 'Join this access group.',
              imageUrl: 'https://ar-io.dev/open-reviewers-image',
              joinMode: 'open',
              memberVisibility: 'session',
            },
            {
              groupId: 'invited-reviewers',
              sessionSlug: 'alpha',
              label: 'Invited reviewers',
              description: 'Admins add identities to this group.',
              joinMode: 'admin_add',
              memberVisibility: 'session',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    render(<WorkerGroupMembershipPanel envelope={envelope} fetchImpl={fetchImpl as typeof fetch} />);
    // The person's own groups, by id and name only, are what the next page load shows before any sign-in.
    const remembered = () =>
      readRememberedGroups(envelope.address, {
        sessionId: normalizeWorkerCanonicalSessionIdHex(SESSION_ID),
        sessionSlug: 'alpha',
      });

    expect(await screen.findByText('Members')).toBeInTheDocument();
    expect(remembered()).toEqual([{ groupId: 'members', label: 'Members' }]);
    const groupImage = screen.getByTestId('ce-session-worker-group-image');
    expect(groupImage).toHaveAttribute('src', 'https://ar-io.dev/open-reviewers-image');
    expect(groupImage).toHaveClass('sbtImage');
    expect(groupImage.parentElement).toHaveClass('miniImageContainer', 'workerGroupCardImageContainer');
    expect(screen.getByText('Invited reviewers')).toBeInTheDocument();
    expect(screen.queryByText('Details')).not.toBeInTheDocument();
    expect(screen.queryByText(/contract|network|rpc|gas|mint/i)).toBeNull();
    const copyGroupLinkButton = screen.getByRole('button', { name: 'Copy Invited reviewers group link' });
    expect(copyGroupLinkButton).toHaveAttribute('data-ce-control-appearance', 'frameless');
    fireEvent.click(copyGroupLinkButton);
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1));
    const copiedGroupLink = new URL(String((navigator.clipboard.writeText as jest.Mock).mock.calls[0][0]));
    expect(copiedGroupLink.pathname).toBe('/group/invited-reviewers');
    expect(copiedGroupLink.hash).toBe('');
    expect(copiedGroupLink.searchParams.get('sessionSlug')).toBe('alpha');
    expect(copiedGroupLink.searchParams.get('worker')).toBe('https://session-worker.example');
    expect([...copiedGroupLink.searchParams.keys()]).toEqual(['sessionSlug', 'worker']);
    expect(copiedGroupLink.searchParams.has('inv')).toBe(false);
    expect(copiedGroupLink.searchParams.has('agentToken')).toBe(false);
    expect(await screen.findByText(/contains no invitation token or credential/i)).toBeInTheDocument();
    jest.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error('denied'));
    fireEvent.click(copyGroupLinkButton);
    expect(
      await screen.findByText("Copying isn't allowed here, so the group link could not be copied."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Join Open reviewers' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Joined Open reviewers.');
    expect(await screen.findByRole('button', { name: 'Leave Open reviewers' })).toBeInTheDocument();
    expect(fetchImpl.mock.calls.some(([url]) => new URL(String(url)).pathname.endsWith('/groups/join'))).toBe(true);
    expect(remembered().map(({ label }) => label)).toEqual(expect.arrayContaining(['Members', 'Open reviewers']));

    fireEvent.click(screen.getByRole('button', { name: 'Leave Open reviewers' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Left Open reviewers.');
    expect(await screen.findByRole('button', { name: 'Join Open reviewers' })).toBeInTheDocument();
    expect(fetchImpl.mock.calls.some(([url]) => new URL(String(url)).pathname.endsWith('/groups/leave'))).toBe(true);
    expect(remembered()).toEqual([{ groupId: 'members', label: 'Members' }]);
  });

  it('remembers nothing from the public list a signed-out visitor sees', async () => {
    const fetchImpl = jest.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [
              { groupId: 'open', sessionSlug: 'alpha', label: 'Open', joinMode: 'open', memberVisibility: 'session' },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    render(
      <WorkerGroupMembershipPanel
        allowAnonymousGroupDiscovery={true}
        canReadGroups={true}
        fetchImpl={fetchImpl as typeof fetch}
        participantAddress="0x00000000000000000000000000000000000000aa"
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        workerUrl="https://session-worker.example"
      />,
    );

    expect(await screen.findByText('Open')).toBeInTheDocument();
    expect(localStorage.getItem('ce:rememberedGroups')).toBeNull();
  });

  it('keeps a compact-card join successful when an older Worker omits the member count', async () => {
    const group = {
      groupId: 'legacy-reviewers',
      sessionSlug: 'alpha',
      label: 'Legacy reviewers',
      joinMode: 'open',
      memberVisibility: 'session',
    };
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/join')) {
        return new Response(JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', group }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (pathname.endsWith('/groups/my-memberships')) {
        return new Response(
          JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', memberships: [] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups: [group] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(<WorkerGroupMembershipPanel envelope={envelope} fetchImpl={fetchImpl as typeof fetch} />);

    fireEvent.click(await screen.findByRole('button', { name: 'Join Legacy reviewers' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Joined Legacy reviewers.');
    expect(screen.getByRole('button', { name: 'Leave Legacy reviewers' })).toBeInTheDocument();
    expect(screen.queryByText(/worker_group_response_member_count_invalid/)).not.toBeInTheDocument();
  });

  it('updates only the changed card without reloading the full group collection', async () => {
    let membershipReadCount = 0;
    const onGroupsChanged = jest.fn();
    const group = {
      groupId: 'open-reviewers',
      sessionSlug: 'alpha',
      label: 'Open reviewers',
      description: 'Join this access group.',
      joinMode: 'open',
      memberVisibility: 'session',
    };
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/join')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            group,
            memberCount: 8,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (pathname.endsWith('/groups/leave')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groupId: group.groupId,
            group,
            memberCount: 7,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (pathname.endsWith('/groups/my-memberships')) {
        membershipReadCount += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            memberships: [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groups: [group],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        fetchImpl={fetchImpl as typeof fetch}
        showDescriptions={false}
        showListHeader={false}
        onGroupsChanged={onGroupsChanged}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Join Open reviewers' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Joined Open reviewers.');
    expect(await screen.findByRole('button', { name: 'Leave Open reviewers' })).toHaveTextContent(/^Leave$/);
    expect(onGroupsChanged).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Leave Open reviewers' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Left Open reviewers.');
    expect(await screen.findByRole('button', { name: 'Join Open reviewers' })).toHaveTextContent(/^Join$/);
    expect(onGroupsChanged).toHaveBeenCalledTimes(2);
    expect(membershipReadCount).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('reconciles out-of-order join and leave results for different cards', async () => {
    const joinResult = createResponseDeferred();
    const leaveResult = createResponseDeferred();
    const joiningGroup = {
      groupId: 'joining-reviewers',
      sessionSlug: 'alpha',
      label: 'Joining reviewers',
      joinMode: 'open',
      memberVisibility: 'session',
    };
    const leavingGroup = {
      groupId: 'leaving-reviewers',
      sessionSlug: 'alpha',
      label: 'Leaving reviewers',
      joinMode: 'open',
      memberVisibility: 'session',
    };
    const response = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/join')) return joinResult.promise;
      if (pathname.endsWith('/groups/leave')) return leaveResult.promise;
      if (pathname.endsWith('/groups/my-memberships')) {
        return response({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          memberships: [
            {
              group: leavingGroup,
              member: { groupId: leavingGroup.groupId, sessionSlug: 'alpha' },
              memberCount: 5,
            },
          ],
        });
      }
      return response({
        ok: true,
        sessionId: SESSION_ID,
        sessionSlug: 'alpha',
        groups: [
          { ...joiningGroup, memberCount: 2 },
          { ...leavingGroup, memberCount: 5 },
        ],
      });
    });

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        fetchImpl={fetchImpl as typeof fetch}
        showDescriptions={false}
        showListHeader={false}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Join Joining reviewers' }));
    fireEvent.click(screen.getByRole('button', { name: 'Leave Leaving reviewers' }));

    expect(screen.getByRole('button', { name: 'Join Joining reviewers' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Leave Leaving reviewers' })).toBeDisabled();

    await act(async () => {
      leaveResult.resolve(
        response({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groupId: leavingGroup.groupId,
          group: leavingGroup,
          memberCount: 4,
        }),
      );
      await Promise.resolve();
    });

    expect(screen.getByRole('button', { name: 'Join Joining reviewers' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Join Leaving reviewers' })).toBeInTheDocument();

    await act(async () => {
      joinResult.resolve(
        response({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          group: joiningGroup,
          memberCount: 3,
        }),
      );
      await Promise.resolve();
    });

    expect(screen.getByRole('button', { name: 'Leave Joining reviewers' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Join Leaving reviewers' })).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('does not let an older collection refresh overwrite confirmed join or leave state', async () => {
    let joined = false;
    let nextGroupRead: ReturnType<typeof createResponseDeferred> | null = null;
    let nextMembershipRead: ReturnType<typeof createResponseDeferred> | null = null;
    const group = {
      groupId: 'racing-reviewers',
      sessionSlug: 'alpha',
      label: 'Racing reviewers',
      joinMode: 'open',
      memberVisibility: 'session',
    };
    const response = (body: unknown) =>
      new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    const groupsResponse = (memberCount: number) =>
      response({
        ok: true,
        sessionId: SESSION_ID,
        sessionSlug: 'alpha',
        groups: [{ ...group, memberCount }],
      });
    const membershipsResponse = (isMember: boolean, memberCount: number) =>
      response({
        ok: true,
        sessionId: SESSION_ID,
        sessionSlug: 'alpha',
        memberships: isMember ? [{ group, member: { groupId: group.groupId, sessionSlug: 'alpha' }, memberCount }] : [],
      });
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/join')) {
        joined = true;
        return response({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', group, memberCount: 8 });
      }
      if (pathname.endsWith('/groups/leave')) {
        joined = false;
        return response({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groupId: group.groupId,
          group,
          memberCount: 7,
        });
      }
      if (pathname.endsWith('/groups/my-memberships')) {
        if (nextMembershipRead) {
          const pending = nextMembershipRead;
          nextMembershipRead = null;
          return pending.promise;
        }
        return membershipsResponse(joined, joined ? 8 : 7);
      }
      if (nextGroupRead) {
        const pending = nextGroupRead;
        nextGroupRead = null;
        return pending.promise;
      }
      return groupsResponse(joined ? 8 : 7);
    });
    const renderPanel = (refreshNonce: number) => (
      <WorkerGroupMembershipPanel
        envelope={envelope}
        fetchImpl={fetchImpl as typeof fetch}
        refreshNonce={refreshNonce}
        selectedGroupId={group.groupId}
      />
    );
    const rendered = render(renderPanel(0));

    expect(await screen.findByRole('button', { name: 'Join Racing reviewers' })).toBeInTheDocument();

    const stalePreJoinGroups = createResponseDeferred();
    const stalePreJoinMemberships = createResponseDeferred();
    nextGroupRead = stalePreJoinGroups;
    nextMembershipRead = stalePreJoinMemberships;
    rendered.rerender(renderPanel(1));
    await waitFor(() => expect(nextGroupRead).toBeNull());
    await waitFor(() => expect(nextMembershipRead).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Join Racing reviewers' }));
    expect(await screen.findByRole('button', { name: 'Leave Racing reviewers' })).toBeInTheDocument();
    expect(screen.getByText('Members:').parentElement).toHaveTextContent(/^Members:8$/);

    await act(async () => {
      stalePreJoinGroups.resolve(groupsResponse(7));
      stalePreJoinMemberships.resolve(membershipsResponse(false, 7));
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Leave Racing reviewers' })).toBeInTheDocument();
    expect(screen.getByText('Members:').parentElement).toHaveTextContent(/^Members:8$/);

    const stalePreLeaveGroups = createResponseDeferred();
    const stalePreLeaveMemberships = createResponseDeferred();
    nextGroupRead = stalePreLeaveGroups;
    nextMembershipRead = stalePreLeaveMemberships;
    rendered.rerender(renderPanel(2));
    await waitFor(() => expect(nextGroupRead).toBeNull());
    await waitFor(() => expect(nextMembershipRead).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Leave Racing reviewers' }));
    expect(await screen.findByRole('button', { name: 'Join Racing reviewers' })).toBeInTheDocument();
    expect(screen.getByText('Members:').parentElement).toHaveTextContent(/^Members:7$/);

    await act(async () => {
      stalePreLeaveGroups.resolve(groupsResponse(8));
      stalePreLeaveMemberships.resolve(membershipsResponse(true, 8));
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Join Racing reviewers' })).toBeInTheDocument();
    expect(screen.getByText('Members:').parentElement).toHaveTextContent(/^Members:7$/);
    expect(fetchImpl).toHaveBeenCalledTimes(8);
  });

  it('uses mutation counts and retains a session-visible detail after leave', async () => {
    let membershipReadCount = 0;
    const group = {
      groupId: 'counted-reviewers',
      sessionSlug: 'alpha',
      label: 'Counted reviewers',
      joinMode: 'open',
      memberVisibility: 'session',
    };
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/join')) {
        return new Response(
          JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', group, memberCount: 6 }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (pathname.endsWith('/groups/leave')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groupId: group.groupId,
            group,
            memberCount: 5,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (pathname.endsWith('/groups/my-memberships')) {
        membershipReadCount += 1;
        return new Response(
          JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', memberships: [] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups: [group] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        fetchImpl={fetchImpl as typeof fetch}
        selectedGroupId={group.groupId}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Join Counted reviewers' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Joined Counted reviewers.');
    expect(screen.getByText('Members:').parentElement).toHaveTextContent(/^Members:6$/);

    fireEvent.click(screen.getByRole('button', { name: 'Leave Counted reviewers' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Left Counted reviewers.');
    expect(screen.getByRole('button', { name: 'Join Counted reviewers' })).toBeInTheDocument();
    expect(screen.getByText('Members:').parentElement).toHaveTextContent(/^Members:5$/);
    expect(membershipReadCount).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('removes restricted detail, membership, and modal state after leave', async () => {
    let membershipReadCount = 0;
    const group = {
      groupId: 'restricted-reviewers',
      sessionSlug: 'alpha',
      label: 'Restricted reviewers',
      joinMode: 'admin_add',
      memberVisibility: 'members',
    };
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/leave')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groupId: group.groupId,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (pathname.endsWith('/groups/members')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            group,
            members: [],
            memberCount: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (pathname.endsWith('/groups/my-memberships')) {
        membershipReadCount += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            memberships: [
              {
                group,
                member: { groupId: group.groupId, sessionSlug: 'alpha' },
                memberCount: 1,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    });

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        fetchImpl={fetchImpl as typeof fetch}
        selectedGroupId={group.groupId}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'View Restricted reviewers members' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Leave Restricted reviewers' }));

    expect(await screen.findByText('This group is not visible or no longer exists.')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Leave Restricted reviewers' })).not.toBeInTheDocument();
    expect(membershipReadCount).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(4);
  });

  it('converges from the authoritative membership endpoint after remount', async () => {
    let joined = true;
    let membershipReadCount = 0;
    const group = {
      groupId: 'remount-reviewers',
      sessionSlug: 'alpha',
      label: 'Remount reviewers',
      joinMode: 'open',
      memberVisibility: 'session',
    };
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/my-memberships')) {
        membershipReadCount += 1;
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            memberships: joined
              ? [{ group, member: { groupId: group.groupId, sessionSlug: 'alpha' }, memberCount: 1 }]
              : [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          groups: [{ ...group, memberCount: joined ? 1 : 0 }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    const first = render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        fetchImpl={fetchImpl as typeof fetch}
        selectedGroupId={group.groupId}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Leave Remount reviewers' })).toBeInTheDocument();
    expect(screen.getByText('Members:').parentElement).toHaveTextContent(/^Members:1$/);
    first.unmount();
    joined = false;
    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        fetchImpl={fetchImpl as typeof fetch}
        selectedGroupId={group.groupId}
      />,
    );
    expect(await screen.findByRole('button', { name: 'Join Remount reviewers' })).toBeInTheDocument();
    expect(screen.getByText('Members:').parentElement).toHaveTextContent(/^Members:0$/);
    expect(membershipReadCount).toBe(2);
  });

  it('shows Leave immediately without starting a post-join collection refresh', async () => {
    const group = {
      groupId: 'open-reviewers',
      sessionSlug: 'alpha',
      label: 'Open reviewers',
      description: 'Join this access group.',
      joinMode: 'open',
      memberVisibility: 'session',
    };
    const fetchImpl = jest.fn(async (input: RequestInfo | URL) => {
      const pathname = new URL(String(input)).pathname;
      if (pathname.endsWith('/groups/join')) {
        return new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            group,
            memberCount: 1,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          ok: true,
          sessionId: SESSION_ID,
          sessionSlug: 'alpha',
          ...(pathname.endsWith('/groups/my-memberships') ? { memberships: [] } : { groups: [group] }),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });

    render(
      <WorkerGroupMembershipPanel
        envelope={envelope}
        fetchImpl={fetchImpl as typeof fetch}
        showDescriptions={false}
        showListHeader={false}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Join Open reviewers' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Joined Open reviewers.');
    expect(screen.getByRole('button', { name: 'Leave Open reviewers' })).toHaveTextContent(/^Leave$/);
    expect(screen.queryByText(/worker-managed access groups/i)).not.toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('does not consume the worker credential when the exchanged source lacks group-read capability', () => {
    const fetchImpl = jest.fn();
    render(
      <WorkerGroupMembershipPanel
        envelope={{ ...envelope, capabilities: { readGroups: false } }}
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );

    expect(screen.getByText('Groups are not included in this credential.')).toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('clears the prior session and ignores late responses when only the exact session identity changes', async () => {
    let resolveFirstGroups: (response: Response) => void = () => {};
    let resolveFirstMemberships: (response: Response) => void = () => {};
    const fetchImpl = jest.fn((input: RequestInfo | URL) => {
      const url = String(input);
      const parsedUrl = new URL(url);
      const requestedSessionId = parsedUrl.searchParams.get('sessionId');
      if (requestedSessionId === SESSION_ID) {
        return new Promise<Response>((resolve) => {
          if (parsedUrl.pathname.endsWith('/groups/list')) resolveFirstGroups = resolve;
          else resolveFirstMemberships = resolve;
        });
      }
      expect(requestedSessionId).toBe(OTHER_SESSION_ID);
      if (parsedUrl.pathname.endsWith('/groups/my-memberships')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              sessionId: OTHER_SESSION_ID,
              sessionSlug: 'alpha',
              memberships: [],
            }),
            {
              status: 200,
              headers: { 'content-type': 'application/json' },
            },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: OTHER_SESSION_ID,
            sessionSlug: 'alpha',
            groups: [
              {
                groupId: 'second-reviewers',
                sessionSlug: 'alpha',
                label: 'Second-identity reviewers',
                joinMode: 'open',
                memberVisibility: 'session',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    });

    const { rerender } = render(
      <WorkerGroupMembershipPanel
        canReadGroups={true}
        workerUrl="https://session-worker.example"
        workerToken="same-token"
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(2));

    rerender(
      <WorkerGroupMembershipPanel
        canReadGroups={true}
        workerUrl="https://session-worker.example"
        workerToken="same-token"
        sessionId={OTHER_SESSION_ID}
        sessionSlug="alpha"
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );

    expect(screen.queryByText('First-identity reviewers')).not.toBeInTheDocument();
    expect(await screen.findByText('Second-identity reviewers')).toBeInTheDocument();

    await act(async () => {
      resolveFirstGroups(
        new Response(
          JSON.stringify({
            ok: true,
            sessionId: SESSION_ID,
            sessionSlug: 'alpha',
            groups: [
              {
                groupId: 'first-reviewers',
                sessionSlug: 'alpha',
                label: 'First-identity reviewers',
                joinMode: 'open',
                memberVisibility: 'session',
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
      resolveFirstMemberships(
        new Response(JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', memberships: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      await Promise.resolve();
    });

    expect(screen.getByText('Second-identity reviewers')).toBeInTheDocument();
    expect(screen.queryByText('First-identity reviewers')).not.toBeInTheDocument();
  });

  it('keeps empty and error states inside the native Worker collection', async () => {
    const emptyFetch = jest.fn(
      async (input: RequestInfo | URL) =>
        new Response(
          JSON.stringify(
            new URL(String(input)).pathname.endsWith('/groups/list')
              ? { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups: [] }
              : { ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', memberships: [] },
          ),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );
    const { rerender } = render(
      <WorkerGroupMembershipPanel
        canReadGroups={true}
        workerUrl="https://alpha-worker.example"
        workerToken="alpha-token"
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        fetchImpl={emptyFetch as typeof fetch}
      />,
    );

    expect(await screen.findByText('No visible Groups are configured.')).toBeInTheDocument();
    expect(screen.queryByText(/soulbound|on-chain/i)).not.toBeInTheDocument();

    const errorFetch = jest.fn(
      async () =>
        new Response(JSON.stringify({ ok: false, reason: 'worker_group_store_unavailable' }), {
          status: 503,
          headers: { 'content-type': 'application/json' },
        }),
    );
    rerender(
      <WorkerGroupMembershipPanel
        canReadGroups={true}
        workerUrl="https://beta-worker.example"
        workerToken="beta-token"
        sessionId={OTHER_SESSION_ID}
        sessionSlug="beta"
        fetchImpl={errorFetch as typeof fetch}
      />,
    );

    expect(await screen.findByText('worker_group_store_unavailable')).toBeInTheDocument();
    expect(screen.queryByText('No visible Groups are configured.')).not.toBeInTheDocument();
    expect(screen.queryByText(/soulbound|on-chain/i)).not.toBeInTheDocument();
  });

  it.each([
    [undefined, 'worker_group_response_session_identity_missing'],
    [OTHER_SESSION_ID, 'worker_group_response_session_identity_mismatch'],
  ])('fails closed when a Worker response has non-exact session identity (%s)', async (responseSessionId, reason) => {
    const fetchImpl = jest.fn(
      async (input: RequestInfo | URL) =>
        new Response(
          JSON.stringify({
            ok: true,
            ...(responseSessionId ? { sessionId: responseSessionId } : {}),
            sessionSlug: 'alpha',
            ...(new URL(String(input)).pathname.endsWith('/groups/list') ? { groups: [] } : { memberships: [] }),
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    );

    render(
      <WorkerGroupMembershipPanel
        canReadGroups={true}
        workerUrl="https://session-worker.example"
        workerToken="worker-token"
        sessionId={SESSION_ID}
        sessionSlug="alpha"
        fetchImpl={fetchImpl as typeof fetch}
      />,
    );

    expect(await screen.findByText(reason)).toBeInTheDocument();
    expect(screen.queryByText('No visible Groups are configured.')).not.toBeInTheDocument();
  });

  describe('who can remove members', () => {
    const groupWith = (groupId: string, label: string, removalAuth?: string) => ({
      groupId,
      sessionSlug: 'alpha',
      label,
      joinMode: 'open',
      memberVisibility: 'session',
      ...(removalAuth ? { removalAuth } : {}),
    });
    const memberOf = (...groups: ReturnType<typeof groupWith>[]) =>
      jest.fn(async (input: RequestInfo | URL) => {
        const pathname = new URL(String(input)).pathname;
        const body = pathname.endsWith('/groups/my-memberships')
          ? {
              memberships: groups.map((group) => ({
                group,
                member: { sessionSlug: 'alpha', principalKey: 'evm:0xaa' },
                memberCount: 3,
              })),
            }
          : { groups: [] };
        return new Response(JSON.stringify({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', ...body }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      });

    it('offers Leave only on groups whose members may leave, and treats an unset group as both', async () => {
      const fetchImpl = memberOf(
        groupWith('both', 'Both reviewers', 'both'),
        groupWith('admins', 'Admin reviewers', 'admin_only'),
        groupWith('self', 'Member reviewers', 'member_only'),
        groupWith('fixed', 'Fixed reviewers', 'neither'),
        groupWith('legacy', 'Legacy reviewers'),
      );

      render(<WorkerGroupMembershipPanel envelope={envelope} fetchImpl={fetchImpl as typeof fetch} />);

      expect(await screen.findByRole('button', { name: 'Leave Both reviewers' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Leave Member reviewers' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Leave Legacy reviewers' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Leave Admin reviewers' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Leave Fixed reviewers' })).not.toBeInTheDocument();
      expect(screen.getByRole('article', { name: 'Admin reviewers' })).toHaveTextContent('Joined');
      expect(screen.getByRole('article', { name: 'Fixed reviewers' })).toHaveTextContent('Joined');
    });

    it("says in a group's details who can remove members and what that means", async () => {
      const fetchImpl = memberOf(groupWith('admins', 'Admin reviewers', 'admin_only'));

      render(
        <WorkerGroupMembershipPanel
          envelope={envelope}
          selectedGroupId="admins"
          fetchImpl={fetchImpl as typeof fetch}
        />,
      );

      const row = await screen.findByTestId('ce-worker-group-removal-auth');
      expect(row).toHaveTextContent('Who can remove members:Admins only');
      expect(screen.queryByRole('button', { name: 'Leave Admin reviewers' })).not.toBeInTheDocument();
      expect(screen.getByRole('region', { name: 'Group actions' })).toHaveTextContent('Joined');
      const help = screen.getByRole('button', { name: 'About who can remove members' });
      expect(row).toContainElement(help);
      fireEvent.click(help);
      await waitFor(() => expect(help).toHaveFocus());
      expect(await screen.findByRole('tooltip')).toHaveTextContent('Admins can remove members. Members can’t leave.');
    });
  });

  describe('join choices', () => {
    const secretGroup = {
      groupId: 'salon',
      sessionSlug: 'alpha',
      label: 'Salon',
      joinMode: 'group_password',
      listed: true,
      memberVisibility: 'members',
    };
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    const workerWith = (join: (body: Record<string, unknown>) => Response, group = secretGroup) =>
      jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const pathname = new URL(String(input)).pathname;
        if (pathname.endsWith('/groups/join')) return join(JSON.parse(String(init?.body || '{}')));
        if (pathname.endsWith('/groups/my-memberships'))
          return json({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', memberships: [] });
        return json({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', groups: [group] });
      });

    it('joins a listed group with a claim code, never with its id alone', async () => {
      const fetchImpl = workerWith(() =>
        json({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', group: secretGroup }),
      );
      render(<WorkerGroupMembershipPanel envelope={envelope} fetchImpl={fetchImpl as typeof fetch} />);

      const field = await screen.findByLabelText('Invite link or password for Salon');
      // The only Join is the code field's: without a code it says what to give, and sends nothing.
      fireEvent.click(screen.getByRole('button', { name: 'Join Salon' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Paste the invite link, or type the group password.');
      expect(fetchImpl.mock.calls.some(([input]) => String(input).endsWith('/groups/join'))).toBe(false);
      fireEvent.change(field, { target: { value: 'A'.repeat(32) } });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Join Salon' }));

      expect(await screen.findByRole('status')).toHaveTextContent('Joined Salon.');
      const join = fetchImpl.mock.calls.find(([input]) => String(input).endsWith('/groups/join'));
      expect(JSON.parse(String(join?.[1]?.body))).toMatchObject({ groupId: 'salon', secret: 'a'.repeat(32) });
    });

    it('says one sentence when the code is refused', async () => {
      const fetchImpl = workerWith(() =>
        json({ error: 'Worker group request failed.', reason: 'worker_group_join_refused' }, 403),
      );
      render(<WorkerGroupMembershipPanel envelope={envelope} fetchImpl={fetchImpl as typeof fetch} />);

      fireEvent.change(await screen.findByLabelText('Invite link or password for Salon'), {
        target: { value: 'b'.repeat(32) },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Join Salon' }));
      expect(
        await screen.findByText('That link, invite or password didn’t work. Ask whoever invited you for a new one.'),
      ).toBeInTheDocument();
      // Beside the field it is about, not at the top of the list.
      expect(screen.getByLabelText('Invite link or password for Salon').closest('form')).toContainElement(
        screen.getByRole('alert'),
      );
      // Typing a new code puts it away.
      fireEvent.change(screen.getByLabelText('Invite link or password for Salon'), { target: { value: 'c' } });
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
      // The next refusal shows again, even with the same words.
      fireEvent.change(screen.getByLabelText('Invite link or password for Salon'), {
        target: { value: 'c'.repeat(32) },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Join Salon' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('That link, invite or password didn’t work.');
    });

    it('says a plain sentence for a join failure the page has no words for', async () => {
      const fetchImpl = workerWith(() =>
        json({ error: 'Worker group request failed.', reason: 'worker_group_x' }, 400),
      );
      render(<WorkerGroupMembershipPanel envelope={envelope} fetchImpl={fetchImpl as typeof fetch} />);
      fireEvent.change(await screen.findByLabelText('Invite link or password for Salon'), {
        target: { value: 'b'.repeat(32) },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Join Salon' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Could not join this group. Please retry or contact the session host.',
      );
    });

    it('explains when a one-use invitation is needed', async () => {
      const fetchImpl = workerWith(() => json({}, 500), { ...secretGroup, joinMode: 'one_use' });
      render(<WorkerGroupMembershipPanel envelope={envelope} fetchImpl={fetchImpl as typeof fetch} />);
      expect(await screen.findByLabelText('Invite link or password for Salon')).toHaveAccessibleDescription(
        'Ask the host for your own one-use invite link.',
      );
    });

    it('shows a signed-out person what the group needs, and signs in with what they typed', async () => {
      const onSignIn = jest.fn();
      const fetchImpl = workerWith(() => json({}, 500));
      render(
        <WorkerGroupMembershipPanel
          canReadGroups={true}
          allowAnonymousGroupDiscovery={true}
          workerUrl="https://session-worker.example"
          sessionId={SESSION_ID}
          sessionSlug="alpha"
          onSignIn={onSignIn}
          fetchImpl={fetchImpl as typeof fetch}
        />,
      );
      const field = await screen.findByLabelText('Invite link or password for Salon');
      expect(field).toHaveAccessibleDescription('Ask the host for the shared group password.');
      expect(screen.queryByRole('button', { name: 'Sign in to join Salon' })).not.toBeInTheDocument();
      fireEvent.change(field, { target: { value: 'river-stone-lamp' } });
      fireEvent.click(screen.getByRole('button', { name: 'Join Salon' }));
      expect(onSignIn).toHaveBeenCalledWith('salon', 'river-stone-lamp');
      expect(fetchImpl.mock.calls.some(([input]) => String(input).endsWith('/groups/join'))).toBe(false);
    });

    it('takes the code out of a pasted invite link', async () => {
      const fetchImpl = workerWith(() =>
        json({ ok: true, sessionId: SESSION_ID, sessionSlug: 'alpha', group: secretGroup }),
      );
      render(<WorkerGroupMembershipPanel envelope={envelope} fetchImpl={fetchImpl as typeof fetch} />);
      fireEvent.change(await screen.findByLabelText('Invite link or password for Salon'), {
        target: { value: ` https://contextengine.sh/session/alpha?joinGroup=salon#groupInvite=${'c'.repeat(32)} ` },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Join Salon' }));
      expect(await screen.findByRole('status')).toHaveTextContent('Joined Salon.');
      const join = fetchImpl.mock.calls.find(([input]) => String(input).endsWith('/groups/join'));
      expect(JSON.parse(String(join?.[1]?.body))).toMatchObject({ groupId: 'salon', secret: 'c'.repeat(32) });
    });

    it.each([
      [
        'another group’s link',
        `https://contextengine.sh/session/alpha?joinGroup=other#groupInvite=${'c'.repeat(32)}`,
        'That invite link is for another group.',
      ],
      [
        'another session’s link',
        `https://contextengine.sh/session/beta?joinGroup=salon#groupInvite=${'c'.repeat(32)}`,
        'That invite link is for another session.',
      ],
      [
        'a link with no invite in it',
        'https://contextengine.sh/session/alpha?joinGroup=salon',
        'That link has no invite in it. Ask for the invite link or the group password.',
      ],
    ])('says what is wrong with %s and sends nothing', async (_name, value, problem) => {
      const fetchImpl = workerWith(() => json({}, 500));
      render(<WorkerGroupMembershipPanel envelope={envelope} fetchImpl={fetchImpl as typeof fetch} />);
      fireEvent.change(await screen.findByLabelText('Invite link or password for Salon'), { target: { value } });
      fireEvent.click(screen.getByRole('button', { name: 'Join Salon' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(problem);
      expect(fetchImpl.mock.calls.some(([input]) => String(input).endsWith('/groups/join'))).toBe(false);
    });
  });
});
