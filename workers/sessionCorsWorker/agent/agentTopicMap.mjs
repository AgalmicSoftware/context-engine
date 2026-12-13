import { safeString, lower, safeJsonParse, stableFingerprint, sanitizeSessionSlug } from './runtimePrimitives.mjs';

export const AGENT_TOPIC_MAP_CACHE_PREFIX = 'telegram:topic-map:v2:';

const TOPIC_MAP_VERSION = 2;
const TOPIC_MAP_VIEWBOX = Object.freeze({ width: 720, height: 420 });
const MIN_TOPIC_MAP_QUESTIONS = 2;
const MIN_TOPIC_MAP_RESPONSES = 2;
const MAX_TOPICS = 8;
const MAX_QUESTIONS_PER_TOPIC = 6;
const TOPIC_MAP_CACHE_SECONDS = 3600;

const STOP_WORDS = new Set([
  'able', 'about', 'after', 'again', 'against', 'agent', 'agents', 'allow', 'also',
  'and', 'answer', 'answers', 'are', 'because', 'before', 'being', 'best',
  'between', 'both', 'can', 'could', 'during', 'each', 'every', 'from',
  'group', 'groups', 'have', 'into', 'more', 'most', 'need', 'people',
  'question', 'questions', 'response', 'responses', 'session', 'should',
  'than', 'that', 'the', 'their', 'there', 'these', 'this', 'through',
  'user', 'users', 'want', 'what', 'when', 'where', 'which', 'while', 'with',
  'would', 'your',
]);

const LOW_SIGNAL_TOPIC_TAGS = new Set([
  'agree', 'unsure', 'disagree', 'agree-unsure-disagree', 'binary', 'freeform',
  'rating', 'demo', 'addresses', 'general', 'question', 'questions', 'response', 'responses',
  'session', 'sessions', 'telegram', 'user', 'users',
]);

const CONTENT_TOPIC_RULES = Object.freeze([
  {
    topicId: 'event-experience',
    label: 'Event Experience',
    terms: ['edge city', 'shared meal', 'shared meals', 'meals', 'formal talk', 'formal talks', 'live event', 'live events', 'during live events'],
  },
  {
    topicId: 'participant-agency',
    label: 'Participant Agency',
    terms: ['participants should be able', 'add questions', 'participant questions', 'approve every submission', 'user approval', 'users should approve'],
  },
  {
    topicId: 'agent-workflows',
    label: 'Agent Workflows',
    terms: ['ai agents', 'agent draft', 'agents should draft', 'draft responses', 'agent actions', 'agent help'],
  },
  {
    topicId: 'privacy-control',
    label: 'Privacy And Control',
    terms: ['hide individual', 'wallet addresses', 'raw responses', 'private', 'privacy', 'admin', 'admins', 'control whether', 'anonymized groups', 'avoid blockchain', 'blockchain writes', 'telegram-only sessions'],
  },
  {
    topicId: 'results-interpretation',
    label: 'Results And Groups',
    terms: ['result summaries', 'results should', 'inside telegram', 'web client', 'group summaries', 'group differences', 'country and role', 'role filters', 'filters', 'interpreting group', 'ai group summaries', 'summaries'],
  },
  {
    topicId: 'mobile-ux',
    label: 'Mobile UX',
    terms: ['fast onboarding', 'onboarding', 'controls are simplified', 'microphone', 'mobile', 'interface'],
  },
]);

function kvKeySafePart(value = '') {
  const text = safeString(value);
  if (!text) return 'default';
  const safe = text.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48);
  return `${safe || 'ref'}_${stableFingerprint(text)}`;
}

function questionId(question = {}) {
  return safeString(question.questionId || question.id || question.key);
}

function questionText(question = {}) {
  return safeString(question.questionText || question.prompt || question.title || question.text || question.question);
}

function normalizeTags(input = []) {
  const source = Array.isArray(input) ? input : safeString(input).split(/[\n,;|]+/);
  const tags = source
    .map((tag) => lower(tag).normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, ''))
    .filter((tag) => tag && tag.length >= 2 && tag.length <= 48);
  return Array.from(new Set(tags)).slice(0, 8);
}

function titleCaseTag(tag = '') {
  const replacements = new Map([
    ['ai', 'AI'],
    ['tg', 'Telegram'],
    ['ux', 'UX'],
    ['sbt', 'SBT'],
  ]);
  return safeString(tag)
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((part) => replacements.get(part.toLowerCase()) || `${part.slice(0, 1).toUpperCase()}${part.slice(1).toLowerCase()}`)
    .join(' ');
}

function tagIsMeaningful(tag = '') {
  const value = lower(tag);
  return value && !LOW_SIGNAL_TOPIC_TAGS.has(value) && !STOP_WORDS.has(value);
}

function inferKeywordTags(question = {}, session = {}) {
  const text = questionText(question);
  const counts = new Map();
  for (const word of lower(text).normalize('NFC').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean)) {
    if (word.length < 4 || STOP_WORDS.has(word)) continue;
    if (LOW_SIGNAL_TOPIC_TAGS.has(word)) continue;
    counts.set(word, (counts.get(word) || 0) + 1);
  }
  return Array.from(counts.entries())
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, 3)
    .map(([word]) => word);
}

function contentRuleScore(text = '', rule = {}) {
  const haystack = lower(text);
  let score = 0;
  for (const term of rule.terms || []) {
    const needle = lower(term);
    if (!needle) continue;
    if (haystack.includes(needle)) score += needle.includes(' ') ? 4 : 2;
  }
  return score;
}

function semanticTopicForQuestion(question = {}) {
  const text = questionText(question);
  const matches = CONTENT_TOPIC_RULES
    .map((rule) => ({ ...rule, score: contentRuleScore(text, rule) }))
    .filter((rule) => rule.score > 0)
    .sort((left, right) => right.score - left.score || left.label.localeCompare(right.label));
  return matches[0] || null;
}

function topicForQuestion(question = {}, session = {}) {
  // Public projections also carry inferred search tags. Only author labels
  // override a content rule. Keep the original Unicode display text.
  const authored = question.authoredTags ?? question.tags ?? question.questionTags ?? [];
  for (const raw of Array.isArray(authored) ? authored : safeString(authored).split(/[\n,;|]+/)) {
    const [topicId] = normalizeTags([raw]);
    if (!tagIsMeaningful(topicId)) continue;
    const label = safeString(raw).normalize('NFC');
    return { topicId, label: label === topicId ? titleCaseTag(topicId) : label, source: 'question_tag' };
  }
  const semantic = semanticTopicForQuestion(question);
  if (semantic) {
    return {
      topicId: semantic.topicId,
      label: semantic.label,
      source: 'semantic_question_content',
    };
  }
  const generated = normalizeTags(question.generatedTags ?? question.tags).find(tagIsMeaningful);
  if (generated) return { topicId: generated, label: titleCaseTag(generated), source: 'inferred_tag' };
  const inferred = inferKeywordTags(question, session);
  const topicId = inferred[0] || 'discussion';
  return {
    topicId,
    label: inferred[0] ? titleCaseTag(inferred[0]) : 'Discussion',
    source: inferred[0] ? 'semantic_keyword_fallback' : 'fallback',
  };
}

function recordsByQuestion(records = []) {
  const byQuestion = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    const qid = safeString(record.questionId);
    if (!qid) continue;
    if (!byQuestion.has(qid)) {
      byQuestion.set(qid, {
        responseCount: 0,
        participants: new Set(),
        latestCreatedAt: '',
      });
    }
    const item = byQuestion.get(qid);
    item.responseCount += 1;
    if (record.telegramUserId) item.participants.add(safeString(record.telegramUserId));
    const createdAt = safeString(record.createdAt);
    if (createdAt && createdAt > item.latestCreatedAt) item.latestCreatedAt = createdAt;
  }
  return byQuestion;
}

function topicLayout(topics = []) {
  const slots = [
    [360, 210],
    [205, 165],
    [515, 165],
    [235, 305],
    [485, 305],
    [130, 255],
    [590, 255],
    [360, 98],
  ];
  const maxScore = Math.max(...topics.map((topic) => Number(topic.score || 0)), 1);
  return topics.map((topic, index) => {
    const [x, y] = slots[index % slots.length];
    const normalized = Math.sqrt(Math.max(1, Number(topic.score || 0)) / maxScore);
    const radius = Math.round(54 + normalized * 48);
    return { ...topic, x, y, r: radius };
  });
}

function questionBubbleLayout(topic = {}) {
  const questions = Array.isArray(topic.questions) ? topic.questions : [];
  const count = Math.min(MAX_QUESTIONS_PER_TOPIC, questions.length);
  return questions.slice(0, MAX_QUESTIONS_PER_TOPIC).map((question, index) => {
    const angle = -Math.PI / 2 + ((index + 0.25) * Math.PI * 2) / Math.max(1, count);
    const distance = Math.max(18, Number(topic.r || 60) * 0.58);
    const size = Math.max(7, Math.min(16, 7 + Math.round(Math.sqrt(Number(question.responseCount || 0)) * 3)));
    return {
      ...question,
      label: question.label || `Q${index + 1}`,
      x: Math.round(Number(topic.x || 0) + Math.cos(angle) * distance),
      y: Math.round(Number(topic.y || 0) + Math.sin(angle) * distance),
      r: size,
    };
  });
}

export function buildAgentTopicMapSignature({
  questions = [],
  records = [],
} = {}) {
  const questionParts = (Array.isArray(questions) ? questions : [])
    .map((question) => ({
      questionId: questionId(question),
      prompt: questionText(question),
      tags: normalizeTags(question.tags || question.questionTags || question.generatedTags),
      authoredTags: question.authoredTags ?? question.tags ?? question.questionTags ?? [],
      type: safeString(question.questionType || question.type || question.controlType),
    }))
    .filter((question) => question.questionId || question.prompt)
    .sort((left, right) => (left.questionId || left.prompt).localeCompare(right.questionId || right.prompt));
  const responseParts = Array.from(recordsByQuestion(records).entries())
    .map(([qid, item]) => ({
      questionId: qid,
      responseCount: item.responseCount,
      participants: [...item.participants].sort(),
      latestCreatedAt: item.latestCreatedAt,
    }))
    .sort((left, right) => left.questionId.localeCompare(right.questionId));
  const participantIds = new Set((Array.isArray(records) ? records : []).map((record) => safeString(record.telegramUserId)).filter(Boolean));
  return {
    questionCount: questionParts.length,
    responseCount: responseParts.reduce((sum, item) => sum + item.responseCount, 0),
    participantCount: participantIds.size,
    answeredQuestionCount: responseParts.filter((item) => item.responseCount > 0).length,
    questionFingerprint: stableFingerprint({ classifier: 4, questions: questionParts }),
    responseFingerprint: stableFingerprint({
      rows: responseParts,
      revisions: (Array.isArray(records) ? records : []).map(record =>
        stableFingerprint([record.questionId, record.telegramUserId, record.requestId, record.answerRevision, record.createdAt])).sort(),
    }),
  };
}

export function buildAgentTopicMap({
  session = {},
  questions = [],
  records = [],
  demo = false,
  generatedAt = new Date().toISOString(),
  cache = null,
} = {}) {
  const signature = buildAgentTopicMapSignature({ questions, records });
  const byQuestion = recordsByQuestion(records);
  const topicBuckets = new Map();
  const renderableParticipants = new Set();
  const orderedQuestions = (Array.isArray(questions) ? questions : [])
    .map((question) => {
      const qid = questionId(question);
      const stats = byQuestion.get(qid);
      const topic = topicForQuestion(question, session);
      return {
        questionId: qid,
        prompt: questionText(question),
        tags: normalizeTags(question.tags || question.questionTags || question.generatedTags),
        topic,
        responseCount: Number(stats?.responseCount || 0),
        participantCount: Number(stats?.participants?.size || 0),
      };
    })
    .filter((question) => question.questionId && question.prompt && question.responseCount > 0);
  const renderableResponseCount = orderedQuestions.reduce((sum, question) => sum + question.responseCount, 0);

  orderedQuestions.forEach((question, index) => {
    const topicId = safeString(question.topic?.topicId) || 'discussion';
    if (!topicBuckets.has(topicId)) {
      topicBuckets.set(topicId, {
        topicId,
        label: safeString(question.topic?.label) || titleCaseTag(topicId),
        source: safeString(question.topic?.source),
        questionCount: 0,
        responseCount: 0,
        participants: new Set(),
        questions: [],
        firstIndex: index,
      });
    }
    const bucket = topicBuckets.get(topicId);
    bucket.questionCount += 1;
    bucket.responseCount += question.responseCount;
    const stats = byQuestion.get(question.questionId);
    if (stats?.participants) {
      stats.participants.forEach((participantId) => {
        bucket.participants.add(participantId);
        renderableParticipants.add(participantId);
      });
    }
    bucket.questions.push({
      questionId: question.questionId,
      label: `Q${index + 1}`,
      prompt: question.prompt,
      responseCount: question.responseCount,
      participantCount: question.participantCount,
      topicSource: safeString(question.topic?.source),
      tags: question.tags,
    });
  });

  const topics = topicLayout(Array.from(topicBuckets.values())
    .map((topic) => ({
      topicId: topic.topicId,
      label: topic.label,
      questionCount: topic.questionCount,
      responseCount: topic.responseCount,
      participantCount: topic.participants.size,
      source: topic.source || 'semantic_question_content',
      score: topic.responseCount + topic.questionCount,
      questions: topic.questions
        .sort((left, right) => right.responseCount - left.responseCount || left.prompt.localeCompare(right.prompt))
        .slice(0, MAX_QUESTIONS_PER_TOPIC),
      overflowQuestionCount: Math.max(0, topic.questions.length - MAX_QUESTIONS_PER_TOPIC),
      firstIndex: topic.firstIndex,
    }))
    .sort((left, right) => right.score - left.score || left.firstIndex - right.firstIndex)
    .slice(0, MAX_TOPICS))
    .map((topic) => ({
      ...topic,
      questions: questionBubbleLayout(topic),
    }));

  const availability = {
    available: demo === true || (orderedQuestions.length >= MIN_TOPIC_MAP_QUESTIONS && renderableResponseCount >= MIN_TOPIC_MAP_RESPONSES && topics.length > 0),
    reason: '',
    minAnsweredQuestions: MIN_TOPIC_MAP_QUESTIONS,
    minResponses: MIN_TOPIC_MAP_RESPONSES,
  };
  if (!availability.available) {
    availability.reason = renderableResponseCount < MIN_TOPIC_MAP_RESPONSES
      ? 'not_enough_responses'
      : 'not_enough_answered_questions';
  }

  return {
    type: 'telegram_topic_map',
    version: TOPIC_MAP_VERSION,
    generatedAt,
    demo: demo === true,
    sessionSlug: sanitizeSessionSlug(session.sessionSlug),
    sessionName: safeString(session.sessionName || session.name || session.sessionSlug),
    viewBox: TOPIC_MAP_VIEWBOX,
    availability,
    counts: {
      questions: signature.questionCount,
      answeredQuestions: orderedQuestions.length,
      responses: renderableResponseCount,
      participants: renderableParticipants.size,
      topics: topics.length,
    },
    topics,
    sourceRevision: signature,
    cache,
  };
}

function topicMapCacheKey(sessionSlug = '', variantKey = 'all') {
  const slug = sanitizeSessionSlug(sessionSlug);
  return `${AGENT_TOPIC_MAP_CACHE_PREFIX}${slug}:${kvKeySafePart(variantKey || 'all')}`;
}

function currentTopicMap(cached, signature, generatedAt) {
  const age = Date.parse(generatedAt) - Date.parse(cached.generatedAt);
  return age >= 0 && age < TOPIC_MAP_CACHE_SECONDS * 1000 &&
    cached.signature?.questionFingerprint === signature.questionFingerprint &&
    cached.signature?.responseFingerprint === signature.responseFingerprint;
}

export async function loadOrBuildAgentTopicMap({
  env = {},
  session = {},
  sessionSlug = '',
  questions = [],
  records = [],
  demo = false,
  variantKey = 'all',
  forceRefresh = false,
  generatedAt = new Date().toISOString(),
} = {}) {
  const slug = sanitizeSessionSlug(sessionSlug || session.sessionSlug);
  const signature = buildAgentTopicMapSignature({ questions, records });
  const kv = env.AGENT_ACTION_KV;
  if (demo === true || !kv?.get || !kv?.put || !slug) {
    return buildAgentTopicMap({
      session: { ...session, sessionSlug: slug },
      questions,
      records,
      demo,
      generatedAt,
      cache: { status: demo ? 'demo' : 'disabled' },
    });
  }

  const key = topicMapCacheKey(slug, variantKey);
  const cachedRecord = safeJsonParse(await kv.get(key).catch(() => null), null);
  if (!forceRefresh && cachedRecord?.topicMap && currentTopicMap(cachedRecord, signature, generatedAt)) {
    return {
      ...cachedRecord.topicMap,
      cache: {
        status: 'hit',
        key,
        generatedAt: cachedRecord.generatedAt || cachedRecord.topicMap.generatedAt || '',
        sourceRevision: cachedRecord.signature || {},
      },
    };
  }

  const topicMap = buildAgentTopicMap({
    session: { ...session, sessionSlug: slug },
    questions,
    records,
    demo: false,
    generatedAt,
    cache: {
      status: cachedRecord?.topicMap ? 'refresh' : 'miss',
      key,
      previousGeneratedAt: cachedRecord?.generatedAt || '',
      sourceRevision: signature,
    },
  });
  if (topicMap.availability.available) {
    await kv.put(key, JSON.stringify({
      type: 'telegram_topic_map_cache',
      version: TOPIC_MAP_VERSION,
      sessionSlug: slug,
      variantKey: safeString(variantKey || 'all'),
      generatedAt,
      signature,
      topicMap: {
        ...topicMap,
        cache: null,
      },
    }), { expirationTtl: TOPIC_MAP_CACHE_SECONDS }).catch(() => {});
  }
  return topicMap;
}
