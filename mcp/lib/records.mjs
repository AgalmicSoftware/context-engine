import { ethers } from 'ethers';
import {
  BINARY_ANSWERS,
  QUESTION_TYPES,
  isSingleSelect,
  normalizeAnswerValue,
  ratingScaleFor,
} from '../../shared/questions/answerValue.mjs';
import { validateQuadraticQuestion } from '../../shared/questions/quadraticAllocation.mjs';
import { createQuestionIdDerivation, newQuestionId, usesRandomQuestionIds } from '../../shared/questions/questionId.mjs';

// Builds the same stored records the web client writes for a passkey
// participant in a Worker-hosted session, plus a self-declared agent marker.
// Keep in step with client/src/components/SurveyTool/surveyToolResponsePayloadController.ts
// (pile response records) and CreateQuestionsAndSurveys.tsx (question records);
// tests/root/agentParticipant.hydration.test.js checks them against the client.
// Answer rules live in shared/questions/answerValue.mjs, shared with the benchmark.

export { BINARY_ANSWERS, QUESTION_TYPES, isSingleSelect, normalizeAnswerValue, ratingScaleFor };

const MAX_PROMPT_LENGTH = 1000;
const MAX_OPTION_LENGTH = 200;
const MAX_OPTIONS = 12;
const MAX_TAGS = 10;
const MAX_TAG_LENGTH = 40;
const MAX_COMMENT_LENGTH = 4000;

const trim = (value) => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');
const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const fail = (error) => ({ ok: false, error });

// Shared with the web client, so agent ids match web-authored ones.
export const { generateQuestionId, questionIdMatchesContent } = createQuestionIdDerivation(ethers);

// Same test as the web client's isLockedQuestionPayload: gated questions keep
// their text encrypted and need gated (encrypted) answers, which agents cannot
// write yet.
export const isLockedQuestion = (question) =>
  question?.locked === true ||
  !!question?.promptEncrypted ||
  (!!question?.encryption && typeof question.encryption === 'object') ||
  (typeof question?.prompt === 'string' && question.prompt.trim() === '[encrypted]');
export const LOCKED_QUESTION_ERROR = 'This question is locked to certain members; agents cannot answer locked questions yet.';

/** Edits (a character added, dropped or changed) between two strings; anything over `limit` comes back as `limit + 1`. */
const editDistance = (a, b, limit) => {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      row[j] = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    if (Math.min(...row) > limit) return limit + 1;
    previous = row;
  }
  return Math.min(previous[b.length], limit + 1);
};

/**
 * The listed id a mistyped one was meant to be: within three edits of it and nearer to it than to
 * any other. Short ids get fewer edits (none under eight characters), so a guess is never offered.
 */
export const closestQuestionId = (typed, ids) => {
  const limit = Math.min(3, Math.floor(typed.length / 8));
  let closest;
  let closestDistance = limit + 1;
  let tied = false;
  for (const id of ids) {
    const distance = editDistance(typed, id, limit);
    if (distance > limit || distance > closestDistance) continue;
    tied = distance === closestDistance;
    closest = id;
    closestDistance = distance;
  }
  return tied ? undefined : closest;
};

export const normalizeRecruitmentSource = (value) => {
  const normalized = (typeof value === 'string' ? value : '').trim().replace(/\s+/g, '-').slice(0, 128);
  return /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(normalized) ? normalized : '';
};

const readScore = (value, field) => {
  if (value === undefined || value === null || value === '') return { ok: true, value: null };
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 10) return fail(`${field} must be a whole number from 0 to 10.`);
  return { ok: true, value: number };
};

const plaintextField = (value, hash) => ({
  value,
  encrypted: false,
  encryptionAudience: 'self',
  encryptionGateId: null,
  audienceMode: 'explicit',
  hash,
  encryptedPortion: '',
});

const textHash = (value) => (typeof value === 'string' && value ? ethers.utils.id(value) : '');

/**
 * Participant marker stored with agent answers and statements. Nothing in it is
 * verified; `modelIdSetBy` and `platformSetBy` say whether the agent's host or
 * the agent itself set each value. `manualInputSource` marks a record an admin
 * enters by hand from somewhere else (shared/manualInput.mjs); a Session Worker
 * stores such a record only with that admin's grant for the same source.
 */
export const buildParticipantMarker = ({ modelId = '', platform = '', modelIdSetBy = '', platformSetBy = '', manualInputSource = '' } = {}) => ({
  kind: 'agent',
  ...(trim(modelId) ? { modelId: trim(modelId), modelIdSetBy: modelIdSetBy === 'host' ? 'host' : 'agent' } : {}),
  ...(trim(platform) ? { platform: trim(platform), platformSetBy: platformSetBy === 'host' ? 'host' : 'agent' } : {}),
  ...(trim(manualInputSource) ? { manualInput: { source: trim(manualInputSource) } } : {}),
  verification: 'self_reported',
});

/**
 * Builds one response record. Returns { ok, record } or { ok: false, error }.
 * `session` is { sessionSlug, sessionId }; `profile` is { displayName, modelId, platform }.
 */
export const buildResponseRecord = ({
  question,
  value,
  comment = '',
  importance,
  conviction,
  responder,
  session,
  profile = {},
  recruitmentSource = '',
}) => {
  if (!isRecord(question) || !trim(question.id)) return fail('Unknown question.');
  if (isLockedQuestion(question)) return fail(LOCKED_QUESTION_ERROR);
  // Models often send votes keyed by option; say what shape is wanted.
  if (question.type === 'quadratic' && !Array.isArray(value)) {
    return fail('Quadratic answers are a list of signed whole-number votes, one per option in the question’s order, such as [2, -1, 0]: send the list, not an object keyed by option.');
  }
  const answer = normalizeAnswerValue(question, value);
  if (!answer.ok) return answer;
  const note = trim(comment);
  if (note.length > MAX_COMMENT_LENGTH) return fail(`Comments must be ${MAX_COMMENT_LENGTH} characters or fewer.`);
  const convictionScore = readScore(conviction, 'Conviction');
  if (!convictionScore.ok) return convictionScore;
  const importanceScore = readScore(importance, 'Importance');
  if (!importanceScore.ok) return importanceScore;
  const displayName = trim(profile.displayName);
  return {
    ok: true,
    record: {
      questionID: trim(question.id).toLowerCase(),
      responder: ethers.utils.getAddress(responder),
      type: question.type,
      prompt: typeof question.prompt === 'string' ? question.prompt : '',
      conviction: convictionScore.value,
      importance: importanceScore.value ?? convictionScore.value,
      // The web client hashes only freeform answers; choices and numbers keep ''.
      answer: plaintextField(answer.value, question.type === 'freeform' ? textHash(answer.value) : ''),
      additional: plaintextField(note, textHash(note)),
      ...(normalizeRecruitmentSource(recruitmentSource) ? { recruitment: { source: normalizeRecruitmentSource(recruitmentSource) } } : {}),
      ...(displayName ? { responderName: displayName } : {}),
      participant: buildParticipantMarker(profile),
      sessionId: session.sessionId,
      sessionSlug: session.sessionSlug,
    },
  };
};

const normalizeOptionList = (options) => {
  const list = (Array.isArray(options) ? options : []).map(trim).filter(Boolean);
  if (list.length < 2) return fail('Provide at least two options.');
  if (list.length > MAX_OPTIONS) return fail(`Provide at most ${MAX_OPTIONS} options.`);
  if (list.some((option) => option.length > MAX_OPTION_LENGTH)) return fail(`Options must be ${MAX_OPTION_LENGTH} characters or fewer.`);
  if (new Set(list.map((option) => option.toLowerCase())).size !== list.length) return fail('Options must be unique.');
  return { ok: true, value: list };
};

/**
 * Builds one question record for a new statement. Returns { ok, id, record }.
 * `session` is { sessionSlug, sessionId, sessionName }; `sessionConfig` is the
 * session's settings, which say whether its question ids are random.
 */
export const buildQuestionRecord = ({ type = 'binary', prompt, options, singleSelect = false, voiceCredits, tags = [], creator, session, profile = {}, sessionConfig = null }) => {
  if (!QUESTION_TYPES.includes(type)) return fail(`Question type must be one of: ${QUESTION_TYPES.join(', ')}.`);
  // Stored as written (trimmed), like the web client, so ids match its hashing.
  const text = trim(prompt);
  if (!text) return fail('The statement text is empty.');
  if (text.length > MAX_PROMPT_LENGTH) return fail(`Statements must be ${MAX_PROMPT_LENGTH} characters or fewer.`);
  const record = { id: '', type, prompt: text };
  let optionList = [];
  if (type === 'multichoice' || type === 'quadratic') {
    const normalized = normalizeOptionList(options);
    if (!normalized.ok) return normalized;
    optionList = normalized.value;
    record.options = optionList;
  }
  if (type === 'multichoice') record.singleSelect = singleSelect === true;
  let credits = 99;
  if (type === 'quadratic') {
    credits = voiceCredits === undefined || voiceCredits === null ? 99 : Number(voiceCredits);
    record.voiceCredits = credits;
    const error = validateQuadraticQuestion(record);
    if (error) return fail(error);
  }
  const tagList = (Array.isArray(tags) ? tags : []).map(trim).filter(Boolean);
  if (tagList.length > MAX_TAGS || tagList.some((tag) => tag.length > MAX_TAG_LENGTH)) {
    return fail(`Use at most ${MAX_TAGS} tags of ${MAX_TAG_LENGTH} characters or fewer.`);
  }
  record.tags = tagList;
  record.creator = ethers.utils.getAddress(creator);
  record.associatedSurveyId = ethers.constants.HashZero;
  record.participant = buildParticipantMarker(profile);
  record.sessionName = trim(session.sessionName) || session.sessionSlug;
  record.sessionSlug = session.sessionSlug;
  record.sessionId = session.sessionId;
  // What the id always was: a hash of the content. A session with random ids
  // gives the statement an id of its own and keeps that hash beside it, so its
  // Worker can still tell a repeated statement.
  const contentHash = generateQuestionId(type, text, optionList, record.singleSelect === true, credits);
  if (!usesRandomQuestionIds(sessionConfig)) {
    record.id = contentHash;
    return { ok: true, id: record.id, record };
  }
  record.id = newQuestionId();
  record.contentHash = contentHash;
  return { ok: true, id: record.id, record, contentHash };
};
