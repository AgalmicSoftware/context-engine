/**
 * @file sessionInterviewKeptReview.ts: an interview's draft review, kept in this browser until it is submitted
 * or discarded, so a reload, Back, or reopening the tab brings it back. It is stored only on this device, for
 * one session and one owner: the signed-in account, or this browser when signed out. Nothing is sent anywhere.
 * One kept signed out is asked about before anything of it shows, and goes after an hour.
 * Another browser, such as Safari after a chat app's own browser, has its own storage and starts empty.
 */
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { pendingSubmitInvitation } from '../../domains/worker/workerGroupAutoJoinContext';
import { GOOGLE_TAB_LEAVE, type GoogleLeaveDetail } from '../../utilities/session/googleTab';
import { buildSliceToken } from './surveyToolSignatures';
import type { InterviewDraftResponse, InterviewPrefillPacket } from './sessionInterview';
import type { HiddenInterviewDraft } from './sessionInterviewHiddenDrafts';
import { displayResponderContext } from './sessionInterviewModalState';
import type { GeneratedSurveyStatement } from './SurveyGenerator/surveyGeneratorHelpers';

const KEY_PREFIX = 'ce:interview-review:v1:';
// Never revive a draft that expired under the earlier one-day policy.
const LEGACY_REVIEW_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** One kept signed out goes after an hour: the next person on a shared phone may find it. */
export const SIGNED_OUT_REVIEW_MAX_AGE_MS = 60 * 60 * 1000;
const SAVE_DELAY_MS = 300;

type SharingChoice = { contextToken: string; included: boolean } | null;

/** What a review needs to carry on where it was, its sharing choices included. */
export type KeptInterviewReview = {
  packet: InterviewPrefillPacket | null;
  transcript: string;
  mappedTranscript: string;
  responderContext: string;
  drafts: InterviewDraftResponse[];
  selected: Record<string, boolean>;
  removedDraftIds: Record<string, boolean>;
  editedDrafts: Record<string, InterviewDraftResponse>;
  prefillDraftIds: string[];
  suggestedQuestions: GeneratedSurveyStatement[];
  dismissedSuggestionPrompts: string[];
  ownEvidenceIds: string[];
  hidden: Record<string, HiddenInterviewDraft>;
  includeProvenance: boolean;
  researchSharingChoice: SharingChoice;
  includeResponderName: boolean;
  draftText: SharingChoice;
};
/**
 * A kept review, whose it is, and when it was first kept. `copied` marks one signed-out review loaded from another
 * browser's copied answers, which the person who copied it may open signed in here (see answersHandoff).
 */
export type RestoredReview = {
  owner: string;
  since: number;
  review: KeptInterviewReview;
  copied?: boolean;
  version?: string;
};

export const reviewSubmitSignature = (context: string, version: string) => buildSliceToken([context, version]);

/** Whose review this is: the signed-in account, or this browser alone when signed out. */
export const keptReviewOwner = (account: unknown, signedIn: boolean): string => {
  const address = String(account || '')
    .trim()
    .toLowerCase();
  return signedIn && address ? `account:${address}` : 'browser';
};

const withoutSpokenOriginal = ({ spokenOriginal: _words, ...draft }: InterviewDraftResponse): InterviewDraftResponse =>
  draft;

const keyFor = (sessionSlug: string, owner: string) => `${KEY_PREFIX}${sessionSlug.trim().toLowerCase()}:${owner}`;

const storage = (): Storage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
const text = (value: unknown) => (typeof value === 'string' ? value : '');
const records = <T>(value: unknown): Record<string, T> => (isRecord(value) ? (value as Record<string, T>) : {});
const choice = (value: unknown): SharingChoice =>
  isRecord(value) && typeof value.contextToken === 'string' && typeof value.included === 'boolean'
    ? { contextToken: value.contextToken, included: value.included }
    : null;

// Drops this browser's kept reviews that have run out, whoever they belong to.
const dropExpired = (store: Storage, now: number) => {
  for (let index = store.length - 1; index >= 0; index -= 1) {
    const key = store.key(index);
    if (!key?.startsWith(KEY_PREFIX)) continue;
    try {
      const kept = JSON.parse(store.getItem(key) || 'null');
      const age = now - Number(kept?.savedAt);
      const signedIn = typeof kept?.owner === 'string' && kept.owner.startsWith('account:');
      if (signedIn && kept.untilDone === true && Number.isFinite(age)) continue;
      const maxAge = signedIn ? LEGACY_REVIEW_MAX_AGE_MS : SIGNED_OUT_REVIEW_MAX_AGE_MS;
      if (!(age >= 0 && age < maxAge)) store.removeItem(key);
    } catch {
      store.removeItem(key);
    }
  }
};

const emptyReview = (packet: InterviewPrefillPacket | null): KeptInterviewReview => ({
  packet,
  transcript: '',
  mappedTranscript: '',
  responderContext: displayResponderContext(packet),
  drafts: [],
  selected: {},
  removedDraftIds: {},
  editedDrafts: {},
  prefillDraftIds: [],
  suggestedQuestions: [],
  dismissedSuggestionPrompts: [],
  ownEvidenceIds: [],
  hidden: {},
  includeProvenance: true,
  researchSharingChoice: null,
  includeResponderName: false,
  draftText: null,
});

/** This owner's kept review for this session, if there is one that hasn't run out. */
export const readKeptReview = (
  sessionSlug: string,
  owner: string,
  now = Date.now(),
  pending = false,
): RestoredReview | null => {
  const store = storage();
  if (!store || !sessionSlug.trim()) return null;
  try {
    dropExpired(store, now);
    const kept = JSON.parse(store.getItem(keyFor(sessionSlug, owner)) || 'null');
    if (!isRecord(kept) || kept.v !== 1 || kept.owner !== owner) return null;
    const review = isRecord(kept.review) ? kept.review : {};
    const drafts = Array.isArray(review.drafts)
      ? (review.drafts.filter(
          (draft) => isRecord(draft) && typeof draft.questionId === 'string',
        ) as InterviewDraftResponse[])
      : [];
    const transcript = text(review.transcript);
    // A prefill opened before sign-in can still be waiting on the session's questions.
    if (!drafts.length && !transcript.trim() && !(pending && (review.packet || text(review.responderContext).trim())))
      return null;
    // The packet as this page held it, which a link read or a paste had already checked. One that has lost its
    // shape would break the review, so the whole record is dropped instead.
    const packet = review.packet;
    const packetBroken =
      packet != null &&
      !(
        isRecord(packet) &&
        packet.version === 1 &&
        isRecord(packet.source) &&
        typeof packet.source.modelId === 'string' &&
        (packet.responses === undefined || Array.isArray(packet.responses))
      );
    if (packetBroken) return null;
    return {
      owner,
      since: Number(kept.savedAt),
      ...(pending ? { version: buildSliceToken(JSON.stringify(review)) } : {}),
      ...(owner === 'browser' && kept.copied === true ? { copied: true } : {}),
      review: {
        packet: isRecord(packet) ? (packet as InterviewPrefillPacket) : null,
        transcript,
        mappedTranscript: text(review.mappedTranscript),
        responderContext: text(review.responderContext),
        drafts,
        selected: records(review.selected),
        removedDraftIds: records(review.removedDraftIds),
        editedDrafts: records(review.editedDrafts),
        prefillDraftIds: strings(review.prefillDraftIds),
        suggestedQuestions: Array.isArray(review.suggestedQuestions) ? review.suggestedQuestions : [],
        dismissedSuggestionPrompts: strings(review.dismissedSuggestionPrompts),
        ownEvidenceIds: strings(review.ownEvidenceIds),
        hidden: records(review.hidden),
        includeProvenance: review.includeProvenance !== false,
        researchSharingChoice: choice(review.researchSharingChoice),
        includeResponderName: review.includeResponderName === true,
        draftText: choice(review.draftText),
      },
    };
  } catch {
    return null;
  }
};

/** Keep signed-in work until submission or discard. Google return still identifies it by the first save. */
export const writeKeptReview = (sessionSlug: string, owner: string, review: KeptInterviewReview, since: number) => {
  try {
    const store = storage();
    if (!store) return false;
    const untilDone = owner.startsWith('account:');
    store.setItem(keyFor(sessionSlug, owner), JSON.stringify({ v: 1, owner, savedAt: since, untilDone, review }));
    return true;
  } catch {
    // A later edit, navigation or page hide can retry the save.
    return false;
  }
};

export const clearKeptReview = (sessionSlug: string, owner: string) => {
  try {
    storage()?.removeItem(keyFor(sessionSlug, owner));
  } catch {
    /* Storage can be disabled. */
  }
};

/**
 * Where a review is kept, given by the Interview dialog: the session, who is signed in, what was restored, and
 * `keptFor`, whose key holds the review on screen now, so Discard clears that one.
 */
export type KeptReviewSource = {
  scope: string;
  sessionSlug: string;
  owner: string;
  restored: RestoredReview | null;
  resumeSubmit?: string;
  invitation?: string;
  keptFor: { current: string };
  flushOnExit: { current: (() => void) | null };
};
export const KeptInterviewReviewContext = createContext<KeptReviewSource | null>(null);

/** Which drafts a restored review hid, and what it revealed; nothing when it had no drafts to hide. */
export const useRestoredHiddenDrafts = () => {
  const review = useContext(KeptInterviewReviewContext)?.restored?.review;
  return review?.drafts.length ? review.hidden : undefined;
};

type KeptParts = Omit<KeptInterviewReview, 'packet' | 'ownEvidenceIds' | 'dismissedSuggestionPrompts' | 'hidden'>;

/**
 * A review's starting values, restored or empty, with `ownEvidenceIds` as a live set, and `keep`, given the review on every
 * render or `false` once there is nothing to keep. A changed review is kept a moment later and as the page goes;
 * `false` (submitted, or nothing left) clears it. Signing in mid-review moves it from this browser to the account;
 * signing out or into another account stops keeping it, so nobody else is shown it. A review fed by a group
 * conversation's part is never kept: that part has its own keeping.
 */
export const useKeptInterviewReview = (packet: InterviewPrefillPacket | null, claimed: boolean) => {
  const source = useContext(KeptInterviewReviewContext);
  const [initial] = useState(() => source?.restored?.review ?? emptyReview(packet));
  // Shared with the panel, which adds and removes questions in it as drafts change.
  const [ownEvidenceIds] = useState(() => new Set(initial.ownEvidenceIds));
  // A new round can give the same question a fresh random ID, so remember its normalized wording.
  const [dismissedSuggestionPrompts] = useState(() => new Set(initial.dismissedSuggestionPrompts));
  const keptFor = useRef(source?.restored?.owner || '');
  const storedFor = useRef(source?.restored?.owner || '');
  const since = useRef(source?.restored?.since || 0);
  // The parts last given, and the review last kept, so a render that changed nothing does no work.
  const given = useRef<{ parts: KeptParts | false; hidden: unknown }>({ parts: false, hidden: null });
  const latest = useRef({ review: null as KeptInterviewReview | null, json: '' });
  const pendingSubmit = useRef('');
  const invitation = useRef(source?.resumeSubmit ? source.invitation : undefined);
  const keptJson = useRef('');
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const setKeptFor = (owner: string) => {
    keptFor.current = owner;
    if (sourceRef.current) sourceRef.current.keptFor.current = owner;
  };
  const write = () => {
    const { sessionSlug = '', owner = '' } = sourceRef.current || {};
    const { review, json } = latest.current;
    if (!sessionSlug) return;
    if (!review) {
      if (storedFor.current) clearKeptReview(sessionSlug, storedFor.current);
      storedFor.current = '';
      setKeptFor('');
      since.current = 0;
      keptJson.current = '';
      return;
    }
    const holder = keptFor.current;
    const moving = Boolean(holder && holder !== owner);
    if (moving && (holder !== 'browser' || owner === 'browser')) return;
    if (storedFor.current === owner && keptJson.current === json) return;
    since.current ||= Date.now();
    if (!writeKeptReview(sessionSlug, owner, review, since.current)) return;
    if (storedFor.current && storedFor.current !== owner && storedFor.current === 'browser') {
      clearKeptReview(sessionSlug, storedFor.current);
    }
    storedFor.current = owner;
    setKeptFor(owner);
    keptJson.current = json;
  };
  const writeRef = useRef(write);
  writeRef.current = write;
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const scheduled = useRef('');
  // After every render: a changed review, or a change of owner, is written a moment later.
  useEffect(() => {
    const next = `${source?.owner}|${latest.current.json}`;
    if (next === scheduled.current) return;
    scheduled.current = next;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => writeRef.current(), latest.current.json ? SAVE_DELAY_MS : 0);
  });
  useEffect(() => {
    if (sourceRef.current) sourceRef.current.keptFor.current = keptFor.current;
    const flush = () => writeRef.current();
    const flushOnExit = sourceRef.current?.flushOnExit;
    if (flushOnExit) flushOnExit.current = flush;
    const beforeGoogle = (event: Event) => {
      const current = sourceRef.current;
      if (!current || !latest.current.review || !current.sessionSlug) return;
      flush();
      // Stop rather than lose the last change if the browser could not keep it.
      if (storedFor.current !== current.owner || keptJson.current !== latest.current.json)
        return event.preventDefault();
      // Match the review that was on screen, even if another tab writes to the same key.
      const submit =
        current.owner === 'browser' && pendingSubmit.current
          ? reviewSubmitSignature(pendingSubmit.current, buildSliceToken(latest.current.json))
          : undefined;
      (event as CustomEvent<GoogleLeaveDetail>).detail.interview = {
        scope: current.scope,
        since: since.current,
        submit,
        invitation: submit ? invitation.current : undefined,
      };
    };
    window.addEventListener(GOOGLE_TAB_LEAVE, beforeGoogle);
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener(GOOGLE_TAB_LEAVE, beforeGoogle);
      if (flushOnExit?.current === flush) flushOnExit.current = null;
      clearTimeout(timer.current);
      window.removeEventListener('pagehide', flush);
    };
  }, []);
  const keep = (parts: KeptParts | false, hidden: KeptInterviewReview['hidden'], submitContext = '') => {
    if (!submitContext) invitation.current = undefined;
    else if (!pendingSubmit.current && source?.owner === 'browser')
      invitation.current = pendingSubmitInvitation(source.sessionSlug);
    pendingSubmit.current = submitContext;
    const last = given.current;
    given.current = { parts, hidden };
    const same =
      parts && last.parts && hidden === last.hidden
        ? (Object.keys(parts) as (keyof KeptParts)[]).every(
            (field) => parts[field] === (last.parts as KeptParts)[field],
          )
        : parts === last.parts;
    if (same) return;
    if (!parts || claimed) {
      latest.current = { review: null, json: '' };
      return;
    }
    // The person's own words in another language stay in page memory; the kept review has the English drafts.
    const review = {
      ...parts,
      drafts: parts.drafts.map(withoutSpokenOriginal),
      editedDrafts: Object.fromEntries(
        Object.entries(parts.editedDrafts).map(([id, draft]) => [id, withoutSpokenOriginal(draft)]),
      ),
      packet,
      ownEvidenceIds: [...ownEvidenceIds],
      dismissedSuggestionPrompts: [...dismissedSuggestionPrompts],
      hidden,
    };
    latest.current = { review, json: JSON.stringify(review) };
    if (!keptFor.current && sourceRef.current?.owner) {
      setKeptFor(sourceRef.current.owner);
    }
  };
  return {
    ...initial,
    ownEvidenceIds,
    dismissedSuggestionPrompts,
    keep,
    resumeSubmit: source?.resumeSubmit,
    invitation,
  };
};
