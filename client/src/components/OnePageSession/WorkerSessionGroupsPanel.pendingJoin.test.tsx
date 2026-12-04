import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import LinkedWorkerGroup from './LinkedWorkerGroup';
import WorkerSessionGroupsPanel from './WorkerSessionGroupsPanel';
import { fetchWorkerCanonicalSessionBootstrap } from '../../utilities/session/sessionWorkerDiscovery';
import { cloneSessionModePreset, SESSION_MODE_PRESET_IDS } from '../../utilities/session/sessionModeProfile';
import { WorkerSignInNeededError, getWorkerSessionToken } from '../../utilities/worker/workerAuth';
import {
  joinWorkerGroup,
  loadPublicWorkerGroups,
  loadWorkerGroupOverview,
} from '../../domains/worker/workerGroupPorts';

jest.mock('../../utilities/session/sessionWorkerDiscovery', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../utilities/session/sessionWorkerDiscovery'),
  fetchWorkerCanonicalSessionBootstrap: jest.fn(),
}));
jest.mock('../../utilities/worker/workerAuth', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../utilities/worker/workerAuth'),
  buildSignedAdminActionAuth: jest.fn(),
  getWorkerSessionToken: jest.fn(async () => 'token'),
}));
jest.mock('../../domains/worker/workerGroupPorts', () => ({
  ...jest.requireActual<Record<string, unknown>>('../../domains/worker/workerGroupPorts'),
  loadPublicWorkerGroups: jest.fn(),
  loadWorkerGroupOverview: jest.fn(),
  joinWorkerGroup: jest.fn(),
}));
jest.mock('./WorkerParticipantGroupCreatePanel', () => () => null);

const SESSION = { slug: 'linked-session', sessionId: `0x${'44'.repeat(16)}` };
const WORKER = 'https://linked-worker.example/';
const reference = { sessionSlug: SESSION.slug, sessionId: SESSION.sessionId, workerUrl: WORKER, groupId: 'community' };
const GROUP = {
  groupId: 'community',
  sessionSlug: SESSION.slug,
  label: 'Community',
  joinMode: 'open',
  memberVisibility: 'session',
};
const A = '0x00000000000000000000000000000000000000bb';
const B = '0x00000000000000000000000000000000000000cc';

const profileFor = (publicDiscovery: boolean) => {
  const p = cloneSessionModePreset(SESSION_MODE_PRESET_IDS.FAST_CHEAP_CLOUDFLARE);
  if (publicDiscovery) {
    p.preset = SESSION_MODE_PRESET_IDS.CUSTOM;
    p.storage.payloadAccessControl = { gate: 'none', encryption: 'none' };
    p.encryption = { mode: 'none' };
    p.results.visibility = 'public_full_if_storage_public';
    p.export.scope = 'all_session';
  }
  return p;
};
const configFor = (pub: boolean) => ({
  slug: SESSION.slug,
  sessionIdHex: SESSION.sessionId,
  corsWorkerUrl: WORKER,
  sessionModeProfile: profileFor(pub),
});

type Deferred = { promise: Promise<string>; resolve: (v: string) => void; reject: (e: Error) => void };
const deferred = (): Deferred => {
  let resolve!: (v: string) => void;
  let reject!: (e: Error) => void;
  const promise = new Promise<string>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
const tick = (ms = 30) => act(async () => new Promise((r) => setTimeout(r, ms)));
const joinTokens = () =>
  jest.mocked(joinWorkerGroup).mock.calls.map(([args]) => (args as { credentialToken?: string }).credentialToken);

beforeEach(() => {
  jest.clearAllMocks();
  // A join loads the person's groups, which the browser then remembers for the next page.
  localStorage.clear();
  jest.mocked(getWorkerSessionToken).mockImplementation(async () => 'token');
  jest.mocked(loadPublicWorkerGroups).mockResolvedValue([GROUP] as never);
  jest.mocked(loadWorkerGroupOverview).mockResolvedValue({ groups: [GROUP], memberships: [] } as never);
  jest.mocked(joinWorkerGroup).mockResolvedValue({ group: GROUP, memberCount: 1 } as never);
});

const panelProps = (overrides: Partial<React.ComponentProps<typeof WorkerSessionGroupsPanel>> = {}) => ({
  showCreate: false,
  provider: {},
  sessionConfig: configFor(true),
  sessionSlug: SESSION.slug,
  networkChainId: null,
  ...overrides,
});

it('says a declined sign-in in one plain sentence, never the wallet’s text', async () => {
  jest.mocked(getWorkerSessionToken).mockRejectedValueOnce(
    Object.assign(new Error(`user rejected signing (action="signMessage", from="${A}", nonce: n1681)`), {
      code: 'ACTION_REJECTED',
    }),
  );
  render(<WorkerSessionGroupsPanel {...panelProps()} account={A} />);
  expect(await screen.findByText('Sign-in was cancelled.')).toBeInTheDocument();
  expect(screen.queryByText(/user rejected|nonce/)).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
});

it('joins a password group with the code typed before signing in, once the sign-in completes', async () => {
  const secretGroup = { ...GROUP, joinMode: 'one_use' };
  jest.mocked(loadPublicWorkerGroups).mockResolvedValue([secretGroup] as never);
  jest.mocked(loadWorkerGroupOverview).mockResolvedValue({ groups: [secretGroup], memberships: [] } as never);
  jest.mocked(joinWorkerGroup).mockResolvedValue({ group: secretGroup, memberCount: 1 } as never);
  jest
    .mocked(getWorkerSessionToken)
    .mockRejectedValueOnce(Object.assign(new Error('user rejected signing'), { code: 'ACTION_REJECTED' }))
    .mockResolvedValueOnce('token-a');
  render(<WorkerSessionGroupsPanel {...panelProps()} account={A} />);
  fireEvent.change(await screen.findByLabelText('Invite link or password for Community'), {
    target: { value: 'd'.repeat(32) },
  });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Join Community' })));
  await waitFor(() => expect(joinWorkerGroup).toHaveBeenCalledTimes(1));
  expect(jest.mocked(joinWorkerGroup).mock.calls[0][0]).toMatchObject({
    credentialToken: 'token-a',
    groupId: 'community',
    secret: 'd'.repeat(32),
  });
  await tick(80);
  expect(joinWorkerGroup).toHaveBeenCalledTimes(1);
});

it('joins exactly once after a rejected sign-in and a fresh Join click', async () => {
  jest
    .mocked(getWorkerSessionToken)
    .mockRejectedValueOnce(Object.assign(new Error('user rejected signing'), { code: 'ACTION_REJECTED' }))
    .mockRejectedValueOnce(new Error('Sign-in rejected'))
    .mockResolvedValueOnce('token-a');
  render(<WorkerSessionGroupsPanel {...panelProps()} account={A} />);
  await tick(100);
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join Community' })));
  expect(await screen.findByText('Sign-in didn’t work.')).toBeInTheDocument();
  await tick(60);
  expect(joinWorkerGroup).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join Community' })));
  await waitFor(() => expect(joinWorkerGroup).toHaveBeenCalledTimes(1));
  await tick(80);
  expect(joinTokens()).toEqual(['token-a']);
});

it('allows a fresh Join after a rejected linked-group sign-in', async () => {
  jest.mocked(fetchWorkerCanonicalSessionBootstrap).mockResolvedValue({
    config: configFor(false),
    sessionId: SESSION.sessionId,
    sessionSlug: SESSION.slug,
    workerOrigin: new URL(WORKER).origin,
    configRevision: 'v1',
  } as never);
  jest
    .mocked(getWorkerSessionToken)
    .mockRejectedValueOnce(new Error('Sign-in rejected'))
    .mockResolvedValueOnce('token-a');
  render(
    <LinkedWorkerGroup
      reference={reference}
      account={A}
      provider={{}}
      networkChainId={null}
      toggleLoginModal={jest.fn()}
    />,
  );
  await waitFor(() => expect(fetchWorkerCanonicalSessionBootstrap).toHaveBeenCalled());
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Join' })));
  expect(await screen.findByText('Sign-in didn’t work.')).toBeInTheDocument();
  expect(joinWorkerGroup).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Join' })));
  await waitFor(() => expect(joinWorkerGroup).toHaveBeenCalledTimes(1));
  await tick(80);
  expect(joinTokens()).toEqual(['token-a']);
});

it('cancels the pending Join when switching accounts before a rejected sign-in', async () => {
  const joinSignIn = deferred();
  jest
    .mocked(getWorkerSessionToken)
    .mockRejectedValueOnce(Object.assign(new Error('user rejected signing'), { code: 'ACTION_REJECTED' })) // A, render
    .mockImplementationOnce(() => joinSignIn.promise) // A, Join click (wallet prompt open)
    .mockResolvedValueOnce('token-b') // B, render
    .mockResolvedValueOnce('token-a'); // A again, render
  const view = render(<WorkerSessionGroupsPanel {...panelProps()} account={A} />);
  await tick(100);
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join Community' })));
  view.rerender(<WorkerSessionGroupsPanel {...panelProps()} account={B} />);
  await tick(80);
  await act(async () => {
    joinSignIn.reject(new Error('Sign-in rejected'));
  });
  await tick(40);
  view.rerender(<WorkerSessionGroupsPanel {...panelProps()} account={A} />);
  await tick(150);
  expect(joinWorkerGroup).not.toHaveBeenCalled();
});

it('cancels the pending Join when its sign-in is rejected after a config refresh', async () => {
  const joinSignIn = deferred();
  jest
    .mocked(getWorkerSessionToken)
    .mockRejectedValueOnce(Object.assign(new Error('user rejected signing'), { code: 'ACTION_REJECTED' })) // render
    .mockImplementationOnce(() => joinSignIn.promise) // Join click
    .mockResolvedValue('token-a');
  const view = render(<WorkerSessionGroupsPanel {...panelProps()} account={A} />);
  await tick(100);
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join Community' })));
  view.rerender(<WorkerSessionGroupsPanel {...panelProps({ sessionConfig: configFor(true) })} account={A} />);
  await tick(60);
  await act(async () => {
    joinSignIn.reject(new Error('Sign-in rejected'));
  });
  await tick(150);
  expect(getWorkerSessionToken).toHaveBeenCalledTimes(2);
  expect(joinWorkerGroup).not.toHaveBeenCalled();
});

it('joins once after a same-content config refresh, without signing in again', async () => {
  const joinSignIn = deferred();
  jest
    .mocked(getWorkerSessionToken)
    .mockRejectedValueOnce(Object.assign(new Error('user rejected signing'), { code: 'ACTION_REJECTED' }))
    .mockImplementationOnce(() => joinSignIn.promise);
  const sessionConfig = configFor(true);
  const props = panelProps({ sessionConfig });
  const view = render(<WorkerSessionGroupsPanel {...props} account={A} />);
  await screen.findByText('Sign-in was cancelled.');
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join Community' }));
  await waitFor(() => expect(getWorkerSessionToken).toHaveBeenCalledTimes(2));
  view.rerender(<WorkerSessionGroupsPanel {...props} sessionConfig={{ ...sessionConfig }} account={A} />);
  await tick();
  expect(getWorkerSessionToken).toHaveBeenCalledTimes(2);
  await act(async () => joinSignIn.resolve('token-a'));
  await waitFor(() => expect(joinTokens()).toEqual(['token-a']));
  expect(await screen.findByRole('button', { name: 'Leave Community' })).toBeInTheDocument();
});

it('keeps the explicit Join when the parent rerenders with a fresh config object', async () => {
  const joinSignIn = deferred();
  jest
    .mocked(getWorkerSessionToken)
    .mockRejectedValueOnce(Object.assign(new Error('user rejected signing'), { code: 'ACTION_REJECTED' }))
    .mockImplementation(() => joinSignIn.promise);
  const sessionConfig = configFor(true);
  const props = panelProps({ sessionConfig });
  const Parent = () => <WorkerSessionGroupsPanel {...props} sessionConfig={{ ...sessionConfig }} account={A} />;
  const view = render(<Parent />);
  await screen.findByText('Sign-in was cancelled.');
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join Community' }));
  await waitFor(() => expect(getWorkerSessionToken).toHaveBeenCalledTimes(2));
  view.rerender(<Parent />);
  await tick();
  expect(getWorkerSessionToken).toHaveBeenCalledTimes(2);
  await act(async () => joinSignIn.resolve('token-a'));
  await waitFor(() => expect(joinTokens()).toEqual(['token-a']));
  expect(await screen.findByRole('button', { name: 'Leave Community' })).toBeInTheDocument();
});

it('finishes a Join clicked while signed out once that sign-in completes', async () => {
  const toggleLoginModal = jest.fn();
  const props = panelProps({ toggleLoginModal });
  const view = render(<WorkerSessionGroupsPanel {...props} account="" />);
  await tick(100);
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join Community' })));
  expect(toggleLoginModal).toHaveBeenCalledWith(true);
  expect(getWorkerSessionToken).not.toHaveBeenCalled();

  // The login modal signs the visitor in; the same panel now has an account.
  view.rerender(<WorkerSessionGroupsPanel {...props} account={A} />);
  await waitFor(() => expect(joinWorkerGroup).toHaveBeenCalledTimes(1));
  await tick(80);
  expect(joinTokens()).toEqual(['token']);
  expect(await screen.findByRole('button', { name: 'Leave Community' })).toBeInTheDocument();
});

it('drops a signed-out Join when the visitor signs in to a different session', async () => {
  const props = panelProps({ toggleLoginModal: jest.fn() });
  const view = render(<WorkerSessionGroupsPanel {...props} account="" />);
  await tick(100);
  await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Sign in to join Community' })));
  const otherSession = { ...configFor(true), sessionIdHex: `0x${'55'.repeat(16)}` };
  view.rerender(<WorkerSessionGroupsPanel {...props} sessionConfig={otherSession} account={A} />);
  await tick(150);
  expect(joinWorkerGroup).not.toHaveBeenCalled();
});

describe('asking someone signed in to sign in, never showing them the signed-out view', () => {
  // Earlier tests can leave queued sign-in replies unused.
  beforeEach(() => {
    jest
      .mocked(getWorkerSessionToken)
      .mockReset()
      .mockImplementation(async () => 'token');
  });
  const promptOf = (call: number) =>
    (jest.mocked(getWorkerSessionToken).mock.calls[call]?.[0] as { prompt?: boolean })?.prompt;

  it('asks on a private session as it opens, then shows the person’s groups', async () => {
    jest.mocked(getWorkerSessionToken).mockResolvedValueOnce('token-a');
    render(<WorkerSessionGroupsPanel {...panelProps({ sessionConfig: configFor(false) })} account={A} />);
    await waitFor(() =>
      expect(loadWorkerGroupOverview).toHaveBeenCalledWith(expect.objectContaining({ credentialToken: 'token-a' })),
    );
    expect(promptOf(0)).not.toBe(false);
    expect(screen.queryByText('Sign in to view or join this session’s groups.')).not.toBeInTheDocument();
  });

  it('offers a signed-out visitor on a private session a Sign in button, without asking', async () => {
    const toggleLoginModal = jest.fn();
    render(
      <WorkerSessionGroupsPanel {...panelProps({ sessionConfig: configFor(false), toggleLoginModal })} account="" />,
    );
    expect(await screen.findByText('Sign in to view or join this session’s groups.')).toBeInTheDocument();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Sign in' })));
    expect(toggleLoginModal).toHaveBeenCalledWith(true);
    expect(getWorkerSessionToken).not.toHaveBeenCalled();
  });

  it('shows the person’s groups once something else on the page signs in after they declined', async () => {
    jest
      .mocked(getWorkerSessionToken)
      .mockRejectedValueOnce(new Error('Sign-in declined'))
      .mockResolvedValueOnce('token-a');
    render(<WorkerSessionGroupsPanel {...panelProps({ sessionConfig: configFor(false) })} account={A} />);
    await screen.findByText('Sign-in didn’t work.');
    await act(async () => window.dispatchEvent(new Event('ce:worker-session-token')));
    await waitFor(() =>
      expect(loadWorkerGroupOverview).toHaveBeenCalledWith(expect.objectContaining({ credentialToken: 'token-a' })),
    );
    expect(promptOf(1)).toBe(false);
  });

  it('never asks again when the page passes an equal config afresh, as after a declined prompt', async () => {
    jest.mocked(getWorkerSessionToken).mockRejectedValueOnce(new Error('Sign-in declined'));
    const sessionConfig = configFor(false);
    const view = render(<WorkerSessionGroupsPanel {...panelProps({ sessionConfig })} account={A} />);
    await screen.findByText('Sign-in didn’t work.');
    view.rerender(<WorkerSessionGroupsPanel {...panelProps({ sessionConfig: { ...sessionConfig } })} account={A} />);
    view.rerender(
      <WorkerSessionGroupsPanel {...panelProps({ sessionConfig: { ...sessionConfig }, provider: {} })} account={A} />,
    );
    await tick();
    expect(getWorkerSessionToken).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Sign-in didn’t work.')).toBeInTheDocument();
  });

  it('keeps a signed-in panel as it is when the page passes an equal config afresh', async () => {
    const sessionConfig = configFor(false);
    const view = render(<WorkerSessionGroupsPanel {...panelProps({ sessionConfig })} account={A} />);
    await screen.findByRole('button', { name: 'Join Community' });
    const overviewReads = jest.mocked(loadWorkerGroupOverview).mock.calls.length;
    view.rerender(<WorkerSessionGroupsPanel {...panelProps({ sessionConfig: { ...sessionConfig } })} account={A} />);
    expect(screen.queryByText('Authenticating with the session…')).not.toBeInTheDocument();
    await tick();
    expect(getWorkerSessionToken).toHaveBeenCalledTimes(1);
    expect(loadWorkerGroupOverview).toHaveBeenCalledTimes(overviewReads);
  });

  it('keeps the public groups and the declined sign-in on screen while a quiet retry still cannot sign in', async () => {
    const quietTry = deferred();
    jest
      .mocked(getWorkerSessionToken)
      .mockRejectedValueOnce(new Error('Sign-in declined'))
      .mockImplementationOnce(() => quietTry.promise);
    render(<WorkerSessionGroupsPanel {...panelProps()} account={A} />);
    await screen.findByText('Sign-in didn’t work.');
    await screen.findByRole('button', { name: 'Sign in to join Community' });
    const listReads = jest.mocked(loadPublicWorkerGroups).mock.calls.length;
    // e.g. the person signed in to another session in this tab
    await act(async () => window.dispatchEvent(new Event('ce:worker-session-token')));
    await tick();
    expect(promptOf(1)).toBe(false);
    expect(screen.getByText('Sign-in didn’t work.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in to join Community' })).toBeInTheDocument();
    await act(async () => quietTry.reject(new WorkerSignInNeededError()));
    await tick();
    expect(screen.getByText('Sign-in didn’t work.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in to join Community' })).toBeInTheDocument();
    expect(loadPublicWorkerGroups).toHaveBeenCalledTimes(listReads);
  });
});
