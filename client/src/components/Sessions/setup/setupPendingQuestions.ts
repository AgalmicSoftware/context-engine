// Creating a session clears the set-up draft at once, while its drafted
// questions are published after it. Until they are, this tab keeps them here,
// named for the session they were drafted for, so a reload cannot lose them.
const KEY = 'ce:setup-pending-questions';

export type PendingQuestionsSession = { slug?: unknown; sessionId?: unknown };

const part = (value: unknown): string =>
  String(value ?? '')
    .trim()
    .toLowerCase();

// The set-up page writes a session ID as a UUID; the settlement writes the same bytes as 0x hex.
const sessionKey = ({ slug, sessionId }: PendingQuestionsSession): string => {
  const id = part(sessionId).replace(/^0x/, '').replace(/-/g, '');
  return part(slug) && id ? `${part(slug)}|${id}` : '';
};

const tabStorage = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

/** Keeps the questions still to publish for this session; none left clears them. False when nothing was kept. */
export const keepPendingSetupQuestions = (
  session: PendingQuestionsSession,
  questions: unknown[],
  storage: Storage | null = tabStorage(),
): boolean => {
  const key = sessionKey(session);
  if (!storage || !key) return false;
  try {
    if (questions.length) storage.setItem(KEY, JSON.stringify({ session: key, questions }));
    else if (readPendingSetupQuestions(session, storage).length) storage.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
};

/** The questions kept for this session, and none for any other. */
export const readPendingSetupQuestions = (
  session: PendingQuestionsSession,
  storage: Storage | null = tabStorage(),
): unknown[] => {
  const key = sessionKey(session);
  if (!storage || !key) return [];
  try {
    const kept = JSON.parse(storage.getItem(KEY) || 'null');
    return kept && kept.session === key && Array.isArray(kept.questions) ? kept.questions : [];
  } catch {
    return [];
  }
};
