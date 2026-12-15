import { useCallback, useEffect, useRef, useState } from 'react';

import { SESSION_TEMPLATE_FORMAT, validateSessionTemplate } from '@ce-shared/sessionTemplate.mjs';
import { fetchWorkerCanonicalSessionBootstrap } from '../../../utilities/session/sessionWorkerDiscovery';
import { isWorkerAuthRateLimited } from '../../../utilities/worker/workerAuthRemoteError';
import { getWorkerSessionToken } from '../../../utilities/worker/workerAuth';
import { heldSessionToken } from '../../../utilities/worker/workerAuthTokenCache';
import { tr } from '../../../utilities/i18n/translate';
import { readSetupQuestions, withoutPublishedQuestions } from '../setup/SetupContentSections';
import { keepPendingSetupQuestions, readPendingSetupQuestions } from '../setup/setupPendingQuestions';
import { publishSetupQuestions } from '../setup/setupQuestionsPublish';

/** The session Create made, as its settlement names it. */
type CreatedSession = { workerUrl: string; slug: string; sessionId: string };

export type SetupQuestionsAtCreate = {
  phase: 'idle' | 'adding' | 'waiting' | 'added' | 'failed';
  /** How many questions the last publication added. */
  added: number;
  /** Why the last publication failed, in words for the page. */
  error: string;
  /** Publishes the drafted questions; never throws. Create passes the session it has just made. */
  publish: (session?: { sessionConfig: Record<string, unknown>; sessionSlug: string }) => Promise<void>;
};

type Options = {
  /** The session Create made, or null before Create. */
  created: CreatedSession | null;
  /** The created session's public config when this page still holds it. */
  sessionConfig: Record<string, unknown> | null;
  /** The draft's questions as they stand now. */
  readQuestions: () => unknown[];
  questions: unknown;
  setQuestions: (update: (current: unknown) => unknown[]) => void;
  account: string;
  provider?: unknown;
  publishQuestions?: typeof publishSetupQuestions;
  loadSessionConfig?: (created: CreatedSession, signer: Signer) => Promise<Record<string, unknown>>;
  wait?: (ms: number) => Promise<void>;
};

// The Worker counts sign-in requests over a minute.
const SIGN_IN_LIMIT_WINDOW_MS = 61_000;
const waitFor = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

type Signer = { account: string; providerLike?: unknown };

// The created session's config, for a page that came back without it.
const loadPublicConfig = async (
  { workerUrl, slug, sessionId }: CreatedSession,
  signer: Signer,
): Promise<Record<string, unknown>> => {
  const read = async () =>
    (
      await fetchWorkerCanonicalSessionBootstrap({
        sessionSlug: slug,
        expectedSessionId: sessionId,
        workerQueryValue: workerUrl,
        memberToken: heldSessionToken,
      })
    ).config as Record<string, unknown>;
  const config = await read();
  if (!config.privateSession) return config;
  // A private session shows its whole config, the question ID setting included, only to a sign-in: the one
  // publishing needs anyway, and then reuses.
  await getWorkerSessionToken({ sessionSlug: slug, sessionConfig: config, context: signer, workerUrl });
  const whole = await read();
  if (whole.privateSession) throw new Error(tr('Adding the questions failed. Try again.'));
  return whole;
};

// Create's last step: the questions drafted on the set-up page go into the
// session it made. Until they are in, this tab keeps them, so a failed upload
// or a reload leaves them to try again, not lost with the cleared draft.
const useSetupQuestionsAtCreate = ({
  created,
  sessionConfig,
  readQuestions,
  questions,
  setQuestions,
  account,
  provider,
  publishQuestions = publishSetupQuestions,
  loadSessionConfig = loadPublicConfig,
  wait = waitFor,
}: Options): SetupQuestionsAtCreate => {
  const [state, setState] = useState<Pick<SetupQuestionsAtCreate, 'phase' | 'added' | 'error'>>({
    phase: 'idle',
    added: 0,
    error: '',
  });
  const running = useRef(false);
  const latest = useRef({ created, sessionConfig, readQuestions, setQuestions, account, provider });
  latest.current = { created, sessionConfig, readQuestions, setQuestions, account, provider };

  // After Create the draft is no longer saved, so what is left of its questions is kept here, and a page
  // that comes back to a session whose questions never went in gets them back once.
  const createdKey = created ? `${created.slug}|${created.sessionId}` : '';
  const restoredFor = useRef('');
  useEffect(() => {
    if (!created) return;
    const current = Array.isArray(questions) ? questions : [];
    if (restoredFor.current !== createdKey) {
      restoredFor.current = createdKey;
      const kept = current.length ? [] : readPendingSetupQuestions(created);
      if (kept.length) {
        setQuestions(() => kept);
        return;
      }
    }
    keepPendingSetupQuestions(created, current);
    // `created` changes only with its key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createdKey, questions, setQuestions]);

  const publish = useCallback(
    async (session?: { sessionConfig: Record<string, unknown>; sessionSlug: string }) => {
      if (running.current) return;
      const now = latest.current;
      const drafted = readSetupQuestions({ questions: now.readQuestions() });
      if (!drafted.length) return;
      running.current = true;
      setState({ phase: 'adding', added: 0, error: '' });
      try {
        // Questions edited since they were drafted must still pass the template's checks.
        const checked = validateSessionTemplate({ format: SESSION_TEMPLATE_FORMAT, questions: drafted });
        if (!checked.ok) throw new Error(checked.errors[0]?.message || tr('Adding the questions failed. Try again.'));
        const sessionSlug = String(session?.sessionSlug || now.created?.slug || '').trim();
        const send = async () => {
          const config =
            session?.sessionConfig ||
            now.sessionConfig ||
            (now.created
              ? await loadSessionConfig(now.created, { account: now.account, providerLike: now.provider })
              : null);
          if (!config || !sessionSlug) throw new Error(tr('Adding the questions failed. Try again.'));
          return publishQuestions({
            questions: drafted,
            sessionConfig: config,
            sessionSlug,
            account: now.account,
            provider: now.provider,
          });
        };
        // Publishing signs in to the session once. Create's own steps can have used up the sign-ins the Worker
        // allows in a minute, so a refusal for that reason waits the minute out and tries once more.
        const added = await send().catch(async (error) => {
          if (!isWorkerAuthRateLimited(error)) throw error;
          setState({ phase: 'waiting', added: 0, error: '' });
          await wait(SIGN_IN_LIMIT_WINDOW_MS);
          setState({ phase: 'adding', added: 0, error: '' });
          return send();
        });
        latest.current.setQuestions((current) => withoutPublishedQuestions(current, drafted));
        setState({ phase: 'added', added, error: '' });
      } catch (error) {
        setState({
          phase: 'failed',
          added: 0,
          error:
            error instanceof Error && error.message ? error.message : tr('Adding the questions failed. Try again.'),
        });
      } finally {
        running.current = false;
      }
    },
    [loadSessionConfig, publishQuestions, wait],
  );

  return { ...state, publish };
};

export default useSetupQuestionsAtCreate;
