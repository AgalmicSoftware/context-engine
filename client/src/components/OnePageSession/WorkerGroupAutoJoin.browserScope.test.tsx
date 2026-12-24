import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import { getWorkerSessionToken } from '../../utilities/worker/workerAuth';
import WorkerGroupAutoJoin from './WorkerGroupAutoJoin';
import { readPendingAutoJoin, savePendingAutoJoin } from '../../domains/worker/workerGroupAutoJoinIntent';
import { fetchWorkerCanonicalSessionBootstrap } from '../../utilities/session/sessionWorkerDiscovery';
jest.mock('../../utilities/session/sessionWorkerDiscovery', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../utilities/session/sessionWorkerDiscovery'),
  fetchWorkerCanonicalSessionBootstrap: jest.fn(),
}));
const bootstrap = jest.mocked(fetchWorkerCanonicalSessionBootstrap);

jest.mock('../../utilities/worker/workerAuth', () => ({ getWorkerSessionToken: jest.fn() }));
const getToken = jest.mocked(getWorkerSessionToken);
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
let fetchMock: jest.MockedFunction<typeof fetch>;
const originalFetch = global.fetch;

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

  it('shares the current route lookup while a signed-out visitor opens a password invite', async () => {
    window.history.replaceState(
      {},
      '',
      '/session/alpha?joinGroup=participants-2026&worker=https%3A%2F%2Fworker.example#groupInvite=gp%3Ariver-stone-lamp',
    );
    const visitor = { ...props, account: '', loginComplete: false };
    const { rerender } = render(<WorkerGroupAutoJoin {...visitor} sessionConfig={null} />);
    await flush();
    expect(screen.getByRole('button', { name: 'Cancel auto-join' })).toBeVisible();
    expect(bootstrap).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    rerender(<WorkerGroupAutoJoin {...visitor} sessionConfig={{ ...config, privateSession: 'invite_required' }} />);
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();
    rerender(<WorkerGroupAutoJoin {...visitor} />);
    await flush();
    expect(bootstrap).not.toHaveBeenCalled();
    expect(screen.getByText(/Participants 2026/)).toBeVisible();
    expect(joins()).toHaveLength(0);
  });

  it('waits for the directory on a return to the same short link, even with a saved password', async () => {
    savePendingAutoJoin({
      version: 1,
      sessionSlug: 'alpha',
      groupId: group.groupId,
      workerOrigin: config.corsWorkerUrl,
      sessionId,
      token: 'gp:previous-password',
      createdAt: Date.now(),
    });
    const guest = { ...props, account: '', loginComplete: false };
    const { rerender } = render(<WorkerGroupAutoJoin {...guest} sessionConfig={null} />);
    await flush();
    expect(bootstrap).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    rerender(<WorkerGroupAutoJoin {...guest} />);
    await flush();
    expect(screen.getByText(/Participants 2026/)).toBeVisible();
    expect(bootstrap).not.toHaveBeenCalled();
    expect(joins()).toHaveLength(0);
  });

  it('does not promise a group join or request its list after the Worker rejects the guest invite', async () => {
    window.history.replaceState(
      {},
      '',
      '/session/alpha?joinGroup=participants-2026&worker=https%3A%2F%2Fworker.example#groupInvite=gp%3Aexpired-invite',
    );
    render(
      <WorkerGroupAutoJoin
        {...props}
        account=""
        loginComplete={false}
        sessionConfig={{ ...config, privateSession: 'invite_invalid' }}
      />,
    );
    await flush();
    expect(screen.queryByText(/Will be joined/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Cancel auto-join' })).toBeVisible();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the first session ID if the visitor leaves while its Worker is checking the password', async () => {
    window.history.replaceState(
      {},
      '',
      '/session/alpha?joinGroup=participants-2026&worker=https%3A%2F%2Fworker.example#groupInvite=gp%3Ariver-stone-lamp',
    );
    const guest = { ...props, account: '', loginComplete: false };
    const { rerender } = render(<WorkerGroupAutoJoin {...guest} sessionConfig={null} />);
    await flush();
    rerender(<WorkerGroupAutoJoin {...guest} sessionConfig={{ ...config, privateSession: 'invite_required' }} />);
    await flush();
    expect(bootstrap).not.toHaveBeenCalled();
    expect(readPendingAutoJoin()?.sessionId).toBe(sessionId);
    const changed = '0x22222222222222222222222222222222';
    bootstrap.mockResolvedValue({
      config: { ...config, sessionIdHex: changed },
      sessionId: changed,
      sessionSlug: 'alpha',
      workerOrigin: 'https://worker.example',
      configRevision: 'v2',
    });
    window.history.replaceState({}, '', '/session/another');
    fireEvent.popState(window);
    rerender(<WorkerGroupAutoJoin {...guest} sessionSlug="another" sessionConfig={null} />);
    await flush();
    rerender(<WorkerGroupAutoJoin {...props} sessionSlug="another" sessionConfig={null} />);
    await flush();
    expect(screen.getByRole('alert')).toHaveTextContent('session identity has changed');
    expect(readPendingAutoJoin()?.sessionId).toBe(sessionId);
    expect(joins()).toHaveLength(0);
  });

  it.each(['gp:old-password', undefined])(
    'uses the link captured before paint over a previous invitation (%s)',
    async (oldToken) => {
      window.history.replaceState(
        {},
        '',
        '/session/alpha?joinGroup=participants-2026&worker=https%3A%2F%2Fworker.example',
      );
      const destination = {
        version: 1 as const,
        sessionSlug: 'alpha',
        groupId: group.groupId,
        workerOrigin: 'https://worker.example',
      };
      savePendingAutoJoin({ ...destination, sessionId, token: oldToken, createdAt: Date.now() - 1000 });
      const guest = { ...props, account: '', loginComplete: false };
      function Host({ ready }: { ready: boolean }) {
        // The real host captures a newly opened link in a layout effect. A cached
        // child can render before this, while the old invitation is still held.
        React.useLayoutEffect(() => {
          savePendingAutoJoin({ ...destination, token: 'gp:replacement-password', createdAt: Date.now() });
        }, []);
        return (
          <WorkerGroupAutoJoin
            {...guest}
            sessionConfig={ready ? { ...config, privateSession: 'invite_invalid' } : null}
          />
        );
      }
      const { rerender } = render(<Host ready={false} />);
      await flush();
      rerender(<Host ready />);
      await flush();
      expect(readPendingAutoJoin()).toMatchObject({ sessionId, token: 'gp:replacement-password' });
      expect(bootstrap).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('still resolves the invitation independently after leaving its session', async () => {
    window.history.replaceState(
      {},
      '',
      '/session/alpha?joinGroup=participants-2026&worker=https%3A%2F%2Fworker.example#groupInvite=gp%3Ariver-stone-lamp',
    );
    const visitor = { ...props, account: '', loginComplete: false, sessionConfig: null };
    const { rerender } = render(<WorkerGroupAutoJoin {...visitor} />);
    await flush();
    expect(bootstrap).not.toHaveBeenCalled();
    window.history.replaceState({}, '', '/session/another');
    fireEvent.popState(window);
    rerender(<WorkerGroupAutoJoin {...visitor} sessionSlug="another" />);
    await flush();
    expect(bootstrap).toHaveBeenCalledTimes(1);
    expect(bootstrap).toHaveBeenCalledWith(
      expect.objectContaining({ sessionSlug: 'alpha', workerQueryValue: 'https://worker.example' }),
    );
  });

  it('a signed-out cancellation still applies when the visitor is already signed in on the next visit', async () => {
    const { unmount } = render(<WorkerGroupAutoJoin {...props} account="" loginComplete={false} />);
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    unmount();
    // The visitor signs in elsewhere, then follows the same invitation again.
    window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026');
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(joins()).toHaveLength(0);
  });

  it('cancelling from the pre-resolution notice while signed out is honoured after sign-in', async () => {
    bootstrap.mockImplementationOnce(() => new Promise(() => {}));
    window.history.replaceState(
      {},
      '',
      '/session/alpha?joinGroup=participants-2026&worker=https%3A%2F%2Fworker.example',
    );
    const { unmount } = render(
      <WorkerGroupAutoJoin {...props} account="" loginComplete={false} sessionConfig={null} sessionSlug="" />,
    );
    expect(screen.getByRole('button', { name: 'Cancel auto-join' })).toHaveTextContent(/^Cancel$/);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel auto-join' }));
    unmount();
    window.history.replaceState({}, '', '/session/alpha?joinGroup=participants-2026');
    render(<WorkerGroupAutoJoin {...props} />);
    await flush();
    expect(joins()).toHaveLength(0);
  });
});
