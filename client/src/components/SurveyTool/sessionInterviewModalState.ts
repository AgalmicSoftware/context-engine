import type { RecorderState } from './useSessionInterviewRecorder';
import { DEFAULT_AI_MODEL } from '../../../../shared/aiDefaults.mjs';
import {
  INTERVIEW_PREFILL_PASTE_NOTE,
  type InterviewPrefillPacket,
  type InterviewQuestion,
  type InterviewResearchCoverage,
} from './sessionInterview';
import { tr, trPlural } from '../../utilities/i18n/translate';

export type SessionInterviewModalRecord = Record<string, unknown>;

const asRecord = (value: unknown): SessionInterviewModalRecord =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as SessionInterviewModalRecord) : {};

export const responseFieldValue = (
  slice: SessionInterviewModalRecord | null | undefined,
  field: string,
  questionId: string,
): unknown => asRecord(asRecord(asRecord(slice)[field])[questionId]).value;

/** Whether the person has this field on the page without having submitted it. */
export const isResponseFieldUnsubmitted = (
  slice: SessionInterviewModalRecord | null | undefined,
  field: string,
  questionId: string,
): boolean => asRecord(asRecord(asRecord(slice)[field])[questionId]).unsubmitted === true;

// A masked ("*") comment is locked: review neither shows it as text nor sends it back.
export const responseCommentValue = (slice: SessionInterviewModalRecord | null | undefined, questionId: string) => {
  const value = responseFieldValue(slice, 'additionalComments', questionId);
  return value === '*' ? '' : String(value ?? '');
};

export const hasDraftValue = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== '' && (!Array.isArray(value) || value.length > 0);

export const displayResponderContext = (packet: InterviewPrefillPacket | null): string => {
  if (!packet) return '';
  const summary = String(packet.responderContext?.summary || '').trim();
  if (summary) return summary;
  return (packet.responderContext?.facts || [])
    .map((entry) => String(entry?.fact || '').trim())
    .filter(Boolean)
    .join('\n');
};

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isWordCharacter = (character = ''): boolean => /[\p{L}\p{M}\p{N}_]/u.test(character);

/** Where a phrase appears as whole words, ignoring case, as [start, end) spans. */
const findWholePhrase = (text: string, phrase: string): Array<[number, number]> => {
  const spans: Array<[number, number]> = [];
  const pattern = new RegExp(escapeRegExp(phrase), 'giu');
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    const start = match.index;
    const end = start + match[0].length;
    // Step one character, so a match rejected below cannot hide a whole-word match inside it.
    pattern.lastIndex = start + 1;
    const wholeStart = !isWordCharacter(text[start]) || !isWordCharacter(text[start - 1]);
    const wholeEnd = !isWordCharacter(text[end - 1]) || !isWordCharacter(text[end]);
    if (wholeStart && wholeEnd) spans.push([start, end]);
  }
  return spans;
};

/** Whether a phrase appears in text as whole words, ignoring case: "agree" isn't in "I disagree". */
export const includesWholePhrase = (text: string, phrase: string): boolean =>
  !!phrase.trim() && findWholePhrase(text, phrase).length > 0;

/** Text with a phrase taken out wherever it appears as whole words, closing up the lines it leaves. */
export const withoutWholePhrase = (text: string, phrase: string): string => {
  const cut = new Uint8Array(text.length);
  if (phrase.trim()) for (const [start, end] of findWholePhrase(text, phrase.trim())) cut.fill(1, start, end);
  if (!cut.includes(1)) return text;
  return text
    .split('')
    .filter((_character, index) => !cut[index])
    .join('')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

// Where a fact was cut, drop the punctuation left standing alone and spare spaces.
const tidyCutLine = (line: string): string =>
  line
    .replace(/(^|\s)[.,;:!?]+(?=\s|$)/g, '$1')
    .replace(/[ \t]+/g, ' ')
    .trim();

export const omitConcealedInterviewFacts = (
  context: string,
  packet: InterviewPrefillPacket | null,
  isConcealed: (questionId: string) => boolean,
  questions: Array<Pick<InterviewQuestion, 'id'>>,
): string => {
  const questionIds = new Set(questions.map(({ id }) => id));
  const facts = (packet?.responderContext?.facts || []).map((entry) => {
    // As in the realtime prefill, related questions outside this interview do not count.
    const ids = (entry.relatedQuestionIds || []).filter((id) => questionIds.has(id));
    return { fact: String(entry.fact || '').trim(), concealed: ids.length > 0 && ids.every(isConcealed) };
  });
  // A concealed fact goes wherever it appears as whole words, the summary and edited lines included,
  // except inside a shown fact: those spans stay, so a shown fact with the same words is kept whole.
  const cut = new Uint8Array(context.length);
  for (const { fact, concealed } of facts) {
    if (fact && concealed) for (const [start, end] of findWholePhrase(context, fact)) cut.fill(1, start, end);
  }
  for (const { fact, concealed } of facts) {
    if (fact && !concealed) for (const [start, end] of findWholePhrase(context, fact)) cut.fill(0, start, end);
  }
  // Line breaks stay, so each line can be compared with the original; a cut line left without words goes.
  const originalLines = context.split('\n');
  return context
    .split('')
    .filter((character, index) => !cut[index] || character === '\n')
    .join('')
    .split('\n')
    .map((line, index) => (line === originalLines[index] ? line : tidyCutLine(line)))
    .filter((line, index) => line === originalLines[index] || /[\p{L}\p{N}]/u.test(line))
    .join('\n')
    .trim();
};

/** "ChatGPT", "Claude" or "Other": the platform an AI prefill reports for itself. */
export const describeInterviewPlatform = (platform: InterviewPrefillPacket['source']['platform']): string =>
  ({ chatgpt: 'ChatGPT', claude: 'Claude', other: tr('Other') })[platform];

export const describeResearchCoverage = (coverage: InterviewResearchCoverage | undefined): string[] => {
  if (!coverage) return [];
  const describeResource = (label: string, searched: number | null, used: number | null): string => {
    if (searched === null && used === null) return '';
    if (searched !== null) {
      return tr('{resource}: {used} used / {searched} searched', {
        resource: label,
        used: used === null ? tr('unknown') : used,
        searched,
      });
    }
    return tr('{resource}: {used} used', { resource: label, used: String(used) });
  };
  return [
    describeResource(tr('History chats'), coverage.historyChatsSearched, coverage.historyChatsUsed),
    describeResource(tr('Memories'), coverage.memoryItemsSearched, coverage.memoryItemsUsed),
    describeResource(tr('Connected sources'), coverage.connectedSourcesSearched, coverage.connectedSourcesUsed),
    coverage.userStatementsUsed !== null
      ? trPlural(coverage.userStatementsUsed, '{count} user statements used', '{count} user statements used', {
          count: coverage.userStatementsUsed,
        })
      : '',
  ].filter(Boolean);
};

// Why an empty question pool is still empty; absent once the session's questions have loaded.
export type InterviewQuestionLoad = 'loading' | 'failed' | 'signIn';

type InterviewStatusInput = {
  recordingState: RecorderState;
  mapping: boolean;
  applying: boolean;
  error: string;
  // The interview's own last status, shown when nothing more pressing applies.
  status: string;
  hasQuestions: boolean;
  questionLoad?: InterviewQuestionLoad;
  hasDrafts: boolean;
  readiness: 'checking' | 'ready' | 'unavailable' | 'unknown';
  openingLoading: boolean;
};

const EMPTY_POOL_LABELS = {
  loading: tr('Loading questions…'),
  failed: tr("Questions didn't load"),
  signIn: tr('Sign in for questions'),
  none: tr('No questions'),
};

/** The interview header's status and its tone, and the guidance behind its help button. */
export const describeInterviewStatus = ({
  recordingState,
  mapping,
  applying,
  error,
  status,
  hasQuestions,
  questionLoad,
  hasDrafts,
  readiness,
  openingLoading,
}: InterviewStatusInput) => {
  const isStarting = recordingState === 'starting' || recordingState === 'reconnecting';
  const isRecording = recordingState === 'recording';
  const isPaused = recordingState === 'paused';
  const isStopping = recordingState === 'stopping';
  const guidance = isPaused
    ? tr('Microphone and interviewer sound are paused. Resume to continue, or stop to prepare drafts.')
    : isRecording
      ? tr('Microphone is on. Stop when you are ready to review your drafts.')
      : isStarting
        ? tr('Connecting your microphone and voice session. Close this dialog to cancel.')
        : hasDrafts
          ? tr(
              'Review and edit your answers and privacy settings, then select Submit. You will be asked to sign in if needed.',
            )
          : tr(
              'Speak with an AI interviewer. Stopping prepares drafts for your review. You choose when to submit responses.',
            );
  const idle = recordingState === 'idle' && !mapping && !applying;
  // A review opened to paste an AI's packet is waiting on the person, not failing.
  const failed = Boolean(error) && error !== INTERVIEW_PREFILL_PASTE_NOTE;
  const statusLabel = error
    ? failed
      ? tr('Error')
      : tr('Paste drafts')
    : mapping
      ? tr('Preparing responses…')
      : applying
        ? tr('Submitting')
        : idle && !hasQuestions
          ? EMPTY_POOL_LABELS[questionLoad || 'none']
          : idle && readiness === 'checking'
            ? tr('Checking setup')
            : idle && readiness === 'unavailable'
              ? tr('Setup needed')
              : idle && readiness === 'unknown'
                ? tr('Not checked')
                : idle && openingLoading
                  ? tr('Preparing opening')
                  : status;
  // 'busy' while the interview is working on something, which shows a spinner; 'pending' while it waits.
  const statusTone =
    failed ||
    (idle && !hasQuestions && (!questionLoad || questionLoad === 'failed')) ||
    (idle && hasQuestions && readiness === 'unavailable')
      ? 'error'
      : isStarting ||
          isStopping ||
          mapping ||
          applying ||
          (idle && !hasQuestions && questionLoad === 'loading') ||
          (idle && hasQuestions && (readiness === 'checking' || (readiness === 'ready' && openingLoading)))
        ? 'busy'
        : isPaused || (idle && (hasQuestions ? readiness === 'unknown' : questionLoad === 'signIn'))
          ? 'pending'
          : 'ready';
  return { guidance, idle, statusLabel, statusTone };
};

export const buildResearchPacket = (
  prefillPacket: InterviewPrefillPacket | null,
  sessionSlug: string,
  modelId: string = DEFAULT_AI_MODEL,
): InterviewPrefillPacket =>
  prefillPacket || {
    version: 1,
    sessionSlug,
    source: { platform: 'other', modelId, verification: 'self_reported' },
    responderContext: {},
  };
