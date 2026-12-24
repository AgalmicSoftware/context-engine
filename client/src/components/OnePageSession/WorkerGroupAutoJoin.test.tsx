import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import {
  getWorkerSessionToken,
  getCachedWorkerSessionToken,
  WorkerSignInNeededError,
} from '../../utilities/worker/workerAuth';
import WorkerGroupAutoJoin from './WorkerGroupAutoJoin';
import { groupJoinForSubmit, pendingSubmitInvitation } from '../../domains/worker/workerGroupAutoJoinContext';
import {
  AUTO_JOIN_STORAGE_KEY,
  readPendingAutoJoin,
  savePendingAutoJoin,
} from '../../domains/worker/workerGroupAutoJoinIntent';
import { fetchWorkerCanonicalSessionBootstrap } from '../../utilities/session/sessionWorkerDiscovery';
import { VOICE_DIALOG_NOTICE_SLOT_ID } from '../../utilities/ui/voiceDialogNoticeSlot';
import { rememberWorkerGroupAutoJoinCancellation } from '../../domains/worker/workerGroupAutoJoinPreference';
import { buildWorkerGroupJoinCredentials } from '../../domains/worker/workerGroupSecrets';
import { forgetGroupReadHeader, saveGroupReadHeader } from '../../utilities/worker/workerGroupReadProof';
jest.mock('../../utilities/session/sessionWorkerDiscovery', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../utilities/session/sessionWorkerDiscovery'),
  fetchWorkerCanonicalSessionBootstrap: jest.fn(),
}));
const bootstrap = jest.mocked(fetchWorkerCanonicalSessionBootstrap);

// The password's key takes 600,000 rounds to stretch; its proof is tested in workerGroupSecrets.test.ts.
jest.mock('../../domains/worker/workerGroupSecrets', () => {
  const actual = jest.requireActual<Record<string, unknown>>('../../domains/worker/workerGroupSecrets');
  return { ...actual, buildWorkerGroupJoinCredentials: jest.fn(actual.buildWorkerGroupJoinCredentials as never) };
});
const credentials = jest.mocked(buildWorkerGroupJoinCredentials);

jest.mock('../../utilities/worker/workerAuth', () => {
  const { WorkerSignInNeededError, isWorkerSignInNeededError, subscribeWorkerSessionToken } = jest.requireActual<
    typeof import('../../utilities/worker/workerAuth')
  >('../../utilities/worker/workerAuth');
  return {
    WorkerSignInNeededError,
    isWorkerSignInNeededError,
    subscribeWorkerSessionToken,
    getCachedWorkerSessionToken: jest.fn(),
    getWorkerSessionToken: jest.fn(),
    noteWorkerAccessChanged: jest.fn(),
  };
});
const getToken = jest.mocked(getWorkerSessionToken);
const cachedToken = jest.mocked(getCachedWorkerSessionToken);
const notifySignIn = () => window.dispatchEvent(new Event('ce:worker-session-token'));
const sessionId = '0x11111111111111111111111111111111';
const account = '0x0000000000000000000000000000000000000001';
const group = {
  groupId: 'participants-2026',
  sessionSlug: 'alpha',
  label: 'Participants 2026',
  joinMode: 'open',
  memberVisibility: 'session',
};
const config = {
  slug: 'alpha',
  sessionIdHex: sessionId,
  corsWorkerUrl: 'https://worker.example',
  sessionModeProfile: cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE),
  groupJoinChoices: true,
};
const props = {
  sessionConfig: config,
  sessionSlug: 'alpha',
  account,
  provider: null,
  loginComplete: true,
  toggleLoginModal: jest.fn(),
};
const response = (data: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify({ ok: status === 200, sessionId, sessionSlug: 'alpha', ...data }), { status });
const flush = () =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
const tick = (ms = 5000) =>
  act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
const settle = async () => {
  for (let step = 0; step < 6; step++) await flush();
};
let fetchMock: jest.MockedFunction<typeof fetch>;
const originalFetch = global.fetch;

const readPendingAutoJoinFixture = () => ({
  version: 1,
  sessionSlug: 'alpha',
  groupId: 'participants-2026',
  workerOrigin: 'https://worker.example',
  sessionId,
  createdAt: Date.now(),
});

describe('WorkerGroupAutoJoin', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    sessionStorage.clear();
    localStorage.clear();
    bootstrap.mockReset().mockResolvedValue({
      config,
      sessionId,
      sessionSlug: 'alpha',
      workerOrigin: 'https://worker.example',
      configRevision: 'v1',
    });
    window.history.replaceState(
      { keep: true },
      '',
      '/session/alpha?joinGroup=participants-2026&view=questions#questions',
    );
    getToken.mockReset().mockResolvedValue('test-token');
    cachedToken.mockReset().mockResolvedValue('');
    fetchMock = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes('/groups/list')) return response({ groups: [group] });
      if (String(input).includes('/groups/my-memberships')) return response({ memberships: [] });
      if (String(input).includes('/groups/join')) return response({ group, memberCount: 1 });
      throw new Error(`Unexpected request: ${input}`);
    });
    global.fetch = fetchMock;
  });
  afterEach(() => {
    jest.useRealTimers();
    global.fetch = originalFetch;
  });
  const joins = () => fetchMock.mock.calls.filter(([url]) => String(url).includes('/groups/join'));

  it('keeps the invite a link brought when the host saves it after this first read the tab', async () => {
    const token = 'gp:river-stone-lamp-oak';
    // As on a fresh tab whose first render was hidden: the host's layout effect saves the link's invite after this
    // component read the tab and before its own effect reads the link, whose fragment is already gone.
    const SaveLate = () => {
      React.useLayoutEffect(() => savePendingAutoJoin({ ...readPendingAutoJoinFixture(), version: 1, token }), []);
      return null;
    };
    render(
      <>
        <WorkerGroupAutoJoin {...props} account="" loginComplete={false} />
        <SaveLate />
      </>,
    );
    await settle();
    expect(readPendingAutoJoin()?.token).toBe(token);
  });

  it('retains the link through sign-in, joins once immediately after login and cleans only its parameter', async () => {
    const changed = jest.fn();
    window.addEventListener('ce:worker-groups-changed', changed);
    const { rerender } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    expect(screen.getByText('Will be joined upon sign-in', { exact: false })).toBeInTheDocument();
    await flush();
    expect(screen.getByText('Participants 2026:')).toBeInTheDocument();
    expect(getToken).not.toHaveBeenCalled();
    expect(joins()).toHaveLength(0);
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).has('Authorization')).toBe(false);
    // The link shows a private session's group names to someone signed out.
    expect(new URL(String(fetchMock.mock.calls[0][0])).searchParams.get('joinGroup')).toBe(group.groupId);
    expect(screen.queryByRole('button', { name: /sign in/i })).not.toBeInTheDocument();
    expect(screen.queryByText('Group invitation')).not.toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Participants 2026: Will be joined upon sign-in');
    rerender(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
    expect(joins()).toHaveLength(1);
    const [url, init] = joins()[0];
    expect(url).toBe('https://worker.example/groups/join');
    expect(JSON.parse(String(init?.body))).toEqual({ groupId: group.groupId, sessionId });
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer test-token');
    expect(window.location.search).toBe('?view=questions');
    expect(window.location.hash).toBe('#questions');
    expect(window.history.state).toEqual({
      keep: true,
      ceLinkedWorkerGroup: { sessionSlug: 'alpha', groupId: group.groupId },
    });
    rerender(<WorkerGroupAutoJoin {...props} sessionConfig={{ ...config }} />);
    await tick(10000);
    expect(joins()).toHaveLength(1);
    expect(changed).toHaveBeenCalledTimes(1);
    window.removeEventListener('ce:worker-groups-changed', changed);
  });

  it('dismisses a new join after ten seconds and stays silent on reload', async () => {
    const { unmount } = render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    await tick(9999);
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
    await tick(1);
    expect(screen.queryByTestId('ce-session-worker-group-auto-join')).not.toBeInTheDocument();
    unmount();
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(screen.queryByTestId('ce-session-worker-group-auto-join')).not.toBeInTheDocument();
    expect(joins()).toHaveLength(1);
  });

  // The interview lists no link's group: its banner, at the top, is where the join waits or is cancelled.
  it('shows a waiting link at the top of the open interview, then the join itself', async () => {
    const slot = document.createElement('div');
    slot.id = VOICE_DIALOG_NOTICE_SLOT_ID;
    document.body.append(slot);
    try {
      const { rerender } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
      await flush();
      expect(slot).toContainElement(screen.getByTestId('ce-session-worker-group-auto-join'));
      expect(screen.getByRole('button', { name: 'Cancel auto-join' })).toBeInTheDocument();
      rerender(<WorkerGroupAutoJoin {...props} />);
      await flush();
      expect(slot).toContainElement(screen.getByText('Joined Participants 2026.'));
      expect(joins()).toHaveLength(1);
    } finally {
      slot.remove();
    }
  });

  it('stops the sign-in join when the link’s group is unticked while it reads the groups', async () => {
    let releaseMemberships = () => {};
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input).includes('/groups/my-memberships'))
        await new Promise<void>((resolve) => {
          releaseMemberships = resolve;
        });
      return original(input, init);
    });
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/groups/my-memberships'))).toBe(true);
    rememberWorkerGroupAutoJoinCancellation({
      workerUrl: 'https://worker.example',
      sessionSlug: 'alpha',
      sessionId,
      groupId: group.groupId,
    });
    releaseMemberships();
    await flush();
    expect(joins()).toHaveLength(0);
    expect(screen.getByText('Auto-join cancelled. Join whenever you choose.')).toBeInTheDocument();
  });

  it('preserves source, mode, worker bootstrap, and prefill context after joining', async () => {
    window.history.replaceState(
      { keep: true },
      '',
      '/session/alpha?mode=interview&src=partner&groups=EDDY-2026&joinGroup=participants-2026&worker=https%3A%2F%2Fworker.example#prefill=abc',
    );
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
    expect(joins()).toHaveLength(1);
    expect(window.location.pathname).toBe('/session/alpha');
    expect(window.location.search).toBe(
      '?mode=interview&src=partner&groups=EDDY-2026&worker=https%3A%2F%2Fworker.example',
    );
    expect(window.location.hash).toBe('#prefill=abc');
    expect(window.history.state).toEqual({
      keep: true,
      ceLinkedWorkerGroup: { sessionSlug: 'alpha', groupId: group.groupId },
    });
  });

  it.each(['unreachable', 'identity-mismatch'])(
    'falls back to the group ID if public metadata is %s without blocking sign-in',
    async (variant) => {
      const original = fetchMock.getMockImplementation();
      fetchMock.mockImplementationOnce(async () => {
        if (variant === 'unreachable') throw new Error('Offline');
        return response({
          sessionId: '0x22222222222222222222222222222222',
          groups: [{ ...group, label: 'Wrong group' }],
        });
      });
      const { rerender } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
      await flush();
      expect(screen.getByText('participants-2026:')).toBeInTheDocument();
      expect(screen.queryByText(/Wrong group/)).not.toBeInTheDocument();
      expect(getToken).not.toHaveBeenCalled();
      fetchMock.mockImplementation(original!);
      rerender(<WorkerGroupAutoJoin {...props} />);
      await flush();
      expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
      expect(joins()).toHaveLength(1);
    },
  );

  it('does not replace a newer invitation label with a late public lookup', async () => {
    let resolveOld: (response: Response) => void = () => {};
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    await flush();
    fetchMock.mockImplementation(async () =>
      response({ groups: [{ ...group, groupId: 'other-group', label: 'Other participants' }] }),
    );
    act(() => {
      window.history.pushState({}, '', '/session/alpha?joinGroup=other-group');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await flush();
    expect(screen.getByText('Other participants:')).toBeInTheDocument();
    await act(async () => resolveOld(response({ groups: [group] })));
    expect(screen.getByText('Other participants:')).toBeInTheDocument();
    expect(getToken).not.toHaveBeenCalled();
  });

  it('allows cancellation before sign-in without leaving a retry on refresh', async () => {
    const { unmount } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    // Short on screen; a screen reader still hears what it cancels.
    expect(screen.getByRole('button', { name: 'Cancel auto-join' })).toHaveTextContent(/^Cancel$/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    expect(screen.getByText('Auto-join cancelled.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss group notice' }));
    expect(screen.queryByTestId('ce-session-worker-group-auto-join')).not.toBeInTheDocument();
    unmount();
    render(<WorkerGroupAutoJoin {...props} />);
    await tick();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ce-session-worker-group-auto-join')).not.toBeInTheDocument();
  });

  it('cancels while authentication is pending without restarting after account changes', async () => {
    let resolveToken: (token: string) => void = () => {};
    getToken.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveToken = resolve;
        }),
    );
    const { rerender } = render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(getToken).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    await act(async () => resolveToken('old-token'));
    rerender(<WorkerGroupAutoJoin {...props} account="0x0000000000000000000000000000000000000002" />);
    await tick();
    expect(joins()).toHaveLength(0);
    expect(readPendingAutoJoin()).toBeNull();
  });

  it('remembers cancellation across a new visit until an explicit Join', async () => {
    getToken.mockImplementationOnce(() => new Promise(() => {}));
    const { unmount } = render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    unmount();
    window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026&mode=interview');
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(joins()).toHaveLength(0);
    expect(window.location.search).toBe('?mode=interview');
    fireEvent.click(screen.getByRole('button', { name: /Join participants-2026/ }));
    await flush();
    expect(joins()).toHaveLength(1);
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
  });

  it('keeps a cancellation for every account in this browser on a fresh visit', async () => {
    getToken.mockImplementationOnce(() => new Promise(() => {}));
    const { unmount } = render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    unmount();
    window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026');
    render(<WorkerGroupAutoJoin {...props} account="0x0000000000000000000000000000000000000002" />);
    await flush();
    expect(joins()).toHaveLength(0);
  });

  it('keeps a signed-out cancellation when the visitor returns already signed in', async () => {
    const { unmount } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    unmount();
    window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026');
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(joins()).toHaveLength(0);
  });

  it('keeps a cancellation made before the invitation resolved when the visitor returns signed in', async () => {
    bootstrap.mockImplementationOnce(() => new Promise(() => {}));
    window.history.replaceState(
      {},
      '',
      '/session/alpha?joinGroup=participants-2026&worker=https%3A%2F%2Fworker.example',
    );
    const { unmount } = render(
      <WorkerGroupAutoJoin {...props} account="" loginComplete={false} sessionConfig={null} sessionSlug="" />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    unmount();
    window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026');
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(joins()).toHaveLength(0);
  });

  it('keeps a pre-login cancellation through sign-in and a later signed-in visit', async () => {
    const { rerender, unmount } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    rerender(<WorkerGroupAutoJoin {...props} />);
    await flush();
    unmount();
    window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026');
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(getToken).not.toHaveBeenCalled();
    expect(joins()).toHaveLength(0);
    expect(screen.getByRole('button', { name: /Join participants-2026/ })).toBeInTheDocument();
  });

  it('recognizes existing members without posting another join', async () => {
    fetchMock.mockImplementation(async (url: RequestInfo | URL) =>
      response(
        String(url).includes('/my-memberships')
          ? { memberships: [{ group, member: { sessionSlug: 'alpha' } }] }
          : { groups: [group] },
      ),
    );
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(screen.queryByTestId('ce-session-worker-group-auto-join')).not.toBeInTheDocument();
    expect(readPendingAutoJoin()).toBeNull();
    expect(joins()).toHaveLength(0);
    expect(window.location.search).toBe('?view=questions');
  });

  it.each(['admin_add', 'expired', 'missing'])('does not auto-join an %s group', async (variant) => {
    fetchMock.mockImplementation(async (url: RequestInfo | URL) =>
      response(
        String(url).includes('/my-memberships')
          ? { memberships: [] }
          : {
              groups:
                variant === 'missing'
                  ? []
                  : [{ ...group, ...(variant === 'expired' ? { joinEndsAt: '2000-01-01' } : { joinMode: variant }) }],
            },
      ),
    );
    render(<WorkerGroupAutoJoin {...props} />);
    await tick();
    // A group missing from the list may be unlisted, so it asks for the invitation's code; the id never joins.
    if (variant === 'missing') expect(screen.getByRole('status')).toHaveTextContent('Needs an invite link or password');
    else expect(screen.getByRole('alert')).toHaveTextContent('not open');
    expect(joins()).toHaveLength(0);
  });

  it('says a missing group is unavailable on a Worker without join choices', async () => {
    fetchMock.mockImplementation(async (url: RequestInfo | URL) =>
      response(String(url).includes('/my-memberships') ? { memberships: [] } : { groups: [] }),
    );
    render(<WorkerGroupAutoJoin {...props} sessionConfig={{ ...config, groupJoinChoices: undefined }} />);
    await tick();
    expect(screen.getByRole('alert')).toHaveTextContent('This group is unavailable in this session.');
    expect(screen.queryByLabelText(/Invite link or password for/)).not.toBeInTheDocument();
    expect(joins()).toHaveLength(0);
  });

  describe('a group that needs a password or claim code', () => {
    const secretGroup = { ...group, joinMode: 'group_password', listed: false };
    const listing = (groups: unknown[]) =>
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input).includes('/groups/list')) return response({ groups });
        if (String(input).includes('/groups/my-memberships')) return response({ memberships: [] });
        if (String(input).includes('/groups/join')) return response({ group: secretGroup, memberCount: 1 });
        throw new Error(`Unexpected request: ${input}`);
      });

    it('takes a link’s password out of the address, keeps it in this tab, and joins with a proof, not the password', async () => {
      listing([]);
      window.history.replaceState(
        {},
        '',
        '/session/alpha?joinGroup=participants-2026#claim=abc&groupInvite=gp%3Ariver-stone-lamp-oak',
      );
      const { rerender } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
      await flush();
      expect(window.location.hash).toBe('#claim=abc');
      expect(readPendingAutoJoin()?.token).toBe('gp:river-stone-lamp-oak');
      // Unlisted: no name before sign-in, and nothing to type, since the link carries the password.
      expect(screen.getByRole('status')).toHaveTextContent('Group invitation: Will be joined upon sign-in');
      const proof = `0x${'ab'.repeat(65)}`;
      credentials.mockResolvedValueOnce({ proof });
      rerender(<WorkerGroupAutoJoin {...props} />);
      await settle();
      expect(credentials).toHaveBeenCalledWith({
        token: 'gp:river-stone-lamp-oak',
        sessionId,
        groupId: group.groupId,
        address: account,
      });
      expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
      const body = JSON.parse(String(joins()[0][1]?.body));
      expect(body).toEqual({ groupId: group.groupId, proof, sessionId });
      expect(readPendingAutoJoin()).toBeNull();
    });

    it('joins by the link’s group id when a private session keeps its group list from outsiders', async () => {
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input).includes('/groups/list')) return response({ reason: 'private_session_invite_required' }, 403);
        if (String(input).includes('/groups/my-memberships')) return response({ memberships: [] });
        if (String(input).includes('/groups/join')) return response({ group: secretGroup, memberCount: 1 });
        throw new Error(`Unexpected request: ${input}`);
      });
      window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026#groupInvite=gp%3Ariver-stone');
      const proof = `0x${'ab'.repeat(65)}`;
      credentials.mockResolvedValueOnce({ proof });
      // Without join choices a missing group would read as gone; a refused list says nothing either way.
      render(<WorkerGroupAutoJoin {...props} sessionConfig={{ ...config, groupJoinChoices: undefined }} />);
      await settle();
      expect(JSON.parse(String(joins()[0][1]?.body))).toEqual({ groupId: group.groupId, proof, sessionId });
      expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
    });

    it('joins a private session’s unlisted group by the link’s id, even without join choices', async () => {
      listing([]);
      window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026#groupInvite=gp%3Ariver-stone');
      const proof = `0x${'ab'.repeat(65)}`;
      credentials.mockResolvedValueOnce({ proof });
      const readProof = `participants-2026:0x${'cd'.repeat(65)}`;
      saveGroupReadHeader({ workerUrl: 'https://worker.example', sessionSlug: 'alpha', sessionId, header: readProof });
      try {
        render(<WorkerGroupAutoJoin {...props} sessionConfig={{ ...config, groupJoinChoices: undefined }} />);
        await settle();
        expect(JSON.parse(String(joins()[0][1]?.body))).toEqual({ groupId: group.groupId, proof, sessionId });
      } finally {
        forgetGroupReadHeader('https://worker.example', 'alpha');
      }
    });

    it('on a Worker before private sessions, still says a missing group is gone without posting a join', async () => {
      listing([]);
      window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026#groupInvite=gp%3Ariver-stone');
      render(<WorkerGroupAutoJoin {...props} sessionConfig={{ ...config, groupJoinChoices: undefined }} />);
      await settle();
      expect(screen.getByRole('alert')).toHaveTextContent('This group is unavailable in this session.');
      expect(joins()).toHaveLength(0);
    });

    it('asks for a code without one, and sends a typed claim code as the secret', async () => {
      listing([secretGroup]);
      render(<WorkerGroupAutoJoin {...props} />);
      await settle();
      expect(joins()).toHaveLength(0);
      expect(screen.getByRole('status')).toHaveTextContent('Needs an invite link or password from the group’s host.');
      fireEvent.change(screen.getByLabelText(/Invite link or password for/), {
        target: { value: 'ABCDEF0123456789abcdef0123456789' },
      });
      fireEvent.click(screen.getByRole('button', { name: /^Join / }));
      await settle();
      expect(JSON.parse(String(joins()[0][1]?.body))).toEqual({
        groupId: group.groupId,
        secret: 'abcdef0123456789abcdef0123456789',
        sessionId,
      });
    });

    it.each([
      ['another group’s', `/session/alpha?joinGroup=other`, 'That invite link is for another group.'],
      ['another session’s', `/session/beta?joinGroup=participants-2026`, 'That invite link is for another session.'],
    ])('refuses %s pasted link without sending its code', async (_name, path, problem) => {
      listing([secretGroup]);
      render(<WorkerGroupAutoJoin {...props} />);
      await settle();
      fireEvent.change(screen.getByLabelText(/Invite link or password for/), {
        target: { value: `https://contextengine.sh${path}#groupInvite=${'c'.repeat(32)}` },
      });
      fireEvent.click(screen.getByRole('button', { name: /^Join / }));
      await settle();
      expect(screen.getByRole('alert')).toHaveTextContent(problem);
      expect(joins()).toHaveLength(0);
    });

    it('says one sentence for a refused join, and lets another code be tried', async () => {
      listing([secretGroup]);
      fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
        if (String(input).includes('/groups/list')) return response({ groups: [secretGroup] });
        if (String(input).includes('/groups/my-memberships')) return response({ memberships: [] });
        return response({ reason: 'worker_group_join_refused' }, 403);
      });
      sessionStorage.setItem(
        AUTO_JOIN_STORAGE_KEY,
        JSON.stringify({ ...readPendingAutoJoinFixture(), token: 'abcdef0123456789abcdef0123456789' }),
      );
      const { rerender } = render(<WorkerGroupAutoJoin {...props} />);
      await settle();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'That link, invite or password didn’t work. Ask whoever invited you for a new one.',
      );
      // Another account doesn't send the refused code again.
      rerender(<WorkerGroupAutoJoin {...props} account={`0x${'2'.repeat(40)}`} />);
      await settle();
      expect(joins()).toHaveLength(1);
      expect(screen.getByRole('alert')).toHaveTextContent('That link, invite or password didn’t work.');
      expect(screen.getByLabelText(/Invite link or password for/)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
      // The refused code leaves the tab, so a reload doesn't send it again.
      const kept = JSON.parse(sessionStorage.getItem(AUTO_JOIN_STORAGE_KEY) || '{}');
      expect(kept.groupId).toBe(secretGroup.groupId);
      expect(kept).not.toHaveProperty('token');
    });
  });

  it('fails closed on wrong-session data before joining', async () => {
    fetchMock.mockImplementation(async () =>
      response({ sessionId: '0x22222222222222222222222222222222', groups: [group] }),
    );
    render(<WorkerGroupAutoJoin {...props} />);
    await tick();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(joins()).toHaveLength(0);
  });

  it('leaves a rejected join retryable and never reports success', async () => {
    const initial = fetchMock.getMockImplementation();
    fetchMock.mockImplementation(async (url: RequestInfo | URL) =>
      String(url).includes('/groups/join')
        ? response({ reason: 'worker_group_member_cap_exceeded' }, 409)
        : initial!(url),
    );
    render(<WorkerGroupAutoJoin {...props} />);
    await tick();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('This group has reached its member limit.');
    expect(window.location.search).toContain('joinGroup');
    await tick(10000);
    expect(joins()).toHaveLength(1);
    fetchMock.mockImplementation(initial!);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await tick();
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
    expect(joins()).toHaveLength(2);
  });

  it('says a declined sign-in plainly, never the wallet’s text, and keeps the join retryable', async () => {
    getToken.mockRejectedValueOnce(
      Object.assign(new Error(`user rejected signing (action="signMessage", from="${account}", nonce: n1681)`), {
        code: 'ACTION_REJECTED',
      }),
    );
    render(<WorkerGroupAutoJoin {...props} />);
    await tick();
    expect(screen.getByRole('alert')).toHaveTextContent('Sign-in was cancelled.');
    expect(screen.getByRole('alert')).not.toHaveTextContent(account);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await tick();
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
  });

  it('on opening, joins only with a sign-in that asks nothing, and otherwise waits for a press', async () => {
    getToken.mockRejectedValueOnce(new WorkerSignInNeededError());
    render(<WorkerGroupAutoJoin {...props} />);
    await tick();
    expect(getToken).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: false }));
    expect(screen.getByRole('status')).toHaveTextContent('Will be joined upon sign-in');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(joins()).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: /^Sign in to join / }));
    await tick();
    expect(getToken).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: true }));
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
  });

  it('joins without another press when the saved-answer read signs in to this session', async () => {
    getToken.mockRejectedValueOnce(new WorkerSignInNeededError());
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(screen.getByRole('button', { name: /^Sign in to join / })).toBeInTheDocument();
    // A sign-in elsewhere in the tab doesn't make this invitation ready.
    notifySignIn();
    await flush();
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(joins()).toHaveLength(0);

    cachedToken.mockResolvedValue('ready-token');
    notifySignIn();
    notifySignIn();
    await flush();
    expect(cachedToken).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionSlug: props.sessionSlug,
        sessionConfig: config,
        workerUrl: config.corsWorkerUrl,
        context: expect.objectContaining({ account }),
      }),
    );
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(joins()).toHaveLength(1);
    expect(new Headers(joins()[0][1]?.headers).get('Authorization')).toBe('Bearer ready-token');
    expect(screen.queryByRole('button', { name: /^Sign in to join / })).toBeNull();
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
    expect(readPendingAutoJoin()).toBeNull();
  });

  it('catches a sign-in already completed by the time the quiet attempt asks for a press', async () => {
    getToken.mockRejectedValueOnce(new WorkerSignInNeededError());
    cachedToken.mockResolvedValue('ready-token');
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(joins()).toHaveLength(1);
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
  });

  it('shares the join with Submit when sign-in finishes at the same time', async () => {
    getToken.mockRejectedValueOnce(new WorkerSignInNeededError());
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    const key = pendingSubmitInvitation(props.sessionSlug);
    cachedToken.mockResolvedValue('ready-token');
    notifySignIn();
    const submission = groupJoinForSubmit(props, key);
    await flush();
    expect(await submission).toBe(true);
    expect(await groupJoinForSubmit(props, key)).toBe(true);
    expect(joins()).toHaveLength(1);
  });

  it('does not resume an invitation cancelled while the session sign-in finishes', async () => {
    getToken.mockRejectedValueOnce(new WorkerSignInNeededError());
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    cachedToken.mockResolvedValue('ready-token');
    notifySignIn();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    await flush();
    notifySignIn();
    await flush();
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(joins()).toHaveLength(0);
  });

  it('ignores a late session sign-in for the previous account', async () => {
    getToken.mockRejectedValue(new WorkerSignInNeededError());
    const { rerender } = render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    let finish = (_token: string) => {};
    cachedToken.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    notifySignIn();
    rerender(<WorkerGroupAutoJoin {...props} account="0x0000000000000000000000000000000000000002" />);
    await flush();
    finish('previous-account-token');
    await flush();
    expect(joins()).toHaveLength(0);
    expect(screen.getByRole('button', { name: /^Sign in to join / })).toBeInTheDocument();
  });

  it.each(['joined', 'cancelled', 'failed', 'changed'])(
    'binds a delayed Submit to its original invitation when %s',
    async (outcome) => {
      const { rerender } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
      await flush();
      const key = pendingSubmitInvitation(props.sessionSlug);
      expect(key).toBeTruthy();
      if (outcome === 'cancelled') fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
      if (outcome === 'failed') getToken.mockRejectedValueOnce(new Error('Not available'));
      if (outcome === 'changed') {
        window.history.replaceState(null, '', '/session/alpha?joinGroup=different');
        await act(async () => {
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await flush();
      }
      rerender(<WorkerGroupAutoJoin {...props} />);
      await flush();
      expect(await groupJoinForSubmit(props, key)).toBe(outcome === 'joined');
    },
  );

  it.each(['offline', 'overview', 'busy', 'cancelled', 'refused'])(
    'retries a transient failure only on a fresh Submit (%s)',
    async (cause) => {
      const initial = fetchMock.getMockImplementation()!;
      fetchMock.mockImplementation(async (url: RequestInfo | URL) => {
        if (cause === 'overview' && String(url).includes('/groups/list'))
          return response({ reason: 'worker_group_projection_unavailable' }, 503);
        if (!String(url).includes('/groups/join')) return initial(url);
        if (cause === 'busy') return response({ reason: 'worker_group_coordination_unavailable' }, 503);
        if (cause === 'refused') return response({ reason: 'worker_group_join_refused' }, 403);
        throw new TypeError('Failed to fetch');
      });
      render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />).rerender(
        <WorkerGroupAutoJoin {...props} />,
      );
      await tick(10000);
      const key = pendingSubmitInvitation(props.sessionSlug);
      expect(key).toBeTruthy();
      const count = joins().length;
      if (cause === 'overview') expect(count).toBe(0);
      else expect(count).toBeGreaterThan(0);
      fetchMock.mockImplementation(initial);
      expect(await groupJoinForSubmit(props, key)).toBe(false);
      expect(joins()).toHaveLength(count);
      if (cause === 'cancelled') fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
      if (cause === 'cancelled' || cause === 'refused') {
        expect(groupJoinForSubmit(props)).toBeNull();
        expect(joins()).toHaveLength(count);
        return;
      }
      const first = groupJoinForSubmit(props);
      const second = groupJoinForSubmit(props);
      await tick();
      expect(await first).toBe(true);
      expect(await second).toBe(true);
      expect(joins()).toHaveLength(count + 1);
      expect(groupJoinForSubmit(props)).toBeNull();
    },
  );

  it('asks once on Submit for a returning passkey when public answers needed no sign-in', async () => {
    getToken.mockImplementation(async (options) => {
      if (!options?.prompt) throw new WorkerSignInNeededError();
      return 'unlocked-on-submit';
    });
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(joins()).toHaveLength(0);
    expect(groupJoinForSubmit({ ...props, sessionSlug: 'another-session' })).toBeNull();
    expect(groupJoinForSubmit({ ...props, account: 'another-account' })).toBeNull();
    expect(
      groupJoinForSubmit({ ...props, sessionConfig: { ...config, corsWorkerUrl: 'https://other.example' } }),
    ).toBeNull();
    const pending = groupJoinForSubmit(props);
    const second = groupJoinForSubmit(props);
    await flush();
    expect(await pending).toBe(true);
    expect(await second).toBe(true);
    expect(groupJoinForSubmit(props)).toBeNull();
    expect(joins()).toHaveLength(1);
    expect(getToken.mock.calls.map(([options]) => options?.prompt)).toEqual([false, true]);
  });

  it('releases a waiting submission when the join is cancelled during sign-in', async () => {
    getToken.mockReturnValueOnce(new Promise(() => {}));
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    const settled = jest.fn();
    void groupJoinForSubmit(props)?.then(settled);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    await flush();
    expect(settled).toHaveBeenCalledWith(false);
    expect(groupJoinForSubmit(props)).toBeNull();
    expect(joins()).toHaveLength(0);
  });

  it('asks only for the account that pressed: another account’s join is quiet again', async () => {
    getToken
      .mockRejectedValueOnce(new WorkerSignInNeededError())
      .mockRejectedValueOnce(new Error('The passkey prompt was dismissed.'))
      .mockRejectedValueOnce(new WorkerSignInNeededError());
    const { rerender } = render(<WorkerGroupAutoJoin {...props} />);
    await tick();
    fireEvent.click(screen.getByRole('button', { name: /^Sign in to join / }));
    await tick();
    expect(getToken).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: true }));
    rerender(<WorkerGroupAutoJoin {...props} account="0x0000000000000000000000000000000000000002" />);
    await tick();
    expect(getToken).toHaveBeenCalledTimes(3);
    expect(getToken).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: false }));
    expect(screen.getByRole('button', { name: /^Sign in to join / })).toBeInTheDocument();
    expect(joins()).toHaveLength(0);
  });

  it('waits out a busy session, then says so and keeps the join retryable', async () => {
    const initial = fetchMock.getMockImplementation();
    const busy = () =>
      new Response(
        JSON.stringify({
          error: 'Session config coordination is unavailable; retry.',
          reason: 'worker_group_coordination_unavailable',
        }),
        { status: 503 },
      );
    fetchMock.mockImplementation(async (url: RequestInfo | URL) =>
      String(url).includes('/groups/join') ? busy() : initial!(url),
    );
    render(<WorkerGroupAutoJoin {...props} />);
    await tick(10000);
    // The first try and three waits and retries, then a plain message.
    expect(joins()).toHaveLength(4);
    expect(screen.getByRole('alert')).toHaveTextContent('Many people are joining at once. Try again in a moment.');
    expect(window.location.search).toContain('joinGroup');
    fetchMock.mockImplementation(initial!);
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await tick();
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
  });

  it('invalidates old authentication when the account changes', async () => {
    let resolveOld: (token: string) => void = () => {};
    getToken.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve;
        }),
    );
    const { rerender } = render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(getToken).toHaveBeenCalledTimes(1);
    rerender(<WorkerGroupAutoJoin {...props} account="0x0000000000000000000000000000000000000002" />);
    await act(async () => resolveOld('old-token'));
    await tick();
    expect(joins()).toHaveLength(1);
    expect(
      fetchMock.mock.calls.every(([, init]) => new Headers(init?.headers).get('Authorization') === 'Bearer test-token'),
    ).toBe(true);
  });

  it('invalidates pending authentication on logout and unmount while retaining the invitation', async () => {
    const resolvers: Array<(token: string) => void> = [];
    getToken.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvers.push(resolve);
        }),
    );
    const { rerender, unmount } = render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    rerender(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    await act(async () => resolvers[0]('stale-token'));
    expect(joins()).toHaveLength(0);
    rerender(<WorkerGroupAutoJoin {...props} />);
    await flush();
    unmount();
    await act(async () => resolvers[1]('stale-token'));
    expect(joins()).toHaveLength(0);
    expect(readPendingAutoJoin()?.groupId).toBe(group.groupId);
  });

  it('remembers the original session through navigation and refresh before login', async () => {
    const { unmount } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    expect(readPendingAutoJoin()?.sessionId).toBe(sessionId);
    unmount();
    window.history.pushState({}, '', '/session/beta');
    const betaProps = {
      ...props,
      sessionSlug: 'beta',
      sessionConfig: { ...config, slug: 'beta', corsWorkerUrl: 'https://beta.example' },
    };
    const { rerender } = render(<WorkerGroupAutoJoin {...betaProps} account="" loginComplete={false} />);
    await flush();
    expect(bootstrap).toHaveBeenCalledWith(
      expect.objectContaining({ sessionSlug: 'alpha', workerQueryValue: 'https://worker.example' }),
    );
    expect(joins()).toHaveLength(0);
    rerender(<WorkerGroupAutoJoin {...betaProps} />);
    await flush();
    expect(joins()).toHaveLength(1);
    expect(joins()[0][0]).toBe('https://worker.example/groups/join');
    expect(readPendingAutoJoin()).toBeNull();
    expect(window.location.pathname).toBe('/session/beta');
  });

  it.each(['route', 'background'])(
    'never brings back a link’s secret the tab dropped during the %s lookup',
    async (lookup) => {
      window.history.replaceState(
        {},
        '',
        '/session/alpha?joinGroup=participants-2026&worker=https%3A%2F%2Fworker.example#groupInvite=gp%3Ariver-stone',
      );
      let load: (value: Awaited<ReturnType<typeof fetchWorkerCanonicalSessionBootstrap>>) => void = () => {};
      bootstrap.mockImplementationOnce(() => new Promise((resolve) => (load = resolve)));
      const guest = { ...props, account: '', loginComplete: false };
      const { rerender } = render(<WorkerGroupAutoJoin {...guest} sessionConfig={null} />);
      if (lookup === 'background') {
        window.history.pushState({}, '', '/session/beta');
        fireEvent.popState(window);
        rerender(<WorkerGroupAutoJoin {...guest} sessionSlug="beta" sessionConfig={null} />);
        expect(bootstrap).toHaveBeenCalledTimes(1);
      }
      expect(readPendingAutoJoin()?.token).toBe('gp:river-stone');
      // A private session refused the proof this secret made, and the page forgot it.
      const { token: _refused, ...withoutToken } = readPendingAutoJoin()!;
      savePendingAutoJoin(withoutToken);
      if (lookup === 'route') {
        expect(bootstrap).not.toHaveBeenCalled();
        rerender(<WorkerGroupAutoJoin {...guest} />);
      } else {
        load({ config, sessionId, sessionSlug: 'alpha', workerOrigin: 'https://worker.example', configRevision: 'v1' });
      }
      await flush();
      expect(readPendingAutoJoin()).toMatchObject({ groupId: group.groupId, sessionId });
      expect(readPendingAutoJoin()?.token).toBeUndefined();
      credentials.mockClear();
      fetchMock.mockImplementation(async (url) =>
        String(url).includes('/groups/list')
          ? response({ groups: [{ ...group, joinMode: 'group_password' }] })
          : response({ memberships: [] }),
      );
      rerender(<WorkerGroupAutoJoin {...props} />);
      await settle();
      expect(credentials).not.toHaveBeenCalled();
      expect(screen.getByLabelText(/Invite link or password for/)).toBeVisible();
    },
  );

  it('captures a link before session config loads and preserves it across a refresh elsewhere', async () => {
    window.history.replaceState(
      {},
      '',
      '/session/alpha?joinGroup=participants-2026&worker=https%3A%2F%2Fworker.example',
    );
    bootstrap.mockImplementationOnce(() => new Promise(() => {}));
    const { unmount } = render(
      <WorkerGroupAutoJoin {...props} account="" loginComplete={false} sessionConfig={null} />,
    );
    expect(readPendingAutoJoin()?.groupId).toBe(group.groupId);
    unmount();
    window.history.replaceState({}, '', '/about');
    render(<WorkerGroupAutoJoin {...props} sessionConfig={null} sessionSlug="" />);
    await flush();
    expect(joins()).toHaveLength(1);
    expect(readPendingAutoJoin()).toBeNull();
  });

  it('rejects a changed canonical identity after restoring the pending invitation', async () => {
    const { unmount } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    unmount();
    window.history.replaceState({}, '', '/about');
    bootstrap.mockResolvedValueOnce({
      config,
      sessionId: '0x22222222222222222222222222222222',
      sessionSlug: 'alpha',
      workerOrigin: 'https://worker.example',
      configRevision: 'v2',
    });
    render(<WorkerGroupAutoJoin {...props} sessionConfig={null} sessionSlug="" />);
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('session identity has changed');
    expect(joins()).toHaveLength(0);
    expect(sessionStorage.getItem(AUTO_JOIN_STORAGE_KEY)).not.toBeNull();
  });

  it('keeps the invitation when same-session navigation removes the query', async () => {
    const { rerender } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    act(() => {
      window.history.pushState({}, '', '/session/alpha?view=questions');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    rerender(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(joins()).toHaveLength(1);
    expect(window.location.search).toBe('?view=questions');
  });

  it('posts only once under StrictMode effect replay', async () => {
    render(
      <React.StrictMode>
        <WorkerGroupAutoJoin {...props} />
      </React.StrictMode>,
    );
    await tick();
    expect(joins()).toHaveLength(1);
  });

  it('does not show a previous account’s successful join after switching accounts', async () => {
    const { rerender } = render(<WorkerGroupAutoJoin {...props} />);
    await tick();
    expect(screen.getByText('Joined Participants 2026.')).toBeInTheDocument();
    rerender(<WorkerGroupAutoJoin {...props} account="0x0000000000000000000000000000000000000002" />);
    await tick();
    expect(joins()).toHaveLength(1);
    expect(screen.queryByTestId('ce-session-worker-group-auto-join')).not.toBeInTheDocument();
  });

  it('handles the same invitation again after logout and a new sign-in', async () => {
    const { rerender } = render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(joins()).toHaveLength(1);
    rerender(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    await tick(1);
    act(() => {
      window.history.pushState({}, '', '/session/alpha?joinGroup=participants-2026');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.getByText('Will be joined upon sign-in', { exact: false })).toBeInTheDocument();
    rerender(<WorkerGroupAutoJoin {...props} account="0x0000000000000000000000000000000000000002" />);
    await flush();
    expect(joins()).toHaveLength(2);
  });

  it.each(['', '%20'])(
    'rejects an explicit blank Worker hint (%s) without joining the current session',
    async (worker) => {
      window.history.replaceState({}, '', `/session/alpha?joinGroup=participants-2026&worker=${worker}`);
      render(<WorkerGroupAutoJoin {...props} />);
      await flush();
      expect(getToken).not.toHaveBeenCalled();
      expect(joins()).toHaveLength(0);
      expect(readPendingAutoJoin()).toBeNull();
    },
  );

  it('ignores malformed or ambiguous links and ordinary session visits', async () => {
    for (const search of ['', '?joinGroup=../bad', '?joinGroup=a&joinGroup=b']) {
      window.history.replaceState({}, '', `/session/alpha${search}`);
      const { unmount } = render(<WorkerGroupAutoJoin {...props} />);
      await tick();
      expect(screen.queryByTestId('ce-session-worker-group-auto-join')).not.toBeInTheDocument();
      unmount();
    }
    expect(getToken).not.toHaveBeenCalled();
  });

  it('does nothing for registry sessions or mismatched session configurations', async () => {
    const { rerender } = render(
      <WorkerGroupAutoJoin {...props} sessionConfig={{ ...config, sessionModeProfile: undefined }} />,
    );
    rerender(<WorkerGroupAutoJoin {...props} sessionSlug="beta" />);
    await tick();
    expect(getToken).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ce-session-worker-group-auto-join')).not.toBeInTheDocument();
  });
});
