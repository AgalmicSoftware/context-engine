import { useCallback, useEffect, useRef, useState } from 'react';
import { Input } from 'reactstrap';
import { readBlockedStorage } from '../../storageFallback';

import {
  followPastedPrivateInvite,
  forgetRefusedPrivateInvite,
  keepPrivateSessionProof,
  readHeldPrivateInvite,
  readPastedPrivateInvite,
  replaceRefusedPrivateProof,
  type PrivateInvite,
} from '../../domains/worker/privateSessionAccess';
import {
  readAutoJoinLink,
  readGroupInviteFragment,
  removeGroupInviteFromAddress,
  savePendingAutoJoin,
} from '../../domains/worker/workerGroupAutoJoinIntent';
import WorkerCanonicalSessionBootstrapBoundary from '../Sessions/WorkerCanonicalSessionBootstrapBoundary';
import type {
  PrivateSessionShell,
  WorkerCanonicalSessionBootstrap,
} from '../../utilities/session/sessionWorkerDiscovery';
import { heldSessionToken } from '../../utilities/worker/workerAuthTokenCache';
import { subscribeWorkerGroupsChanged, takeWorkerGroupsChange } from '../../utilities/worker/workerGroupChangeEvents';
import { SetupField } from '../Sessions/setup/SetupPrimitives';
import setupStyles from '../Sessions/setup/SessionSetup.module.scss';
import { tr } from '../../utilities/i18n/translate';

export type PrivateSessionGateProps = {
  sessionSlug: string;
  sessionId: string;
  workerUrl: string;
  /** Why the Worker sent only the shell: no proof came, or the one this browser sent doesn't admit. */
  shell: PrivateSessionShell;
  /** The shell config, enough to sign in to the Worker. */
  sessionConfig: object;
  account: unknown;
  provider?: unknown;
  toggleLoginModal?: unknown;
  /** A guest can reopen the session with its read proof without restarting the whole page. */
  onInviteResolved?: (bootstrap: WorkerCanonicalSessionBootstrap) => void;
  /** Reads the session again; the page reloads by default. */
  reread?: () => void;
};

type Phase = 'opening' | 'checking' | 'signIn' | 'locked' | 'invalid' | 'joinedLocked' | 'unsupported' | 'unkept';

const ABOUT_LINK = tr(
  'The link from your host or its QR code. It stays in this browser and is never sent in an address.',
);
// A sign-in, a join or a proof that comes back to the private page twice in a minute isn't going to open it by
// reloading again: a proof this browser couldn't keep would otherwise reload forever.
const REREAD_KEY = 'ce:private-session-reread:v2';
const REREAD_WINDOW_MS = 60_000;
const SIGN_IN = 'sign-in';
const GROUP_JOIN = 'group-join';
type Reread = { target: string; reason: string; at: number };

const recordReread = (target: string, reason: string): 'reload' | 'repeated' | 'unkept' => {
  if (readBlockedStorage().includes('sessionStorage')) return 'unkept';
  try {
    const stored = JSON.parse(sessionStorage.getItem(REREAD_KEY) || '[]');
    const now = Date.now();
    // A join may admit somebody just after sign-in. Keep both guards across the next reload.
    const recent: Reread[] = Array.isArray(stored)
      ? stored.filter((row) => Number.isFinite(row?.at) && row.at <= now && now - row.at < REREAD_WINDOW_MS)
      : [];
    if (recent.some((row) => row.target === target && row.reason === reason)) return 'repeated';
    const next = JSON.stringify([...recent, { target, reason, at: now }]);
    sessionStorage.setItem(REREAD_KEY, next);
    if (sessionStorage.getItem(REREAD_KEY) === next) return 'reload';
  } catch {
    // A guard held only in memory would disappear on the very reload it needs to prevent.
  }
  return 'unkept';
};

// A proof's tail names it in the guard; the proof itself stays where it is kept.
const proofReason = (header: string) => `proof:${header.slice(-16)}`;

const MESSAGES: Record<Phase, string> = {
  opening: tr('Opening your invite…'),
  checking: tr('Checking your account…'),
  signIn: tr('Sign in to see this.'),
  locked: tr('Open it from your invite link.'),
  invalid: tr('This invite no longer works. Ask the host for a new link.'),
  joinedLocked: tr('You joined the group, but the session didn’t open. Reload in a moment, or ask the host.'),
  unsupported: tr('This browser can’t open the invite. Try another browser.'),
  // The same proof came back within a minute: a browser that won't keep site data, or a link that just stopped working.
  unkept: tr('The invite didn’t open the session. If this browser blocks site data, allow it; otherwise ask the host.'),
};

/**
 * What a private session shows a visitor it can't admit: never its name or contents, only a way in. An invite this
 * tab holds becomes a read proof; one the Worker has stopped accepting is forgotten and said so plainly.
 */
export default function PrivateSessionGate(props: PrivateSessionGateProps) {
  const target = JSON.stringify([props.workerUrl, props.sessionSlug, props.sessionId]);
  const account = String(props.account || '')
    .trim()
    .toLowerCase();
  const readToken = () => heldSessionToken(props.workerUrl, props.sessionSlug);
  const [entry, setEntry] = useState(() => ({
    target,
    account,
    readToken: readToken(),
    signedInHere: false,
    pasted: '',
  }));
  if (target !== entry.target || account !== entry.account) {
    // Preserve an unsent link only across the first sign-in on this page. Never carry it to a different account or session.
    const sameSession = target === entry.target;
    const signedInHere = sameSession && !entry.account && !!account;
    setEntry({
      target,
      account,
      readToken: sameSession ? entry.readToken : readToken(),
      signedInHere,
      pasted: signedInHere ? entry.pasted : '',
    });
  }
  return (
    <PrivateSessionGateRuntime
      key={JSON.stringify([target, props.shell, account])}
      {...props}
      target={JSON.stringify([target, account])}
      readToken={entry.readToken}
      signedInHere={entry.signedInHere}
      pasted={entry.pasted}
      setPasted={(pasted) => setEntry({ ...entry, pasted })}
    />
  );
}

function PrivateSessionGateRuntime({
  target,
  readToken,
  signedInHere,
  pasted,
  setPasted,
  sessionSlug,
  sessionId,
  workerUrl,
  shell,
  sessionConfig,
  account,
  provider,
  toggleLoginModal,
  onInviteResolved,
  reread = () => window.location.reload(),
}: PrivateSessionGateProps & {
  target: string;
  readToken: string;
  signedInHere: boolean;
  pasted: string;
  setPasted: (value: string) => void;
}) {
  const session = { sessionSlug, sessionId, workerUrl };
  const [phase, setPhase] = useState<Phase>('locked');
  // An automatic reload would discard what the visitor has yet to open.
  const [arrivedWithDraft] = useState(() => !!pasted.trim());
  const [pasteError, setPasteError] = useState('');
  const [checkingInvite, setCheckingInvite] = useState(false);
  const rereadRef = useRef(reread);
  rereadRef.current = reread;
  const signedIn = !!String(account || '').trim();
  // The page was read with this tab's sign-in, if it held one: reading again with the same one changes nothing.
  const [readSignedIn] = useState(() => !!readToken && readToken === heldSessionToken(workerUrl, sessionSlug));

  const checkedFor = useRef(0);
  const readAgain = useCallback(
    (reason: string, repeated: Phase) => {
      const action = recordReread(target, reason);
      if (action === 'reload') rereadRef.current();
      else setPhase(action === 'unkept' ? 'unkept' : repeated);
    },
    [target],
  );

  // Only a page reload needs the cross-navigation guard. A visitor may leave and
  // return during an in-place check, which is cancelled when the gate unmounts.
  const checkProof = (header: string) => {
    if (!signedIn && onInviteResolved) setCheckingInvite(true);
    else readAgain(proofReason(header), 'unkept');
  };

  const open = async (invite: PrivateInvite) => {
    const check = ++checkedFor.current;
    // Ends the check of an older link, whose answer would otherwise stand for this one.
    setCheckingInvite(false);
    setPhase('opening');
    try {
      const header = await keepPrivateSessionProof({ ...session, ...invite }, () => check === checkedFor.current);
      if (check === checkedFor.current) checkProof(header);
    } catch (failure) {
      if (check !== checkedFor.current) return;
      const message = failure instanceof Error ? failure.message : '';
      setPhase(/WebCrypto|crypto\.subtle/i.test(message) ? 'unsupported' : 'invalid');
    }
  };

  // Members and admins read by their sign-in: sign in to the Worker and read the session again. On opening, only a
  // sign-in that asks nothing (one this tab holds, an unlocked passkey); otherwise Sign in asks.
  const signInAndRead = async (prompt: boolean) => {
    const check = ++checkedFor.current;
    setPhase('checking');
    const auth = import('../../utilities/worker/workerAuth');
    try {
      const { getWorkerSessionToken } = await auth;
      await getWorkerSessionToken({
        sessionConfig,
        sessionSlug,
        workerUrl,
        context: { account, providerLike: provider },
        prompt,
      });
      if (check !== checkedFor.current) return;
      readAgain(SIGN_IN, 'locked');
    } catch (failure) {
      if (check !== checkedFor.current) return;
      // A sign-in that failed after a press, as when the passkey is declined, offers Sign in again.
      const offer =
        prompt ||
        (await auth.then(
          (loaded) => loaded.isWorkerSignInNeededError(failure),
          () => false,
        ));
      if (check === checkedFor.current) setPhase(shell === 'invite_invalid' ? 'invalid' : offer ? 'signIn' : 'locked');
    }
  };

  useEffect(() => {
    const check = checkedFor.current;
    if (!arrivedWithDraft) {
      // A short link's Worker is known only now. Bind its password to the
      // verified session even if the optional group banner is still loading.
      if (onInviteResolved) {
        const incoming = readAutoJoinLink(window.location.href, session);
        if (incoming?.sessionId && incoming.token) savePendingAutoJoin(incoming);
      }
      if (shell === 'invite_invalid') {
        // Clear the refused proof first. A newer link takes precedence over retrying a fresh sign-in.
        setPhase('opening');
        void replaceRefusedPrivateProof(session, () => check === checkedFor.current)
          .then((header) => {
            if (check !== checkedFor.current) return;
            if (header) checkProof(header);
            else if (signedInHere && !readSignedIn) void signInAndRead(false);
            else setPhase('invalid');
          })
          .catch(() => {
            if (check === checkedFor.current) setPhase('invalid');
          });
      } else {
        const held = readHeldPrivateInvite(session);
        if (held) void open(held);
        else if (signedIn && !readSignedIn) void signInAndRead(false);
      }
    }
    return () => {
      checkedFor.current += 1;
    };
    // The runtime is keyed by session, shell and account. Typing in the field must not repeat the check.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A new link followed over this page changes only the part after "#", so the browser doesn't load it again.
  useEffect(() => {
    const followed = (event: HashChangeEvent) => {
      // Use the event URL even if the router already removed the fragment from the address.
      const url = new URL(event.newURL || window.location.href);
      if (!readGroupInviteFragment(url.hash)) return;
      const incoming = readAutoJoinLink(url.href, session);
      if (url.href === window.location.href) removeGroupInviteFromAddress();
      if (!incoming?.sessionId || !incoming.token) return;
      savePendingAutoJoin(incoming);
      const held = readHeldPrivateInvite(session);
      if (held) void open(held);
    };
    window.addEventListener('hashchange', followed);
    return () => window.removeEventListener('hashchange', followed);
  });

  // A join (from the link's invitation at sign-in) may admit the visitor: read the session again, once.
  useEffect(() => {
    if (!signedIn || pasted.trim()) return;
    const joined = () => {
      if (takeWorkerGroupsChange(sessionSlug, sessionId, REREAD_WINDOW_MS)) readAgain(GROUP_JOIN, 'joinedLocked');
    };
    joined();
    return subscribeWorkerGroupsChanged(joined);
  }, [sessionSlug, sessionId, signedIn, pasted, readAgain]);

  const finishInviteCheck = useCallback(
    (result: WorkerCanonicalSessionBootstrap) => {
      if (result.config.privateSession === shell) {
        // Reopening to the same locked state must not retry forever.
        setCheckingInvite(false);
        if (shell === 'invite_invalid') forgetRefusedPrivateInvite({ sessionSlug, workerUrl });
        setPhase(shell === 'invite_invalid' ? 'invalid' : 'unkept');
        return;
      }
      onInviteResolved?.(result);
    },
    [onInviteResolved, sessionSlug, shell, workerUrl],
  );

  if (checkingInvite) {
    return (
      <WorkerCanonicalSessionBootstrapBoundary
        sessionSlug={sessionSlug}
        workerQueryValue={workerUrl}
        expectedSessionId={sessionId}
        onResolved={finishInviteCheck}
      />
    );
  }

  const submit = () => {
    setPasteError('');
    try {
      const invite = readPastedPrivateInvite(pasted, session);
      followPastedPrivateInvite(invite, session);
      setPasted('');
      void open(invite);
    } catch (failure) {
      setPasteError(failure instanceof Error ? failure.message : tr('That link didn’t work.'));
    }
  };

  const showSignIn =
    signedIn && (phase === 'signIn' || phase === 'invalid' || (arrivedWithDraft && !pasted.trim() && !readSignedIn));
  const showLogin = !signedIn && typeof toggleLoginModal === 'function';
  return (
    <section
      className={`${setupStyles.banner} ${setupStyles.pageBanner}`}
      data-testid="ce-private-session-gate"
      data-phase={phase}
      aria-labelledby="ce-private-session-title"
    >
      <h2 id="ce-private-session-title" className={setupStyles.bannerTitle}>
        {tr('Private session')}
      </h2>
      <p role={phase === 'invalid' || phase === 'unsupported' || phase === 'unkept' ? 'alert' : 'status'}>
        {MESSAGES[phase]}
      </p>
      {signedIn && phase === 'locked' && !arrivedWithDraft ? (
        <p>{tr('Your account isn’t in a group that can see it yet.')}</p>
      ) : null}
      {phase !== 'opening' && phase !== 'checking' ? (
        <form
          className={setupStyles.listRowBody}
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <SetupField id="ce-private-session-invite" label={tr('Invite link')} help={ABOUT_LINK}>
            <Input
              id="ce-private-session-invite"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={pasted}
              invalid={!!pasteError}
              aria-describedby={pasteError ? 'ce-private-session-invite-error' : undefined}
              onChange={(event) => setPasted(event.target.value)}
            />
          </SetupField>
          {pasteError ? (
            <p id="ce-private-session-invite-error" className={setupStyles.statusText} role="alert">
              {pasteError}
            </p>
          ) : null}
          <div className={setupStyles.buttonRow}>
            <button type="submit" className={setupStyles.button} disabled={!pasted.trim()}>
              {tr('Open')}
            </button>
            {showSignIn ? (
              <button type="button" className={setupStyles.button} onClick={() => void signInAndRead(true)}>
                {tr('Sign in')}
              </button>
            ) : null}
            {showLogin ? (
              <button
                type="button"
                className={setupStyles.button}
                onClick={() => (toggleLoginModal as (open: boolean) => void)(true)}
              >
                {tr('Log in')}
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
    </section>
  );
}
