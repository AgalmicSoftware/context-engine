/** @file sessionAgentRequests.ts: the session page's calls to its Session Worker's Session Agent. */
import { getCorsProxyUrlOrThrow } from '../../utilities/worker/corsProxy';
import { fetchWorkerWithAuth } from '../../utilities/worker/workerAuth';
import { defaultStrictAllowDemoFallback } from '../../utilities/worker/workerSessionResolution.js';
import { toStr } from '../../utilities/shared/primitives.js';
import { groupReadHeaders } from '../../utilities/worker/workerGroupReadProof';
import { tr } from '../../utilities/i18n/translate';

export type SessionAgentStyle = 'general' | 'detailed';

/** How the Worker would answer this person: no style when it doesn't admit them. */
export type SessionAgentStatus = {
  /** False once an admin has turned it off. */
  on: boolean;
  answers: SessionAgentStyle | null;
  /** The audience that admits them, by position, or 'admin'. */
  audience: number | 'admin' | null;
  optedOut: boolean;
  /** Their address is left off exported items; null when they have no such switch. */
  unattributed: boolean | null;
  /** Why it answers no one, when the session has ended or its AI is off. */
  closed: 'session_ended' | 'ai_disabled' | null;
  /** The session lets an asker have a chat stored. */
  recording: boolean;
  /** Asked for without signing in: answers are General at most, and there are no switches. */
  signedOut: boolean;
  /** Only people who have answered may ask, and they haven't yet. */
  answerFirst: boolean;
};

/** What to keep of one chat: with the asker's address or without, and a name if they gave one; null keeps nothing. */
export type SessionAgentKeep = { attribution: 'address' | 'anonymous'; name?: string } | null;

/** One context item an answer drew on: a link or note from the session's settings, or an added link or file. */
export type SessionAgentSource = {
  kind: 'session-link' | 'session-note' | 'link' | 'file';
  title: string;
  /** A web address, or '' when the item has none. */
  url: string;
  /** A PDF, as the session's AI read it. */
  readByAi: boolean;
};

export type SessionAgentReply = {
  answer: string;
  answers: SessionAgentStyle;
  /** How much the answer drew on: items of context, the results, members' answers. */
  read: { context: number; results: boolean; answers: number };
  /** The context items counted in `read`, or null when the Worker lists none for this asker. */
  sources: SessionAgentSource[] | null;
  /** The questions closest to the one asked: ones whose answers it read, or ones the results cite. */
  questions: Array<{ id: string; question: string }>;
  questionsFrom: 'answers' | 'results';
  note: string;
  /** Whether this chat was stored; null when the session stores none. */
  stored: boolean | null;
};

export type SessionAgentRequestOptions = { sessionSlug: string; sessionConfig: unknown; account: string };

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const styleOf = (value: unknown): SessionAgentStyle | null =>
  value === 'general' || value === 'detailed' ? value : null;

const SOURCE_KINDS = ['session-link', 'session-note', 'link', 'file'] as const;
// Only a web address becomes a link: the Worker's word is not enough to follow any other scheme.
const webAddress = (value: unknown) => (/^https?:\/\//i.test(toStr(value).trim()) ? toStr(value).trim() : '');
const sourcesOf = (value: unknown): SessionAgentSource[] | null =>
  Array.isArray(value)
    ? value.map(asRecord).flatMap((item) => {
        const kind = SOURCE_KINDS.find((known) => known === item.kind);
        const title = toStr(item.title).trim();
        return kind && title ? [{ kind, title, url: webAddress(item.url), readByAi: item.readByAi === true }] : [];
      })
    : null;
// An id goes into a link's path, so only one made of an id's own characters is kept.
const QUESTION_ID = /^[A-Za-z0-9_.:-]{1,100}$/;
const questionsOf = (value: unknown) =>
  (Array.isArray(value) ? value : []).map(asRecord).flatMap((item) => {
    const id = toStr(item.id).trim();
    const question = toStr(item.question).trim();
    return QUESTION_ID.test(id) && question ? [{ id, question }] : [];
  });

/** Why someone signed in isn't answered where only people who have answered may ask. */
export const ANSWER_FIRST = () => tr('Answer at least one question to ask the Session Agent.');

/** The Worker asks for a sign-in: thrown for someone not signed in whom it won't answer as they are. */
export class SignInToAsk extends Error {}

const sessionOf = (options: SessionAgentRequestOptions) => ({
  sessionSlug: options.sessionSlug,
  sessionConfig: options.sessionConfig,
  context: { account: options.account },
  allowDemoFallback: defaultStrictAllowDemoFallback(),
});

/** The Session Worker the Session Agent is asked at, without a trailing slash. */
export const sessionAgentWorkerUrl = async (options: SessionAgentRequestOptions): Promise<string> =>
  toStr(await getCorsProxyUrlOrThrow(sessionOf(options)))
    .trim()
    .replace(/\/+$/, '');

// Each route takes a JSON POST: a signed-in person's with their sign-in, anyone else's with no sign-in and the
// session named in the query, and it never asks for a signature. The Worker's errors are plain sentences.
const post = async (path: string, body: Record<string, unknown>, options: SessionAgentRequestOptions) => {
  const session = sessionOf(options);
  const base = await sessionAgentWorkerUrl(options);
  const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const response = options.account
    ? await fetchWorkerWithAuth(`${base}${path}`, init, { ...session, workerUrl: base })
    : await fetch(`${base}${path}?slug=${encodeURIComponent(options.sessionSlug)}`, {
        ...init,
        headers: { ...init.headers, ...groupReadHeaders(base, options.sessionSlug) },
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
  const result = asRecord(await response.json().catch(() => ({})));
  // A Session Worker from before signed-out asking answers 401 too.
  if (!options.account && response.status === 401) throw new SignInToAsk(tr('Sign in to ask the Session Agent.'));
  if (!response.ok) {
    if (result.reason === 'session_agent_answer_first') throw new Error(ANSWER_FIRST());
    throw new Error(
      toStr(result.error) ||
        tr('The Session Worker couldn’t answer ({status}). Try again.', { status: response.status }),
    );
  }
  return result;
};

// Not signed in and not answered as they are, the Session Agent is on but closed to them until they sign in.
const SIGN_IN_FIRST: SessionAgentStatus = {
  on: true,
  answers: null,
  audience: null,
  optedOut: false,
  unattributed: null,
  closed: null,
  recording: false,
  signedOut: true,
  answerFirst: false,
};

export const readSessionAgentStatus = async (options: SessionAgentRequestOptions): Promise<SessionAgentStatus> => {
  let result: Record<string, unknown>;
  try {
    result = await post('/session-agent/status', {}, options);
  } catch (error) {
    if (error instanceof SignInToAsk) return SIGN_IN_FIRST;
    throw error;
  }
  const audience = result.audience === 'admin' || typeof result.audience === 'number' ? result.audience : null;
  return {
    on: result.on === true,
    answers: styleOf(result.answers),
    audience,
    optedOut: result.optedOut === true,
    // Absent from a Session Worker without the switch, and for someone signed in without an address.
    unattributed: typeof result.unattributed === 'boolean' ? result.unattributed : null,
    closed: result.closed === 'session_ended' || result.closed === 'ai_disabled' ? result.closed : null,
    recording: result.recording === true,
    signedOut: !options.account,
    answerFirst: result.answerFirst === true,
  };
};

// `keep` is sent only where the session stores chats: without it the Worker keeps nothing.
export const askSessionAgent = async (
  question: string,
  options: SessionAgentRequestOptions,
  keep?: SessionAgentKeep,
): Promise<SessionAgentReply> => {
  const stored =
    keep === undefined
      ? {}
      : keep
        ? { store: true, attribution: keep.attribution, ...(keep.name ? { name: keep.name } : {}) }
        : { store: false };
  const result = await post('/session-agent/ask', { question, ...stored }, options);
  const read = asRecord(result.read);
  return {
    answer: toStr(result.answer),
    answers: styleOf(result.answers) || 'general',
    read: { context: Number(read.context) || 0, results: read.results === true, answers: Number(read.answers) || 0 },
    sources: sourcesOf(result.sources),
    questions: questionsOf(result.questions),
    questionsFrom: result.questionsFrom === 'results' ? 'results' : 'answers',
    note: toStr(result.note),
    stored: typeof result.stored === 'boolean' ? result.stored : null,
  };
};

/** Turns the agent's use of this person's answers and files off (true) or back on. */
export const setSessionAgentOptOut = async (optedOut: boolean, options: SessionAgentRequestOptions): Promise<boolean> =>
  (await post('/session-agent/opt-out', { optedOut }, options)).optedOut === true;

/** Leaves this person's address off what they wrote and added in an admin's export (true), or puts it back. */
export const setSessionAgentUnattributed = async (
  unattributed: boolean,
  options: SessionAgentRequestOptions,
): Promise<boolean> => (await post('/session-agent/attribution', { unattributed }, options)).unattributed === true;
