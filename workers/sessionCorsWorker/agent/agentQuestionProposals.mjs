import { normalizeQuestionType as canonicalQuestionType, questionSelectionLimit } from './agentAnswerSchema.mjs';
import { DEFAULT_RATING_SCALE, normalizeRatingScale as normalizeQuestionRatingScale, ratingStepFor } from '../../../shared/questions/ratingScale.mjs';
import { validateQuadraticQuestion } from '../../../shared/questions/quadraticAllocation.mjs';
import { sessionContextPlainText } from '../../../shared/sessionContext.mjs';
import {
  safeString,
  lower,
  nowIso,
  safeJsonParse,
  sanitizeSessionSlug,
} from './runtimePrimitives.mjs';
import { readKvRecords } from './kvReadHelpers.mjs';
import { buildOpaqueActionId } from './opaqueActions.mjs';
import { assertNoSecretShape } from './redaction.mjs';
import { buildAgentActivityMetadata } from './agentActivity.mjs';

const PROPOSED_QUESTION_KV_PREFIX = 'telegram:proposed-question:';
const PROPOSED_QUESTION_ID_PREFIX = 'ceq_';
const DEFAULT_PROPOSED_QUESTION_TTL_SECONDS = 90 * 24 * 60 * 60;
const MAX_QUESTION_TAGS = 10;
const MAX_QUESTION_TAG_LENGTH = 48;
const MAX_QUESTION_GEO_REFS = 10;
const MAX_QUESTION_GEO_ID_LENGTH = 96;
const MAX_QUESTION_GEO_LABEL_LENGTH = 160;
const TAG_STOP_WORDS = new Set([
  'about',
  'after',
  'again',
  'agree',
  'answer',
  'before',
  'better',
  'could',
  'from',
  'have',
  'into',
  'question',
  'session',
  'should',
  'that',
  'their',
  'there',
  'this',
  'what',
  'when',
  'where',
  'which',
  'with',
  'would',
  'your',
]);
const TAG_RULES = Object.freeze([
  ['ai', /\b(ai|artificial intelligence|llm|model|agent|agents|openclaw)\b/i],
  ['governance', /\b(governance|vote|voting|policy|decision|proposal|consensus)\b/i],
  ['food', /\b(food|pizza|meal|lunch|dinner|restaurant|snack|coffee)\b/i],
  ['work', /\b(work|office|workplace|team|company|job)\b/i],
  ['event', /\b(event|session|talk|workshop|conference|edge city|attended)\b/i],
  ['risk', /\b(risk|safety|safe|unsafe|concern|harm|danger)\b/i],
  ['preference', /\b(prefer|preference|favorite|favourite|like|choice|choose)\b/i],
  ['community', /\b(community|group|tribe|participants|people|members)\b/i],
  ['location', /\b(country|city|local|citizen|resident|live in|location)\b/i],
  ['funding', /\b(fund|funding|invest|investor|budget|grant|money|capital)\b/i],
]);

const normalizeQuestionType = type => canonicalQuestionType({ type });

function normalizePrompt(value = '') {
  return safeString(value).replace(/\s+/g, ' ').slice(0, 1000);
}

export function normalizeQuestionTag(value = '') {
  return safeString(value)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .normalize('NFC')
    .replace(/[^\p{L}\p{M}\p{N}:]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_QUESTION_TAG_LENGTH);
}

export function questionTagLabels(value = []) {
  const source = Array.isArray(value)
    ? value
    : safeString(value).split(/[\n,;|#]+/);
  const seen = new Set();
  const tags = [];
  source.forEach((entry) => {
    const raw = entry && typeof entry === 'object' && !Array.isArray(entry)
      ? firstString(entry.tag, entry.tagId, entry.id, entry.label, entry.name)
      : entry;
    const tag = normalizeQuestionTag(raw);
    if (!tag || seen.has(tag)) return;
    seen.add(tag);
    tags.push(safeString(raw).normalize('NFC').slice(0, MAX_QUESTION_TAG_LENGTH));
  });
  return tags.slice(0, MAX_QUESTION_TAGS);
}

export function normalizeQuestionTags(value = []) {
  return questionTagLabels(value).map(normalizeQuestionTag);
}

function firstString(...values) {
  return values.find((value) => safeString(value) !== '');
}

// Text or a stored { title, paragraphs, links } context, as one line of text.
export function normalizeSessionContext(value = '') {
  return safeString(sessionContextPlainText(value)).replace(/\s+/g, ' ').slice(0, 1200);
}

export function sessionContextFromPolicySession(session = {}) {
  const metadata = session?.metadata && typeof session.metadata === 'object' && !Array.isArray(session.metadata)
    ? session.metadata
    : {};
  return [
    session.sessionContext,
    session.context,
    session.description,
    session.purpose,
    session.topic,
    metadata.sessionContext,
    metadata.context,
    metadata.description,
  ].map(normalizeSessionContext).find(Boolean) || '';
}

function addQuestionTags(target, tags = []) {
  normalizeQuestionTags(tags).forEach((tag) => {
    if (!target.includes(tag) && target.length < MAX_QUESTION_TAGS) target.push(tag);
  });
}

function questionSourceTags(question = {}) {
  const metadata = question?.metadata && typeof question.metadata === 'object' && !Array.isArray(question.metadata)
    ? question.metadata
    : {};
  const payload = question?.payload && typeof question.payload === 'object' && !Array.isArray(question.payload)
    ? question.payload
    : {};
  return [
    question.tags,
    question.questionTags,
    question.promptTags,
    question.topicTags,
    metadata.tags,
    metadata.questionTags,
    payload.tags,
    payload.questionTags,
    geoTagsFromRefs(firstString(question.geoId, metadata.geoId, payload.geoId)),
    geoTagsFromRefs(question.geoRefs || question.geoIds || metadata.geoRefs || metadata.geoIds || payload.geoRefs || payload.geoIds),
  ];
}

function sessionSourceTags(session = {}) {
  const metadata = session?.metadata && typeof session.metadata === 'object' && !Array.isArray(session.metadata)
    ? session.metadata
    : {};
  return [
    session.questionTags,
    session.defaultQuestionTags,
    session.defaultTags,
    session.tags,
    metadata.questionTags,
    metadata.defaultQuestionTags,
    metadata.tags,
  ];
}

function keywordTagsFromText(text = '') {
  const raw = safeString(text);
  const tags = [];
  TAG_RULES.forEach(([tag, pattern]) => {
    if (pattern.test(raw)) tags.push(tag);
  });
  raw
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 4 && !TAG_STOP_WORDS.has(token))
    .slice(0, 16)
    .forEach((token) => {
      const tag = normalizeQuestionTag(token);
      if (tag && !tags.includes(tag) && tags.length < 6) tags.push(tag);
    });
  return tags;
}

export function inferQuestionTags({
  question = {},
  prompt = '',
  questionType = '',
  options = [],
  session = {},
  explicitTags = [],
  sessionContext = '',
} = {}) {
  const tags = [];
  addQuestionTags(tags, explicitTags);
  questionSourceTags(question).forEach((source) => addQuestionTags(tags, source));
  sessionSourceTags(session).forEach((source) => addQuestionTags(tags, source));
  const text = [
    prompt,
    question.prompt,
    question.questionText,
    question.title,
    questionType,
    Array.isArray(options) ? options.join(' ') : '',
    sessionContext,
    sessionContextFromPolicySession(session),
    session.sessionName,
    session.sessionSlug,
  ].map(safeString).filter(Boolean).join(' ');
  addQuestionTags(tags, keywordTagsFromText(text));
  return tags.slice(0, MAX_QUESTION_TAGS);
}

function normalizeOptions(value = []) {
  return (Array.isArray(value) ? value : [])
    .map((option) => safeString(option).replace(/\s+/g, ' '))
    .filter(Boolean);
}

function normalizeRatingScale(value = {}) {
  const question = { scale: value };
  const scale = normalizeQuestionRatingScale(question);
  const label = (text) => text.replace(/\s+/g, ' ').slice(0, 120);
  return scale ? {
    min: scale.min, max: scale.max, minLabel: label(scale.minLabel), maxLabel: label(scale.maxLabel), step: ratingStepFor(question),
  } : null;
}

function normalizeReferenceUrl(value = '') {
  const text = safeString(value).slice(0, 2000);
  if (!text) return '';
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return url.toString();
  } catch {
    return '';
  }
}

export function normalizeQuestionReferences(value = []) {
  const source = Array.isArray(value) ? value : (value ? [value] : []);
  const seen = new Set();
  const references = [];
  source.forEach((entry) => {
    const raw = entry && typeof entry === 'object' && !Array.isArray(entry)
      ? entry
      : { type: 'url', url: entry };
    const type = lower(raw.type || 'url').replace(/[^a-z0-9_-]+/g, '_').slice(0, 32) || 'url';
    const url = type === 'url' ? normalizeReferenceUrl(raw.url || raw.href || raw.value) : '';
    if (type === 'url' && !url) return;
    const key = `${type}:${url}`;
    if (seen.has(key)) return;
    seen.add(key);
    const reference = { type };
    if (url) reference.url = url;
    const title = safeString(raw.title || raw.label || raw.name).replace(/\s+/g, ' ').slice(0, 160);
    if (title) reference.title = title;
    references.push(reference);
  });
  return references.slice(0, 5);
}

export function normalizeGeoId(value = '') {
  return safeString(value)
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9:_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_QUESTION_GEO_ID_LENGTH);
}

export function normalizeQuestionGeoRefs(value = []) {
  const source = Array.isArray(value)
    ? value
    : safeString(value).split(/[\n,;|]+/);
  const seen = new Set();
  const refs = [];
  source.forEach((entry) => {
    const raw = entry && typeof entry === 'object' && !Array.isArray(entry)
      ? entry
      : { geoId: entry };
    const geoId = normalizeGeoId(firstString(raw.geoId, raw.id, raw.nodeId, raw.value));
    if (!geoId || seen.has(geoId)) return;
    seen.add(geoId);
    const ref = { geoId };
    const label = safeString(raw.label || raw.title || raw.name).replace(/\s+/g, ' ').slice(0, MAX_QUESTION_GEO_LABEL_LENGTH);
    if (label) ref.label = label;
    const url = normalizeReferenceUrl(raw.url || raw.href);
    if (url) ref.url = url;
    refs.push(ref);
  });
  return refs.slice(0, MAX_QUESTION_GEO_REFS);
}

export function geoTagsFromRefs(value = []) {
  return normalizeQuestionGeoRefs(value).map((ref) => `geo:${normalizeQuestionTag(ref.geoId)}`).filter(Boolean);
}

function proposedQuestionPrefix(sessionSlug = '') {
  const slug = sanitizeSessionSlug(sessionSlug);
  return slug ? `${PROPOSED_QUESTION_KV_PREFIX}${slug}:` : '';
}

function normalizeProposedQuestionId(value = '') {
  // Validate, never sanitize: stripping characters would alias a malformed id
  // (e.g. "ceq_abc!") onto a different record's key ("ceq_abc").
  const id = safeString(value);
  if (!id.startsWith(PROPOSED_QUESTION_ID_PREFIX) || id.length > 96) return '';
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : '';
}

function proposedQuestionKey(sessionSlug = '', questionId = '') {
  const prefix = proposedQuestionPrefix(sessionSlug);
  const id = normalizeProposedQuestionId(questionId);
  return prefix && id ? `${prefix}${id}` : '';
}

async function readProposedQuestionMetadata(env = {}, key = '') {
  const kv = env?.AGENT_ACTION_KV;
  if (!key || !kv || typeof kv.list !== 'function') return null;
  const listed = await kv.list({ prefix: key, limit: 1 });
  const entry = (Array.isArray(listed?.keys) ? listed.keys : [])
    .find((item) => safeString(item?.name || item) === key);
  const metadata = entry && typeof entry === 'object' && !Array.isArray(entry)
    ? entry.metadata
    : null;
  return metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : null;
}

function questionIdFromPrompt({
  sessionSlug = '',
  prompt = '',
  questionType = '',
  options = [],
  voiceCredits = 99,
  telegramUserId = '',
  chatId = '',
} = {}) {
  const seed = [
    'telegram_question_proposal',
    sanitizeSessionSlug(sessionSlug),
    normalizeQuestionType(questionType),
    safeString(telegramUserId),
    safeString(chatId),
    normalizePrompt(prompt),
    ...(questionType === 'quadratic' ? [JSON.stringify(options), String(voiceCredits)] : []),
  ].join('|');
  return `${PROPOSED_QUESTION_ID_PREFIX}${buildOpaqueActionId(seed).replace(/^ceab_/, '')}`;
}

// What an answer to a proposal means. Its id leaves part of this out, so a
// re-post must not swap it under answers already given.
function proposedAnswerSchema(record = {}) {
  const type = normalizeQuestionType(record.questionType);
  return JSON.stringify({
    type,
    options: type === 'multichoice' || type === 'quadratic' ? record.options ?? [] : [],
    maxSelections: type === 'multichoice' ? questionSelectionLimit(record) : null,
    ratingScale: type === 'rating' ? record.ratingScale || normalizeRatingScale(DEFAULT_RATING_SCALE) : null,
    voiceCredits: type === 'quadratic' ? record.voiceCredits ?? 99 : null,
  });
}

function proposedRecordToQuestion(record = {}) {
  const questionId = safeString(record.questionId);
  const prompt = normalizePrompt(record.prompt || record.questionText);
  if (!questionId || !prompt) return null;
  const questionType = normalizeQuestionType(record.questionType);
  const tags = normalizeQuestionTags(record.tags);
  const references = normalizeQuestionReferences(record.references);
  const geoRefs = normalizeQuestionGeoRefs(record.geoRefs || record.geoIds || record.geoId);
  const question = {
    questionId,
    id: questionId,
    questionType,
    prompt,
    questionText: prompt,
    sessionSlug: sanitizeSessionSlug(record.sessionSlug),
    source: 'telegram_question_proposal',
    visibility: 'public',
    canAnswer: true,
    proposed: true,
    createdAt: safeString(record.createdAt) || null,
  };
  const options = questionType === 'quadratic' && Array.isArray(record.options) ? record.options : normalizeOptions(record.options);
  if (options.length) question.options = options;
  if (questionType === 'multichoice') {
    const limit = questionSelectionLimit(record);
    if (limit === 1) question.singleSelect = true;
    else if (limit) question.maxSelections = limit;
  }
  if (questionType === 'quadratic') question.voiceCredits = record.voiceCredits ?? 99;
  if (questionType === 'rating') {
    const ratingScale = normalizeRatingScale(record.ratingScale || record.rating_scale);
    if (ratingScale) question.ratingScale = ratingScale;
  }
  if (tags.length) question.tags = tags;
  if (Array.isArray(record.authoredTags)) question.authoredTags = questionTagLabels(record.authoredTags);
  if (references.length) question.references = references;
  if (geoRefs.length) question.geoRefs = geoRefs;
  return question;
}

function questionTextValueIsString(value) {
  if (value === undefined || value === null) return true;
  return typeof value === 'string';
}

function questionTagsShapeIsValid(value) {
  if (value === undefined) return true;
  if (value === null) return false;
  return Array.isArray(value) || typeof value === 'string';
}

function proposedRecordMalformedReason(record = {}) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return 'record_not_object';
  let questionId = '';
  try {
    questionId = safeString(record.questionId);
  } catch {
    return 'question_id_invalid';
  }
  if (!questionId) return 'question_id_missing';
  const promptValue = record.prompt ?? record.questionText;
  if (!questionTextValueIsString(promptValue)) return 'question_prompt_invalid';
  let prompt = '';
  try {
    prompt = normalizePrompt(promptValue);
  } catch {
    return 'question_prompt_invalid';
  }
  if (!prompt) return 'question_prompt_missing';
  if (!questionTagsShapeIsValid(record.tags)) return 'question_tags_invalid';
  return '';
}

// Planning and saving must agree about every field that determines a valid answer.
export function proposedBallot({ questionType, options, ratingScale, voiceCredits = 99, singleSelect, maxSelections }) {
  const type = normalizeQuestionType(questionType);
  const normalizedOptions = type === 'quadratic' && Array.isArray(options) ? options.map((option) => typeof option === 'string' ? option.trim() : option) : normalizeOptions(options);
  const limit = type === 'multichoice' ? questionSelectionLimit({ questionType, singleSelect, maxSelections }) : null;
  if (type === 'multichoice') {
    if (normalizedOptions.length < 2 || normalizedOptions.length > 12 || normalizedOptions.some(option => option.length > 120) ||
        new Set(normalizedOptions.map(lower)).size !== normalizedOptions.length) {
      return { ok: false, reason: 'question_options_invalid' };
    }
    if (maxSelections != null && (!limit || limit > normalizedOptions.length)) {
      return { ok: false, reason: 'question_selection_limit_invalid' };
    }
  }
  if (type === 'quadratic') {
    const reason = validateQuadraticQuestion({ options: normalizedOptions, voiceCredits });
    if (reason) return { ok: false, reason };
  }
  const normalizedRatingScale = type === 'rating'
    ? normalizeRatingScale(ratingScale)
    : null;
  return { ok: true, fields: {
    questionType: type,
    options: normalizedOptions,
    ...(type === 'quadratic' ? { voiceCredits } : {}),
    ...(normalizedRatingScale ? { ratingScale: normalizedRatingScale } : {}),
    ...(limit === 1 ? { singleSelect: true } : {}),
    ...(limit > 1 ? { maxSelections: limit } : {}),
  } };
}

export async function persistAgentProposedQuestion({
  env = {},
  normalized = {},
  sessionSlug = '',
  prompt = '',
  questionType = 'freeform',
  options = [],
  ratingScale = null,
  voiceCredits = 99,
  tags = [],
  authoredTags = tags,
  references = [],
  geoRefs = [],
  singleSelect = false,
  maxSelections = null,
  sessionContext = '',
  metadata = null,
  createdAt = null,
  ttlSeconds = DEFAULT_PROPOSED_QUESTION_TTL_SECONDS,
} = {}) {
  const slug = sanitizeSessionSlug(sessionSlug);
  const promptText = normalizePrompt(prompt);
  const ballot = proposedBallot({ questionType, options, ratingScale, voiceCredits, singleSelect, maxSelections });
  if (!ballot.ok) return ballot;
  const { options: normalizedOptions, questionType: type } = ballot.fields;
  const normalizedReferences = normalizeQuestionReferences(references);
  const normalizedGeoRefs = normalizeQuestionGeoRefs(geoRefs);
  const normalizedSessionContext = normalizeSessionContext(sessionContext);
  const explicitTagList = normalizeQuestionTags([
    ...geoTagsFromRefs(normalizedGeoRefs),
    ...(Array.isArray(tags) ? tags : normalizeQuestionTags(tags)),
  ]);
  const normalizedTags = explicitTagList.length
    ? explicitTagList
    : inferQuestionTags({
      prompt: promptText,
      questionType: type,
      options: normalizedOptions,
      sessionContext: normalizedSessionContext,
    });
  const prefix = proposedQuestionPrefix(slug);
  if (!slug) return { ok: false, reason: 'session_slug_missing' };
  if (!promptText) return { ok: false, reason: 'question_prompt_missing' };
  if (!prefix || !env?.AGENT_ACTION_KV || typeof env.AGENT_ACTION_KV.get !== 'function' || typeof env.AGENT_ACTION_KV.put !== 'function') {
    return { ok: false, reason: 'action_kv_unavailable' };
  }
  const telegramUserId = safeString(normalized.user?.telegramUserId || normalized.telegramUserId);
  const chatId = safeString(normalized.chat?.chatId || normalized.chatId);
  const questionId = questionIdFromPrompt({
    sessionSlug: slug,
    prompt: promptText,
    questionType: type,
    options: normalizedOptions,
    voiceCredits,
    telegramUserId,
    chatId,
  });
  const record = {
    version: 1,
    questionId,
    sessionSlug: slug,
    prompt: promptText,
    ...ballot.fields,
    tags: normalizedTags,
    authoredTags: questionTagLabels(authoredTags),
    references: normalizedReferences,
    geoRefs: normalizedGeoRefs,
    sessionContext: normalizedSessionContext || null,
    source: 'telegram_question_proposal',
    status: 'active',
    createdByTelegramUserId: telegramUserId || null,
    createdFromChatId: chatId || null,
    createdAt: nowIso(createdAt),
  };
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    record.actionMetadata = { ...metadata };
  }
  const key = `${prefix}${questionId}`;
  const stored = await env.AGENT_ACTION_KV.get(key);
  if (stored != null) {
    // A re-post leaves the stored question as it is: an archived one stays
    // archived, and one with another answer schema is refused.
    const existing = safeJsonParse(stored, null);
    const sameSchema = !!existing && typeof existing === 'object' && !Array.isArray(existing) &&
      proposedAnswerSchema(existing) === proposedAnswerSchema(record);
    if (!sameSchema) return { ok: false, reason: 'question_schema_conflict', questionId };
    if (lower(existing.status) !== 'active') return { ok: false, reason: 'question_archived', questionId };
    return { ok: true, questionId, question: proposedRecordToQuestion(existing), record: existing };
  }
  assertNoSecretShape(record, "Agent proposed questions must not serialize secrets.");
  const activityMetadata = buildAgentActivityMetadata({
    type: 'proposed_question',
    status: record.status,
    createdAt: record.createdAt,
    pendingAction: '',
    sessionSlug: record.sessionSlug,
    questionId: record.questionId,
    telegramUserId: record.createdByTelegramUserId,
  });
  await env.AGENT_ACTION_KV.put(key, JSON.stringify(record), {
    expirationTtl: ttlSeconds,
    metadata: activityMetadata,
  });
  return { ok: true, questionId, question: proposedRecordToQuestion(record), record };
}

export async function archiveAgentProposedQuestion({
  env = {},
  sessionSlug = '',
  questionId = '',
  now = null,
} = {}) {
  const id = normalizeProposedQuestionId(questionId);
  if (!id) return { ok: true, result: 'not_proposed' };
  const key = proposedQuestionKey(sessionSlug, id);
  const kv = env?.AGENT_ACTION_KV;
  if (!key || !kv || typeof kv.get !== 'function' || typeof kv.put !== 'function') {
    throw new Error('proposed_question_storage_unavailable');
  }
  const existingText = await kv.get(key);
  if (!existingText) return { ok: true, result: 'not_found' };
  const existing = safeJsonParse(existingText, null);
  if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
    throw new Error('proposed_question_record_invalid');
  }
  const record = {
    ...existing,
    status: 'archived',
    archivedAt: lower(existing.status) === 'archived' && safeString(existing.archivedAt)
      ? safeString(existing.archivedAt)
      : nowIso(now),
    archivedBy: 'service',
  };
  assertNoSecretShape(record, "Agent proposed questions must not serialize secrets.");
  const existingMetadata = await readProposedQuestionMetadata(env, key);
  const metadata = existingMetadata
    ? { ...existingMetadata, s: 'archived' }
    : buildAgentActivityMetadata({
      type: 'proposed_question',
      status: record.status,
      createdAt: record.createdAt,
      pendingAction: '',
      sessionSlug: record.sessionSlug,
      questionId: record.questionId,
      telegramUserId: record.createdByTelegramUserId,
    });
  assertNoSecretShape(metadata, "Agent proposed question metadata must not serialize secrets.");
  await kv.put(key, JSON.stringify(record), {
    expirationTtl: DEFAULT_PROPOSED_QUESTION_TTL_SECONDS,
    metadata,
  });
  return { ok: true, result: 'archived' };
}

export async function deleteAgentProposedQuestion({
  env = {},
  sessionSlug = '',
  questionId = '',
} = {}) {
  const id = normalizeProposedQuestionId(questionId);
  if (!id) return { ok: true, result: 'not_proposed' };
  const key = proposedQuestionKey(sessionSlug, id);
  const kv = env?.AGENT_ACTION_KV;
  if (!key || !kv || typeof kv.get !== 'function' || typeof kv.delete !== 'function') {
    throw new Error('proposed_question_storage_unavailable');
  }
  const existingText = await kv.get(key);
  if (!existingText) return { ok: true, result: 'not_found' };
  await kv.delete(key);
  return { ok: true, result: 'deleted' };
}

async function* listedProposals(env, names) {
  const kv = env.AGENT_ACTION_KV;
  if (names.length > 1 && env.AGENT_SERVICES?.questionReader) {
    yield* readKvRecords(kv, names, raw => ({ parsed: safeJsonParse(raw, null) }));
    return;
  }
  for (const name of names) yield { parsed: safeJsonParse(await kv.get(name), null) };
}

export async function listAgentProposedQuestionsForSessionWithSummary(env = {}, sessionSlug = '', requestedIds) {
  if (Array.isArray(requestedIds)) {
    const questions = [];
    for (const id of new Set(requestedIds)) {
      const question = await readAgentProposedQuestion(env, sessionSlug, id);
      if (question) questions.push(question);
    }
    return { questions, skippedMalformed: 0, complete: true };
  }
  const prefix = proposedQuestionPrefix(sessionSlug);
  if (!prefix || !env?.AGENT_ACTION_KV || typeof env.AGENT_ACTION_KV.list !== 'function') {
    return { questions: [], skippedMalformed: 0, complete: true };
  }
  const records = [];
  let skippedMalformed = 0;
  let cursor = '';
  for (let page = 0; page < 20; page += 1) {
    const listed = await env.AGENT_ACTION_KV.list({
      prefix,
      cursor,
      limit: 100,
    });
    const keys = Array.isArray(listed?.keys) ? listed.keys : [];
    const names = keys.map(item => safeString(item?.name)).filter(Boolean);
    for await (const { parsed } of listedProposals(env, names)) {
      try {
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          skippedMalformed += 1;
          continue;
        }
        assertNoSecretShape(parsed, "Agent proposed questions must not serialize secrets.");
        if (parsed.status && lower(parsed.status) !== 'active') continue;
        if (proposedRecordMalformedReason(parsed)) {
          skippedMalformed += 1;
          continue;
        }
        const question = proposedRecordToQuestion(parsed);
        if (question) {
          records.push(question);
        } else {
          skippedMalformed += 1;
        }
      } catch {
        skippedMalformed += 1;
      }
    }
    if (listed?.list_complete !== false || !listed?.cursor) break;
    cursor = listed.cursor;
    if (page === 19) return { questions: records, skippedMalformed, complete: false, reason: 'agent_proposals_capped' };
  }
  return { questions: records, skippedMalformed, complete: true };
}

// One active proposed question by id, as the listing would return it, or null.
export async function readAgentProposedQuestion(env = {}, sessionSlug = '', questionId = '') {
  const key = proposedQuestionKey(sessionSlug, questionId);
  if (!key || typeof env?.AGENT_ACTION_KV?.get !== 'function') return null;
  const parsed = safeJsonParse(await env.AGENT_ACTION_KV.get(key), null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (parsed.status && lower(parsed.status) !== 'active') return null;
  assertNoSecretShape(parsed, "Agent proposed questions must not serialize secrets.");
  return proposedRecordMalformedReason(parsed) ? null : proposedRecordToQuestion(parsed) || null;
}

// How many proposed questions a session holds, from key metadata alone: a
// list call per 1,000 keys and no reads. Archived ones are left out.
export async function countAgentProposedQuestions(env = {}, sessionSlug = '') {
  const prefix = proposedQuestionPrefix(sessionSlug);
  if (!prefix || typeof env?.AGENT_ACTION_KV?.list !== 'function') return 0;
  let count = 0;
  let cursor = '';
  for (let page = 0; page < 5; page += 1) {
    const listed = await env.AGENT_ACTION_KV.list({ prefix, cursor, limit: 1000 });
    for (const item of Array.isArray(listed?.keys) ? listed.keys : []) {
      if (lower(item?.metadata?.s) !== 'archived') count += 1;
    }
    if (listed?.list_complete !== false || !listed?.cursor) break;
    cursor = listed.cursor;
  }
  return count;
}

export async function listAgentProposedQuestionsForSession(env = {}, sessionSlug = '') {
  const summary = await listAgentProposedQuestionsForSessionWithSummary(env, sessionSlug);
  if (summary.complete === false) throw Object.assign(new Error('agent_question_read_incomplete'), { reason: 'agent_question_read_incomplete', status: 503 });
  return summary.questions;
}

export function mergeAgentProposedQuestions(questions = [], proposedQuestions = []) {
  const merged = [];
  const seen = new Set();
  for (const question of [...(Array.isArray(questions) ? questions : []), ...(Array.isArray(proposedQuestions) ? proposedQuestions : [])]) {
    const qid = safeString(question?.questionId || question?.id);
    if (!qid || seen.has(qid)) continue;
    seen.add(qid);
    merged.push(question);
  }
  return merged;
}
