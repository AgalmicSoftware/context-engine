import { readBlockedStorage } from '../../storageFallback';
import type { GoogleKeptAccount } from './googleSignIn';
import { buildGoogleAuthorizeUrl, GOOGLE_CALLBACK_PATH, GoogleSignInError, randomState, WAIT_MS } from './googleOAuth';

// The tab keeps its destination. Only an opaque nonce travels to Google. Invite codes, drafts and
// other fragments are handled by their original session flows and are never copied into this request.
const REQUEST = 'ce:googleTab:v1';
export const GOOGLE_TAB_LEAVE = 'ce:google-tab-leave';
export const GOOGLE_SETTINGS_DRAFT = 'ce:googleSettings:v1';

export const GOOGLE_INTERVIEW_RETURN = 'ce:googleInterview:v1';
const QUESTIONS_RETURN = 'ce:googleQuestionSubmit:v1';
// Points to the current review in its existing browser cache. No transcript or answers travel with sign-in.
export type InterviewPointer = { scope: string; since: number; submit?: string; invitation?: string };
type QuestionSubmit = { context: string; answers: string; invitation?: string; survey?: { id: string; slug: string } };
export type GoogleLeaveDetail = {
  interview?: InterviewPointer;
  questions?: QuestionSubmit;
  questionView?: 'pile' | 'list';
};
type GoogleReturn = GoogleLeaveDetail & { destination: string; expectedAddress?: string; started: number };

export const rememberGoogleTabReturn = (request: GoogleReturn, address: string) => {
  const account = address.toLowerCase();
  const started = request.started;
  try {
    if (request.interview) {
      sessionStorage.setItem(GOOGLE_INTERVIEW_RETURN, JSON.stringify({ ...request.interview, started, account }));
    } else if (request.questions && !request.expectedAddress) {
      sessionStorage.setItem(QUESTIONS_RETURN, JSON.stringify({ ...request.questions, started, account }));
    }
  } catch {
    // The original draft is still in its usual browser cache, even if this tab has filled up.
  }
};

// Only a successful return creates this pointer. Consume it even on a mismatch:
// neither a reload nor signing in later should send a draft.
const readGoogleQuestionSubmit = (consume: boolean): (QuestionSubmit & { account: string; started: number }) | null => {
  try {
    const saved = JSON.parse(sessionStorage.getItem(QUESTIONS_RETURN) || 'null');
    if (consume) sessionStorage.removeItem(QUESTIONS_RETURN);
    const age = Date.now() - saved?.started;
    if (
      age >= 0 &&
      age < WAIT_MS &&
      typeof saved?.account === 'string' &&
      saved.account &&
      typeof saved.context === 'string' &&
      typeof saved.answers === 'string'
    )
      return saved;
  } catch {
    // Storage disabled or the tab's record is incomplete.
  }
  return null;
};

export const takeGoogleQuestionSubmit = () => readGoogleQuestionSubmit(true);

// Open the correct editor before it consumes the pending Submit. The survey
// id stays in this tab and never travels to Google or appears in a link.
export const returningGoogleSurvey = (slug: string): string => {
  const survey = readGoogleQuestionSubmit(false)?.survey;
  return slug && survey?.slug === slug && typeof survey.id === 'string' ? survey.id : '';
};

export const clearGoogleTabDrafts = () => {
  try {
    window.sessionStorage.removeItem(GOOGLE_SETTINGS_DRAFT);
    window.sessionStorage.removeItem(GOOGLE_INTERVIEW_RETURN);
    window.sessionStorage.removeItem(QUESTIONS_RETURN);
    window.sessionStorage.removeItem(REQUEST);
  } catch {
    // This browser has disabled tab storage.
  }
};
const PREFIX = 'tab.';
const routingKeys = ['sessionId', 'sessionSlug', 'joinGroup', 'group', 'part', 'open', 'tab', 'question'];

const returnAddress = (address: string): string => {
  const url = new URL(address);
  if (
    url.origin !== window.location.origin ||
    url.username ||
    url.password ||
    url.pathname.startsWith('//') ||
    url.pathname === GOOGLE_CALLBACK_PATH
  ) {
    throw new GoogleSignInError('refused');
  }
  const target = new URL(url.origin);
  target.pathname = url.pathname;
  for (const key of routingKeys) {
    const value = url.searchParams.get(key);
    if (value) target.searchParams.set(key, value);
  }
  const mode = url.searchParams.get('mode');
  if (mode === 'interview' || mode === 'voice' || mode === 'groupRecording') target.searchParams.set('mode', mode);
  const worker = url.searchParams.get('worker');
  if (worker) {
    const endpoint = new URL(worker);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
      throw new GoogleSignInError('refused');
    }
    target.searchParams.set('worker', endpoint.origin + endpoint.pathname.replace(/\/$/, ''));
  }
  return target.href;
};

export const isGoogleTabReply = (state: string) => state.startsWith(PREFIX);

// Let editors stay open next to Google's window when possible. Only a blocked window should
// interrupt an organiser entering API keys or choosing files.
export const googleTabMayLoseEdits = (): boolean =>
  /(?:^|\/)(?:new|admin|settings|edit|create)(?:\/|$)/i.test(window.location.pathname);

export const preferGoogleTab = (): boolean =>
  !googleTabMayLoseEdits() && !!window.matchMedia?.('(max-width: 760px), (pointer: coarse)').matches;

export const startGoogleTabSignIn = (
  clientId: string,
  navigate: (url: string) => void = (url) => window.location.assign(url),
  renewal?: GoogleKeptAccount,
): void => {
  if (!clientId || window.self !== window.top) throw new GoogleSignInError('refused');
  // The app's in-memory fallback passes a write/read check but disappears on navigation.
  if (readBlockedStorage().length) throw new GoogleSignInError('storage_unavailable');
  const state = PREFIX + randomState();
  const destination = new URL(returnAddress(window.location.href));
  const authorization = buildGoogleAuthorizeUrl({
    clientId,
    origin: window.location.origin,
    state,
    loginHint: renewal?.email,
  });
  const expectedAddress = renewal?.address;
  if (renewal && !/^0x[0-9a-f]{40}$/i.test(expectedAddress || '')) throw new GoogleSignInError('refused');
  try {
    clearGoogleTabDrafts();
    // A mounted editor can stop navigation if its draft cannot be kept.
    const detail: GoogleLeaveDetail = {};
    if (!window.dispatchEvent(new CustomEvent(GOOGLE_TAB_LEAVE, { cancelable: true, detail }))) throw new Error();
    // A closed interview stays mounted to keep its drafts. Its pointer must
    // never take the place of an explicit Submit from the question editor.
    if (detail.questions && !detail.interview?.submit) delete detail.interview;
    if (detail.interview) destination.searchParams.set('mode', 'interview');
    else if (detail.questions && detail.questionView) {
      // While an invite is pending the address can still point at cards,
      // All questions or a closed Results view. Return to the editor that submitted.
      const session = destination.pathname.match(/^(.*\/session\/[^/]+)(?:\/questions(?:\/results)?)?\/?$/i);
      if (session) destination.pathname = session[1] + (detail.questionView === 'list' ? '/questions' : '');
    }
    const request = JSON.stringify({
      state,
      clientId,
      destination: destination.href,
      expectedAddress,
      started: Date.now(),
      interview: detail.interview,
      questions: detail.questions,
    });
    window.sessionStorage.setItem(REQUEST, request);
    if (window.sessionStorage.getItem(REQUEST) !== request) throw new Error();
  } catch {
    clearGoogleTabDrafts();
    throw new GoogleSignInError('storage_unavailable');
  }
  try {
    navigate(authorization);
  } catch {
    clearGoogleTabDrafts();
    throw new GoogleSignInError('google_unreachable');
  }
};

/** Only the initiating tab can finish. Consume its request before loading the wallet or contacting Drive. */
export const takeGoogleTabReturn = (
  state: string,
  clientId: string,
  onTimeout?: (destination: string) => void,
): GoogleReturn | null => {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(REQUEST) || 'null');
    if (!saved || !/^tab\.[0-9a-f]{64}$/.test(state) || saved.state !== state) return null;
    window.sessionStorage.removeItem(REQUEST);
    const age = Date.now() - saved.started;
    if (!clientId || saved.clientId !== clientId || !Number.isFinite(age) || age < 0) return null;
    if (age >= WAIT_MS) {
      // Keep only the safe way back. The expired request may never sign in or submit a draft.
      onTimeout?.(returnAddress(saved.destination));
      return null;
    }
    const { expectedAddress } = saved;
    if (expectedAddress !== undefined && !/^0x[0-9a-f]{40}$/i.test(expectedAddress)) return null;
    return {
      destination: returnAddress(saved.destination),
      expectedAddress,
      started: saved.started,
      interview: saved.interview,
      questions: saved.questions,
    };
  } catch {
    return null;
  }
};
