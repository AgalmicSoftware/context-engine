// The kinds of detail about a person that an AI may base a group suggestion on, the session's
// AI and the person's own alike; these words go into both AIs' instructions.
export const GROUP_SUGGESTION_DATA = Object.freeze({
  country: 'the country they live in',
  town: 'where in their country they live (region, town, city or neighbourhood)',
  work: 'their work, studies and roles',
  interests: 'their interests, causes and communities',
});
// What no AI may base a group suggestion on, whatever the session allows.
export const GROUP_SUGGESTION_NEVER =
  'their health, disability, religion, ethnicity, sexuality, gender identity, age, family life, or party or union membership';
const GROUP_SUGGESTION_DATA_KINDS = Object.keys(GROUP_SUGGESTION_DATA);
export const DEFAULT_INTERVIEW_SETTINGS = Object.freeze({
  openingMode: 'auto',
  openingPrompt: '',
  steeringPrompt: '',
  autoRegenerate: false,
  questionGrowthPercent: 20,
  followNewQuestions: false,
  suggestQuestions: false,
  allowManualRefresh: true,
  // Existing sessions have no master switch. /new writes both switches off.
  researchEnabled: true,
  shareDraftChangesByDefault: true,
  researchDetail: 'minimal',
  keepDraftTextForAdmins: false,
  hiddenDraftShare: 0,
  showFidelityScore: false,
  suggestGroups: false,
  joinMatchingGroups: false,
  groupSuggestionData: Object.freeze(['country', 'work', 'interests']),
  showFidelityResults: false,
  fidelityMinimumPeople: 5,
  recordingQuestionCount: 3,
  recordingQuestionTiming: 'end',
  dataNote: '',
  voiceSessionContext: false,
  questionOrder: 'newest',
});
// Newest first, or as the session lists its questions.
export const INTERVIEW_QUESTION_ORDERS = Object.freeze(['newest', 'arranged']);
// At most half of a person's AI drafts can be hidden, so most stay useful to them.
const MAX_HIDDEN_DRAFT_SHARE = 0.5;
const MAX_FIDELITY_MINIMUM_PEOPLE = 50;
export const MAX_RECORDING_QUESTION_COUNT = 10;
const RECORDING_QUESTION_TIMINGS = ['chunk', 'end'];
// A sentence or two from the admin on where research data goes; shown as text, with https links.
export const MAX_DATA_NOTE_CHARS = 300;
export const normalizeInterviewSettings = (value = {}) => {
  const source = value && typeof value === 'object' ? value : {};
  const researchEnabled = source.researchEnabled === undefined || source.researchEnabled === true;
  return {
    researchEnabled,
    openingMode: source.openingMode === 'owner' ? 'owner' : 'auto',
    openingPrompt: String(source.openingPrompt || '')
      .trim()
      .slice(0, 1200),
    steeringPrompt: String(source.steeringPrompt || '')
      .trim()
      .slice(0, 3000),
    autoRegenerate: source.autoRegenerate === true,
    questionGrowthPercent: Number.isFinite(source.questionGrowthPercent)
      ? Math.max(1, Math.min(100, source.questionGrowthPercent))
      : 20,
    followNewQuestions: source.followNewQuestions === true,
    suggestQuestions: source.suggestQuestions === true,
    allowManualRefresh: source.allowManualRefresh !== false,
    shareDraftChangesByDefault: researchEnabled && (typeof source.shareDraftChangesByDefault === 'boolean'
      ? source.shareDraftChangesByDefault : source.researchEnabled === undefined),
    // How much an AI draft comparison saves: 'minimal' keeps no AI notes or drafted text.
    researchDetail: researchEnabled && source.researchDetail === 'full' ? 'full' : 'minimal',
    // At minimal detail, also keep the AI's drafted text where only config admins can read it.
    keepDraftTextForAdmins: researchEnabled && source.keepDraftTextForAdmins === true,
    // Share of a person's AI prefill drafts hidden until they answer, which measures anchoring.
    hiddenDraftShare: researchEnabled && Number.isFinite(source.hiddenDraftShare)
      ? Math.max(0, Math.min(MAX_HIDDEN_DRAFT_SHARE, source.hiddenDraftShare))
      : 0,
    // After submitting, show the person how well their AI predicted them (private, in the browser).
    showFidelityScore: researchEnabled && source.showFidelityScore === true,
    // No longer read: group matching follows joinMatchingGroups. Still accepted, so configs that carry it save.
    suggestGroups: source.suggestGroups === true,
    // After an interview or AI prefill, suggest open groups that fit the person; the ones
    // they tick join when they submit. Off, nothing is matched.
    joinMatchingGroups: source.joinMatchingGroups === true,
    // What an AI may base those suggestions on: known kinds in a fixed order. Unset takes the
    // default; anything else that isn't a list allows nothing, so a bad value never widens it.
    groupSuggestionData:
      source.groupSuggestionData === undefined
        ? [...DEFAULT_INTERVIEW_SETTINGS.groupSuggestionData]
        : GROUP_SUGGESTION_DATA_KINDS.filter(
            (kind) => Array.isArray(source.groupSuggestionData) && source.groupSuggestionData.includes(kind),
          ),
    // Add "How well AIs predicted people" to Results, scoring everyone's AI-prefill drafts together.
    showFidelityResults: researchEnabled && source.showFidelityResults === true,
    // That section hides figures from fewer people than this; 1 shows all.
    fidelityMinimumPeople: researchEnabled && Number.isInteger(source.fidelityMinimumPeople)
      ? Math.max(1, Math.min(MAX_FIDELITY_MINIMUM_PEOPLE, source.fidelityMinimumPeople))
      : DEFAULT_INTERVIEW_SETTINGS.fidelityMinimumPeople,
    // The most questions a group recording drafts each time: once when the recording stops, or after every chunk.
    recordingQuestionCount: Number.isInteger(source.recordingQuestionCount)
      ? Math.max(1, Math.min(MAX_RECORDING_QUESTION_COUNT, source.recordingQuestionCount))
      : DEFAULT_INTERVIEW_SETTINGS.recordingQuestionCount,
    recordingQuestionTiming: source.recordingQuestionTiming === 'chunk' ? 'chunk' : 'end',
    dataNote: researchEnabled && typeof source.dataNote === 'string' ? source.dataNote.trim().slice(0, MAX_DATA_NOTE_CHARS) : '',
    // Whether the voice interviewer is given the session's context (notes, links, sources). Off until
    // set; summaries for the voice come later.
    voiceSessionContext: source.voiceSessionContext === true,
    // The order the interviewer and the AI prefill take questions in when nothing else points to one.
    questionOrder: source.questionOrder === 'arranged' ? 'arranged' : 'newest',
  };
};
export const validInterviewSettings = (value = {}) => {
  if (value.openingMode !== undefined && !['auto', 'owner'].includes(value.openingMode)) return false;
  if (
    value.openingPrompt !== undefined &&
    (typeof value.openingPrompt !== 'string' || value.openingPrompt.length > 1200)
  )
    return false;
  if (
    value.steeringPrompt !== undefined &&
    (typeof value.steeringPrompt !== 'string' || value.steeringPrompt.length > 3000)
  )
    return false;
  if (value.openingMode === 'owner' && !value.openingPrompt?.trim()) return false;
  if (
    value.questionGrowthPercent !== undefined &&
    (!Number.isFinite(value.questionGrowthPercent) ||
      value.questionGrowthPercent < 1 ||
      value.questionGrowthPercent > 100)
  )
    return false;
  if (value.researchDetail !== undefined && !['minimal', 'full'].includes(value.researchDetail)) return false;
  if (
    value.hiddenDraftShare !== undefined &&
    (!Number.isFinite(value.hiddenDraftShare) ||
      value.hiddenDraftShare < 0 ||
      value.hiddenDraftShare > MAX_HIDDEN_DRAFT_SHARE)
  )
    return false;
  if (
    value.groupSuggestionData !== undefined &&
    (!Array.isArray(value.groupSuggestionData) ||
      new Set(value.groupSuggestionData).size !== value.groupSuggestionData.length ||
      value.groupSuggestionData.some((kind) => !GROUP_SUGGESTION_DATA_KINDS.includes(kind)))
  )
    return false;
  if (
    value.fidelityMinimumPeople !== undefined &&
    (!Number.isInteger(value.fidelityMinimumPeople) ||
      value.fidelityMinimumPeople < 1 ||
      value.fidelityMinimumPeople > MAX_FIDELITY_MINIMUM_PEOPLE)
  )
    return false;
  if (
    value.recordingQuestionCount !== undefined &&
    (!Number.isInteger(value.recordingQuestionCount) ||
      value.recordingQuestionCount < 1 ||
      value.recordingQuestionCount > MAX_RECORDING_QUESTION_COUNT)
  )
    return false;
  if (
    value.recordingQuestionTiming !== undefined &&
    !RECORDING_QUESTION_TIMINGS.includes(value.recordingQuestionTiming)
  )
    return false;
  if (value.dataNote !== undefined && (typeof value.dataNote !== 'string' || value.dataNote.length > MAX_DATA_NOTE_CHARS))
    return false;
  if (value.questionOrder !== undefined && !INTERVIEW_QUESTION_ORDERS.includes(value.questionOrder)) return false;
  return [
    'autoRegenerate',
    'followNewQuestions',
    'suggestQuestions',
    'allowManualRefresh',
    'researchEnabled',
    'shareDraftChangesByDefault',
    'keepDraftTextForAdmins',
    'showFidelityScore',
    'suggestGroups',
    'joinMatchingGroups',
    'showFidelityResults',
    'voiceSessionContext',
  ].every(
    (key) => value[key] === undefined || typeof value[key] === 'boolean',
  );
};
export const hasInterviewQuestionGrowth = (baseline, currentCount, percent) =>
  currentCount >= baseline + Math.max(1, Math.ceil((baseline * percent) / 100));
