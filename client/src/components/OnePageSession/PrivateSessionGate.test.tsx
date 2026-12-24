import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

import * as discovery from '../../utilities/session/sessionWorkerDiscovery';
import PrivateSessionGate from './PrivateSessionGate';
import * as privateAccess from '../../domains/worker/privateSessionAccess';
import {
  readAutoJoinLink,
  readPendingAutoJoin,
  removeGroupInviteFromAddress,
  savePendingAutoJoin,
} from '../../domains/worker/workerGroupAutoJoinIntent';
import { dispatchWorkerGroupsChanged } from '../../utilities/worker/workerGroupChangeEvents';
import {
  buildTokenCacheEnvelope,
  buildTokenCacheKey,
  clearAllTokenCaches,
  writeTokenCache,
} from '../../utilities/worker/workerAuthTokenCache';
import {
  forgetGroupReadHeader,
  readGroupReadHeader,
  saveGroupReadHeader,
} from '../../utilities/worker/workerGroupReadProof';
import { WorkerSignInNeededError } from '../../utilities/worker/workerAuth';

jest.mock('../../domains/worker/workerGroupSecrets', () => ({
  // A newer link's password makes another proof.
  buildWorkerGroupReadHeader: jest.fn(
    async ({ groupId, token }: { groupId: string; token: string }) =>
      `${groupId}:0x${(token.includes('newer') ? 'cd' : 'ab').repeat(65)}`,
  ),
}));
const mockGetWorkerSessionToken = jest.fn();
jest.mock('../../utilities/worker/workerAuth', () => {
  const { WorkerSignInNeededError, isWorkerSignInNeededError } = jest.requireActual<
    typeof import('../../utilities/worker/workerAuth')
  >('../../utilities/worker/workerAuth');
  return {
    WorkerSignInNeededError,
    isWorkerSignInNeededError,
    getWorkerSessionToken: (...args: unknown[]) => mockGetWorkerSessionToken(...args),
  };
});

const worker = 'https://salon.example.workers.dev';
const sessionId = `0x${'2a'.repeat(16)}`;
const props = {
  sessionSlug: 'salon',
  sessionId,
  workerUrl: worker,
  shell: 'invite_required' as const,
  sessionConfig: { slug: 'salon' },
  account: '',
};
const holdSignIn = (address: string) =>
  writeTokenCache(
    buildTokenCacheKey({ workerUrl: worker, slug: 'salon', sessionId, address }),
    buildTokenCacheEnvelope({
      token: 'worker-token',
      exp: Math.floor(Date.now() / 1000) + 3600,
      workerUrl: worker,
      sessionSlug: 'salon',
      sessionId,
      address,
    }),
  );
const proof = `rxc:0x${'ab'.repeat(65)}`;
const holdInvite = (token = 'gp:river-stone-lamp') =>
  savePendingAutoJoin({
    version: 1,
    sessionSlug: 'salon',
    groupId: 'rxc',
    workerOrigin: worker,
    sessionId,
    createdAt: Date.now(),
    token,
  });

beforeEach(() => {
  mockGetWorkerSessionToken.mockReset();
  clearAllTokenCaches();
  forgetGroupReadHeader(worker, 'salon');
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/session/salon');
});

it('without an invite, names nothing and asks for the invite link or a sign-in', () => {
  const login = jest.fn();
  render(<PrivateSessionGate {...props} toggleLoginModal={login} />);
  expect(screen.getByRole('heading', { name: 'Private session' })).toBeInTheDocument();
  expect(screen.getByText('Open it from your invite link.')).toBeInTheDocument();
  expect(screen.getByLabelText('Invite link')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
  expect(login).toHaveBeenCalledWith(true);
  expect(screen.queryByText(/isn’t in a group/)).toBeNull();
});

it('signed in but in no group, says so and offers the invite field without a Log in button', () => {
  // The page was read with this sign-in, so reading again would change nothing.
  holdSignIn('0x00000000000000000000000000000000000000ab');
  const reread = jest.fn();
  render(<PrivateSessionGate {...props} account="0xabc" toggleLoginModal={jest.fn()} reread={reread} />);
  expect(screen.getByText('Your account isn’t in a group that can see it yet.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Log in' })).toBeNull();
  expect(mockGetWorkerSessionToken).not.toHaveBeenCalled();
  expect(reread).not.toHaveBeenCalled();
});

it('on signing in here, signs in to the Worker and reads the session again once, as a member would be admitted', async () => {
  mockGetWorkerSessionToken.mockResolvedValue('worker-token');
  const reread = jest.fn();
  const { rerender, unmount } = render(<PrivateSessionGate {...props} reread={reread} />);
  expect(mockGetWorkerSessionToken).not.toHaveBeenCalled();
  rerender(<PrivateSessionGate {...props} account="0xabc" provider="passkey" reread={reread} />);
  expect(screen.getByText('Checking your account…')).toBeInTheDocument();
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
  expect(mockGetWorkerSessionToken).toHaveBeenCalledWith(
    expect.objectContaining({
      sessionConfig: props.sessionConfig,
      sessionSlug: 'salon',
      workerUrl: worker,
      context: { account: '0xabc', providerLike: 'passkey' },
      prompt: false,
    }),
  );
  // The same account, even with different capitalization, gets just one reread per minute.
  unmount();
  const next = render(<PrivateSessionGate {...props} account="0xABC" reread={reread} />);
  await waitFor(() =>
    expect(screen.getByText('Your account isn’t in a group that can see it yet.')).toBeInTheDocument(),
  );
  expect(reread).toHaveBeenCalledTimes(1);
  next.rerender(<PrivateSessionGate {...props} account="0xdef" reread={reread} />);
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(2));
});

it('on opening, never asks for the passkey: Sign in asks, then reads the session again', async () => {
  mockGetWorkerSessionToken.mockRejectedValueOnce(new WorkerSignInNeededError()).mockResolvedValue('worker-token');
  const reread = jest.fn();
  render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
  await waitFor(() => expect(screen.getByText('Sign in to see this.')).toBeInTheDocument());
  expect(mockGetWorkerSessionToken).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: false }));
  expect(screen.getByLabelText('Invite link')).toBeInTheDocument();
  expect(reread).not.toHaveBeenCalled();
  // A declined passkey keeps the way to sign in, rather than saying the account is in no group.
  mockGetWorkerSessionToken.mockRejectedValueOnce(new Error('The passkey prompt was dismissed.'));
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument());
  expect(screen.queryByText('Your account isn’t in a group that can see it yet.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
  expect(mockGetWorkerSessionToken).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: true }));
});

it('a declined Worker sign-in leaves the way in open', async () => {
  mockGetWorkerSessionToken.mockRejectedValue(new Error('cancelled'));
  const reread = jest.fn();
  render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
  await waitFor(() => expect(screen.getByLabelText('Invite link')).toBeInTheDocument());
  expect(reread).not.toHaveBeenCalled();
});

it('turns the invite this tab holds into a kept read proof, then reads the session again', async () => {
  holdInvite();
  const reread = jest.fn();
  render(<PrivateSessionGate {...props} reread={reread} />);
  expect(screen.getByText('Opening your invite…')).toBeInTheDocument();
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
  expect(readGroupReadHeader(worker, 'salon')).toBe(proof);
  // The invite stays for the join at sign-in.
  expect(readPendingAutoJoin()?.token).toBe('gp:river-stone-lamp');
});

const guestResult = (
  privateSession?: 'invite_required' | 'invite_invalid',
): discovery.WorkerCanonicalSessionBootstrap => ({
  sessionId,
  sessionSlug: 'salon',
  workerOrigin: worker,
  configRevision: 'one',
  config: { slug: 'salon', sessionId, corsWorkerUrl: worker, ...(privateSession ? { privateSession } : {}) },
});

describe('checking a password invite in place', () => {
  const resolved = jest.fn();
  const reread = jest.fn();
  const openGuest = (shell: 'invite_required' | 'invite_invalid' = 'invite_required') =>
    render(<PrivateSessionGate {...props} shell={shell} onInviteResolved={resolved} reread={reread} />);

  beforeEach(() => {
    resolved.mockReset();
    reread.mockReset();
    holdInvite();
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('verifies the same Worker and session, leaving the join for sign-in', async () => {
    const fetchSession = jest.spyOn(discovery, 'fetchWorkerCanonicalSessionBootstrap').mockResolvedValue(guestResult());
    openGuest();
    await waitFor(() => expect(resolved).toHaveBeenCalledWith(guestResult()));
    expect(fetchSession).toHaveBeenCalledWith(
      expect.objectContaining({ workerQueryValue: worker, expectedSessionId: sessionId, sessionSlug: 'salon' }),
    );
    expect(readGroupReadHeader(worker, 'salon')).toBe(proof);
    expect(readPendingAutoJoin()?.token).toBe('gp:river-stone-lamp');
    expect(mockGetWorkerSessionToken).not.toHaveBeenCalled();
    expect(reread).not.toHaveBeenCalled();
  });

  it.each(['', '/questions'])('opens a directory link on /session/salon%s before the banner loads', async (route) => {
    sessionStorage.clear();
    window.history.replaceState({}, '', `/session/salon${route}?joinGroup=readers#groupInvite=gp%3Anewer-river-stone`);
    removeGroupInviteFromAddress();
    expect(readPendingAutoJoin()).toBeNull();
    jest.spyOn(discovery, 'fetchWorkerCanonicalSessionBootstrap').mockResolvedValue(guestResult());
    openGuest();
    await waitFor(() => expect(resolved).toHaveBeenCalledWith(guestResult()));
    expect(window.location.pathname).toBe(`/session/salon${route}`);
    expect(window.location.hash).toBe('');
    expect(readPendingAutoJoin()).toMatchObject({
      groupId: 'readers',
      sessionId,
      workerOrigin: worker,
      token: 'gp:newer-river-stone',
    });
    expect(readGroupReadHeader(worker, 'salon')).toBe(`readers:0x${'cd'.repeat(65)}`);
    expect(reread).not.toHaveBeenCalled();
  });

  it('leaves a pending invitation bound to its original session if the same Worker now serves another', async () => {
    const pending = readPendingAutoJoin();
    const fetchSession = jest.spyOn(discovery, 'fetchWorkerCanonicalSessionBootstrap').mockResolvedValue(guestResult());
    render(<PrivateSessionGate {...props} sessionId={`0x${'5b'.repeat(16)}`} onInviteResolved={resolved} />);
    await act(async () => {});
    expect(fetchSession).not.toHaveBeenCalled();
    expect(readGroupReadHeader(worker, 'salon')).toBe('');
    expect(readPendingAutoJoin()).toEqual(pending);
  });

  it('stops after a single check if the Worker still requires an invite', async () => {
    const fetchSession = jest
      .spyOn(discovery, 'fetchWorkerCanonicalSessionBootstrap')
      .mockResolvedValue(guestResult('invite_required'));
    openGuest();
    expect(await screen.findByRole('alert')).toHaveTextContent(/invite didn’t open/);
    expect(screen.getByLabelText('Invite link')).toBeVisible();
    expect(fetchSession).toHaveBeenCalledTimes(1);
    expect(resolved).not.toHaveBeenCalled();
    expect(reread).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    'checks a replacement link in place after an older proof fails (accepted %s)',
    async (accepted) => {
      holdInvite('gp:newer-river-stone');
      const invitedGroup = readPendingAutoJoin()?.groupId;
      saveGroupReadHeader({ workerUrl: worker, sessionSlug: 'salon', sessionId, header: proof });
      const fetchSession = jest
        .spyOn(discovery, 'fetchWorkerCanonicalSessionBootstrap')
        .mockResolvedValue(guestResult(accepted ? undefined : 'invite_invalid'));
      openGuest('invite_invalid');
      await waitFor(() => expect(fetchSession).toHaveBeenCalledTimes(1));
      if (accepted) {
        await waitFor(() => expect(resolved).toHaveBeenCalledWith(guestResult()));
        expect(readGroupReadHeader(worker, 'salon')).toBe(`${invitedGroup}:0x${'cd'.repeat(65)}`);
        expect(readPendingAutoJoin()?.token).toBe('gp:newer-river-stone');
      } else {
        expect(await screen.findByRole('alert')).toHaveTextContent(/no longer works/);
        expect(readGroupReadHeader(worker, 'salon')).toBe('');
        expect(readPendingAutoJoin()?.token).toBeUndefined();
        expect(resolved).not.toHaveBeenCalled();
      }
      expect(reread).not.toHaveBeenCalled();
    },
  );

  // Only the part after "#" differs from the refused link, so the browser doesn't load the page again.
  it('opens a new link followed over the page that refused the old one', async () => {
    sessionStorage.clear();
    window.history.replaceState({}, '', `/session/salon?joinGroup=readers&worker=${encodeURIComponent(worker)}`);
    jest.spyOn(discovery, 'fetchWorkerCanonicalSessionBootstrap').mockResolvedValue(guestResult());
    openGuest('invite_invalid');
    expect(await screen.findByRole('alert')).toHaveTextContent(/no longer works/);
    act(() => {
      window.location.hash = '#groupInvite=gp%3Anewer-river-stone';
    });
    await waitFor(() => expect(resolved).toHaveBeenCalledWith(guestResult()));
    expect(readGroupReadHeader(worker, 'salon')).toBe(`readers:0x${'cd'.repeat(65)}`);
    expect(reread).not.toHaveBeenCalled();
  });

  it('checks a newer link followed while an older one is still being checked', async () => {
    window.history.replaceState({}, '', `/session/salon?joinGroup=readers&worker=${encodeURIComponent(worker)}`);
    const fetchSession = jest
      .spyOn(discovery, 'fetchWorkerCanonicalSessionBootstrap')
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce(guestResult());
    openGuest();
    await waitFor(() => expect(fetchSession).toHaveBeenCalledTimes(1));
    act(() => {
      window.location.hash = '#groupInvite=gp%3Anewer-river-stone';
    });
    await waitFor(() => expect(resolved).toHaveBeenCalledWith(guestResult()));
    expect(fetchSession).toHaveBeenCalledTimes(2);
  });

  it('lets a visitor return immediately after leaving during verification and ignores the late result', async () => {
    let finish!: (value: discovery.WorkerCanonicalSessionBootstrap) => void;
    const fetchSession = jest
      .spyOn(discovery, 'fetchWorkerCanonicalSessionBootstrap')
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(guestResult());
    const first = openGuest();
    await waitFor(() => expect(fetchSession).toHaveBeenCalledTimes(1));
    first.unmount();
    expect(fetchSession.mock.calls[0][0].signal?.aborted).toBe(true);
    openGuest();
    await waitFor(() => expect(resolved).toHaveBeenCalledWith(guestResult()));
    await act(async () => finish(guestResult('invite_invalid')));
    expect(resolved).toHaveBeenCalledTimes(1);
    expect(reread).not.toHaveBeenCalled();
  });
});

it('when the Worker refuses the proof sent, forgets the proof and the invite and says so plainly', async () => {
  holdInvite();
  saveGroupReadHeader({ workerUrl: worker, sessionSlug: 'salon', sessionId, header: proof });
  const reread = jest.fn();
  render(<PrivateSessionGate {...props} shell="invite_invalid" account="0xabc" reread={reread} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This invite no longer works. Ask the host for a new link.',
  );
  expect(readGroupReadHeader(worker, 'salon')).toBe('');
  expect(readPendingAutoJoin()?.token).toBeUndefined();
  expect(reread).not.toHaveBeenCalled();
  expect(mockGetWorkerSessionToken).not.toHaveBeenCalled();
});

it('when the Worker refuses an older proof, opens with the newer link this tab holds', async () => {
  holdInvite('gp:newer-river-stone');
  saveGroupReadHeader({ workerUrl: worker, sessionSlug: 'salon', sessionId, header: proof });
  const reread = jest.fn();
  render(<PrivateSessionGate {...props} shell="invite_invalid" reread={reread} />);
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
  expect(readGroupReadHeader(worker, 'salon')).toBe(`rxc:0x${'cd'.repeat(65)}`);
  expect(readPendingAutoJoin()?.token).toBe('gp:newer-river-stone');
});

it('reads again once for a proof, so one this browser can’t keep doesn’t reload forever', async () => {
  holdInvite();
  const reread = jest.fn();
  const first = render(<PrivateSessionGate {...props} reread={reread} />);
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
  first.unmount();
  // The reload: the proof wasn't kept, so the page is the gate again, with the same invite.
  localStorage.clear();
  render(<PrivateSessionGate {...props} reread={reread} />);
  expect(await screen.findByRole('alert')).toHaveTextContent('The invite didn’t open the session.');
  expect(reread).toHaveBeenCalledTimes(1);
});

it('opens from a pasted link, keeping its secret out of the address', async () => {
  const reread = jest.fn();
  render(<PrivateSessionGate {...props} reread={reread} />);
  const field = screen.getByLabelText('Invite link');
  fireEvent.change(field, {
    target: { value: 'https://site.example/session/other?joinGroup=rxc#groupInvite=gp%3Ariver-stone-lamp' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  expect(screen.getByRole('alert')).toHaveTextContent('That invite link is for another session.');
  fireEvent.change(field, { target: { value: 'gp:river-stone-lamp' } });
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  expect(screen.getByRole('alert')).toHaveTextContent('Paste the whole invite link, including the part after #.');
  expect(screen.getByRole('alert')).not.toHaveTextContent('river');

  fireEvent.change(field, {
    target: { value: `${window.location.origin}/session/salon?joinGroup=rxc#groupInvite=gp%3Ariver-stone-lamp` },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
  expect(`${window.location.pathname}${window.location.search}${window.location.hash}`).toBe(
    '/session/salon?joinGroup=rxc',
  );
  expect(readPendingAutoJoin()).toMatchObject({ groupId: 'rxc', token: 'gp:river-stone-lamp', sessionId });
  expect(readGroupReadHeader(worker, 'salon')).toBe(proof);
  // The group's invitation reads the new address as a link; it finds the secret, so signing in joins.
  const context = { sessionSlug: 'salon', sessionId, workerUrl: worker, chainId: 0 };
  expect(readAutoJoinLink('/session/salon?joinGroup=rxc', context)?.token).toBe('gp:river-stone-lamp');
});

it('reads again after a group join even when sign-in just reloaded the same session', async () => {
  mockGetWorkerSessionToken.mockResolvedValue('worker-token');
  const reread = jest.fn();
  const page = render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
  const join = () =>
    act(() => {
      dispatchWorkerGroupsChanged({ sessionSlug: 'salon', sessionId });
    });
  join();
  expect(reread).toHaveBeenCalledTimes(2);
  page.unmount();
  render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
  await waitFor(() => expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(2));
  expect(reread).toHaveBeenCalledTimes(2);
  join();
  expect(reread).toHaveBeenCalledTimes(2);
});

it.each(['previous session', 'expired notification'])('ignores an unrelated join (%s)', (cause) => {
  holdSignIn('0x00000000000000000000000000000000000000ab');
  const reread = jest.fn();
  const clock = cause === 'expired notification' ? jest.spyOn(Date, 'now').mockReturnValue(Date.now() - 61_000) : null;
  try {
    dispatchWorkerGroupsChanged({
      sessionSlug: 'salon',
      sessionId: cause === 'previous session' ? '0x' + 'd'.repeat(32) : sessionId,
    });
  } finally {
    clock?.mockRestore();
  }
  render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
  expect(reread).not.toHaveBeenCalled();
});

it('reads again when the join finished before the private page was drawn', () => {
  holdSignIn('0x00000000000000000000000000000000000000ab');
  const reread = jest.fn();
  dispatchWorkerGroupsChanged({ sessionSlug: 'salon', sessionId });
  render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
  expect(reread).toHaveBeenCalledTimes(1);
});

it('reads the session again when a join completes, but not in a loop', () => {
  holdSignIn('0x00000000000000000000000000000000000000ab');
  const reread = jest.fn();
  render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
  const joined = (sessionSlug: string) =>
    act(() => {
      dispatchWorkerGroupsChanged({ sessionSlug, sessionId });
    });
  joined('another');
  expect(reread).not.toHaveBeenCalled();
  joined('salon');
  expect(reread).toHaveBeenCalledTimes(1);
  joined('salon');
  expect(reread).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/You joined the group, but the session didn’t open/)).toBeInTheDocument();
});

it('still lets a member sign in after the Worker refuses an invite', async () => {
  mockGetWorkerSessionToken.mockResolvedValue('worker-token');
  const reread = jest.fn();
  render(<PrivateSessionGate {...props} shell="invite_invalid" account="0xabc" reread={reread} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
  expect(mockGetWorkerSessionToken).toHaveBeenCalledWith(expect.objectContaining({ prompt: true }));
});

it('never auto-reloads with a sign-in that cannot be kept across reloads', async () => {
  mockGetWorkerSessionToken.mockResolvedValue('worker-token');
  const reread = jest.fn();
  const write = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('storage unavailable', 'QuotaExceededError');
  });
  try {
    render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
    await waitFor(() => expect(mockGetWorkerSessionToken).toHaveBeenCalled());
    await act(async () => {});
    expect(reread).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('blocks site data');
  } finally {
    write.mockRestore();
  }
});

it('checks the new Worker even when a previous session had a held sign-in', async () => {
  holdSignIn('0x00000000000000000000000000000000000000ab');
  const reread = jest.fn();
  const { rerender } = render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
  mockGetWorkerSessionToken.mockResolvedValue('worker-token');
  rerender(<PrivateSessionGate {...props} account="0xabc" workerUrl="https://other.example.test" reread={reread} />);
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
});

it('offers another way in when replacing an old proof fails', async () => {
  const replace = jest
    .spyOn(privateAccess, 'replaceRefusedPrivateProof')
    .mockRejectedValueOnce(new Error('unavailable'));
  try {
    render(<PrivateSessionGate {...props} shell="invite_invalid" account="0xabc" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('This invite no longer works.');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  } finally {
    replace.mockRestore();
  }
});

it('does not reload when the app is using its in-memory session storage stand-in', async () => {
  const browser = window as Window & { ceStorageBlocked?: string[] };
  browser.ceStorageBlocked = ['sessionStorage'];
  try {
    mockGetWorkerSessionToken.mockResolvedValue('worker-token');
    const reread = jest.fn();
    render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
    await waitFor(() => expect(mockGetWorkerSessionToken).toHaveBeenCalled());
    expect(reread).not.toHaveBeenCalled();
  } finally {
    delete browser.ceStorageBlocked;
  }
});

const draftLink = () => window.location.origin + '/session/salon?joinGroup=rxc#groupInvite=gp%3Ariver-stone-lamp';

it('keeps a pasted link through login here, but waits for Open before using it', async () => {
  const reread = jest.fn();
  const login = jest.fn();
  const params = { ...props, toggleLoginModal: login, reread };
  const { rerender } = render(<PrivateSessionGate {...params} />);
  fireEvent.change(screen.getByLabelText('Invite link'), { target: { value: draftLink() } });
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
  expect(login).toHaveBeenCalledWith(true);
  rerender(<PrivateSessionGate {...params} account="0xabc" />);
  expect(await screen.findByLabelText('Invite link')).toHaveValue(draftLink());
  expect(screen.queryByText(/isn’t in a group/)).toBeNull();
  expect(reread).not.toHaveBeenCalled();
  expect(mockGetWorkerSessionToken).not.toHaveBeenCalled();
  expect(readPendingAutoJoin()).toBeNull();
  expect([location.href, JSON.stringify(sessionStorage), JSON.stringify(localStorage)].join('')).not.toContain(
    'river-stone-lamp',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Open' }));
  await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));
  expect(readGroupReadHeader(worker, 'salon')).toBe(proof);
  expect(location.href).not.toContain('river-stone-lamp');
});

it.each([
  ['account change', { account: '0xdef' }],
  ['sign-out', { account: '' }],
  ['different session', { sessionId: 'other' }],
  ['different Worker', { workerUrl: 'https://other.example.test' }],
  ['different slug', { sessionSlug: 'other' }],
] as const)('discards an unsubmitted invite on %s, even when returning', async (_, change) => {
  mockGetWorkerSessionToken.mockRejectedValue(new WorkerSignInNeededError());
  const params = { ...props, reread: jest.fn() };
  const signed = { ...params, account: '0xabc' };
  const { rerender } = render(<PrivateSessionGate {...params} />);
  fireEvent.change(screen.getByLabelText('Invite link'), { target: { value: draftLink() } });
  rerender(<PrivateSessionGate {...signed} />);
  expect(await screen.findByLabelText('Invite link')).toHaveValue(draftLink());
  rerender(<PrivateSessionGate {...signed} {...change} />);
  expect(await screen.findByLabelText('Invite link')).toHaveValue('');
  rerender(<PrivateSessionGate {...signed} />);
  expect(await screen.findByLabelText('Invite link')).toHaveValue('');
  expect(params.reread).not.toHaveBeenCalled();
});

it('tries the new sign-in once after refusing an invite, without a second press or another prompt', async () => {
  holdInvite();
  saveGroupReadHeader({ workerUrl: worker, sessionSlug: 'salon', sessionId, header: proof });
  const params = { ...props, shell: 'invite_invalid' as const, toggleLoginModal: jest.fn(), reread: jest.fn() };
  mockGetWorkerSessionToken.mockResolvedValue('worker-token');
  const { rerender } = render(<PrivateSessionGate {...params} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Log in' }));
  expect(params.toggleLoginModal).toHaveBeenCalledWith(true);
  expect(readGroupReadHeader(worker, 'salon')).toBe('');
  expect(readPendingAutoJoin()?.token).toBeUndefined();
  holdSignIn('0x00000000000000000000000000000000000000ab');
  rerender(<PrivateSessionGate {...params} account="0xabc" />);
  await waitFor(() => expect(params.reread).toHaveBeenCalledTimes(1));
  expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(1);
  expect(mockGetWorkerSessionToken).toHaveBeenCalledWith(expect.objectContaining({ prompt: false }));
});

it('keeps the refusal and manual Sign in when the new account requires a prompt', async () => {
  const params = { ...props, shell: 'invite_invalid' as const, reread: jest.fn() };
  mockGetWorkerSessionToken.mockRejectedValueOnce(new WorkerSignInNeededError()).mockResolvedValue('worker-token');
  const { rerender } = render(<PrivateSessionGate {...params} />);
  await screen.findByRole('alert');
  rerender(<PrivateSessionGate {...params} account="0xabc" />);
  expect(await screen.findByRole('alert')).toHaveTextContent('This invite no longer works.');
  expect(mockGetWorkerSessionToken).toHaveBeenCalledTimes(1);
  expect(mockGetWorkerSessionToken).toHaveBeenCalledWith(expect.objectContaining({ prompt: false }));
  expect(params.reread).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
  await waitFor(() => expect(params.reread).toHaveBeenCalledTimes(1));
  expect(mockGetWorkerSessionToken).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: true }));
});

it('allows a different account in the same tab to reread after joining', () => {
  holdSignIn('0x00000000000000000000000000000000000000ab');
  const reread = jest.fn();
  const view = render(<PrivateSessionGate {...props} account="0xabc" reread={reread} />);
  const joined = () =>
    act(() => {
      dispatchWorkerGroupsChanged({ sessionSlug: 'salon', sessionId });
    });
  joined();
  expect(reread).toHaveBeenCalledTimes(1);
  view.rerender(<PrivateSessionGate {...props} account="0xdef" reread={reread} />);
  joined();
  expect(reread).toHaveBeenCalledTimes(2);
});

it('preserves a pasted link when a join finishes just before sign-in', () => {
  const reread = jest.fn();
  const params = { ...props, reread };
  const view = render(<PrivateSessionGate {...params} />);
  fireEvent.change(screen.getByLabelText('Invite link'), { target: { value: draftLink() } });
  act(() => {
    dispatchWorkerGroupsChanged({ sessionSlug: 'salon', sessionId });
  });
  view.rerender(<PrivateSessionGate {...params} account="0xabc" />);
  expect(screen.getByLabelText('Invite link')).toHaveValue(draftLink());
  expect(reread).not.toHaveBeenCalled();
});
