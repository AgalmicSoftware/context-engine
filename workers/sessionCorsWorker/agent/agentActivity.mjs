import { listKvPages, readKvRecords } from './kvReadHelpers.mjs';
import { safeString, sanitizeSessionSlug, kvKeySafePart } from './runtimePrimitives.mjs';
import { assertNoSecretShape, redactSecrets } from './redaction.mjs';

const ANSWER_DRAFT_KV_PREFIX = 'telegram:answer-draft:';
const AGENT_QUESTION_VOTE_DECISION_KV_PREFIX = 'telegram:agent-question-vote-decision:v1:';
export const AGENT_QUESTION_VOTE_RECOMMENDATION_KV_PREFIX = 'telegram:agent-question-vote-recommendation:v1:';
const PROPOSED_QUESTION_KV_PREFIX = 'telegram:proposed-question:';
const LIGHTWEIGHT_GROUP_PROPOSAL_KV_PREFIX = 'telegram:lightweight-group-proposal:';

export function buildAgentActivityMetadata({
  type = '',
  status = '',
  createdAt = '',
  pendingAction = '',
  sessionSlug = '',
  questionId = '',
  telegramUserId = '',
  targetTelegramUserId = '',
  editCount = null,
  originSource = '',
} = {}) {
  const metadata = {
    v: 1,
    t: safeString(type),
    s: safeString(status),
    c: safeString(createdAt),
    p: safeString(pendingAction),
    sg: sanitizeSessionSlug(sessionSlug),
    questionId: safeString(questionId),
  };
  const userId = safeString(telegramUserId);
  const targetUserId = safeString(targetTelegramUserId);
  if (userId) metadata.u = userId;
  if (targetUserId) metadata.tu = targetUserId;
  if (editCount !== null && editCount !== undefined && Number.isFinite(Number(editCount))) {
    metadata.e = Number(editCount);
  }
  const origin = safeString(originSource);
  if (origin) metadata.o = origin.slice(0, 64);
  assertNoSecretShape(metadata, "Agent activity metadata must not serialize secrets.");
  return metadata;
}

function recordFromActivityMetadata(metadata = {}, key = '') {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata) || Number(metadata.v) !== 1) return null;
  const type = safeString(metadata.t);
  const common = {
    key,
    sessionSlug: sanitizeSessionSlug(metadata.sg),
    questionId: safeString(metadata.questionId || metadata.q),
    status: safeString(metadata.s),
    createdAt: safeString(metadata.c),
    selectedAt: safeString(metadata.c),
    telegramUserId: safeString(metadata.u),
  };
  if (!common.sessionSlug || !type || !common.createdAt || !common.telegramUserId) return null;
  if (type === 'group_proposal' && !metadata.tu) return null;
  if (type === 'answer_draft') {
    return {
      ...common,
      answerLabel: '',
      answerValue: '',
      controlType: '',
      editCount: Number(metadata.e || 0),
      originSource: safeString(metadata.o),
    };
  }
  if (type === 'proposed_question') {
    return {
      ...common,
      createdByTelegramUserId: safeString(metadata.u),
      prompt: '',
      questionType: '',
      tags: [],
    };
  }
  if (type === 'group_proposal') {
    return {
      ...common,
      proposedBy: safeString(metadata.u),
      targetTelegramUserId: safeString(metadata.tu),
      message: '',
    };
  }
  return null;
}

function createdAtOf(item = {}) {
  return safeString(item.createdAt || item.updatedAt || item.selectedAt || item.approvedAt);
}

function publicItem(item = {}, {
  includeContent = false,
} = {}) {
  const out = redactSecrets(item);
  if (!includeContent) delete out.content;
  assertNoSecretShape(out, "Agent activity items must not serialize secrets.");
  return out;
}

function draftItem(record = {}, options = {}) {
  return publicItem({
    type: 'answer_draft',
    sessionSlug: sanitizeSessionSlug(record.sessionSlug),
    questionId: safeString(record.questionId),
    createdAt: safeString(record.selectedAt || record.createdAt),
    status: safeString(record.status || 'draft_saved'),
    editCount: Number(record.editCount || 0),
    originSource: safeString(record.originSource || record.origin?.source),
    summary: options.includeContent
      ? `Draft: ${safeString(record.answerLabel).slice(0, 140)}`
      : 'Answer draft saved for review',
    pendingAction: 'review_draft',
    content: {
      answerLabel: safeString(record.answerLabel),
      answerValue: safeString(record.answerValue),
      controlType: safeString(record.controlType),
    },
  }, options);
}

function recommendationItems(record = {}, options = {}) {
  const recommendations = Array.isArray(record.recommendations) ? record.recommendations : [];
  return recommendations.map((recommendation) => publicItem({
    type: 'question_vote_recommendation',
    sessionSlug: sanitizeSessionSlug(record.sessionSlug),
    questionId: safeString(recommendation.questionId),
    createdAt: safeString(record.createdAt),
    status: 'pending_review',
    summary: `Suggested ${safeString(recommendation.suggestedVote || 'vote')} vote`,
    pendingAction: 'approve_or_override_agent_question_votes',
    content: {
      prompt: safeString(recommendation.prompt),
      suggestedVote: safeString(recommendation.suggestedVote),
      reason: safeString(recommendation.reason),
      confidence: recommendation.confidence ?? null,
    },
  }, options));
}

function decisionItems(record = {}, options = {}) {
  const decisions = Array.isArray(record.decisions) ? record.decisions : [];
  return decisions.map((decision) => publicItem({
    type: 'question_vote_decision',
    sessionSlug: sanitizeSessionSlug(record.sessionSlug),
    questionId: safeString(decision.questionId),
    createdAt: safeString(record.createdAt),
    status: decision.applied ? 'applied' : safeString(decision.approvalStatus || 'pending_review'),
    summary: decision.applied
      ? `Applied ${safeString(decision.finalVote || decision.suggestedVote)} vote`
      : `Pending ${safeString(decision.suggestedVote || decision.finalVote || 'vote')} decision`,
    pendingAction: decision.applied ? '' : 'approve_or_override_agent_question_votes',
    content: {
      suggestedVote: safeString(decision.suggestedVote),
      finalVote: safeString(decision.finalVote),
      reason: safeString(decision.reason),
      agentNote: safeString(decision.agentNote),
      humanNote: safeString(decision.humanNote),
    },
  }, options));
}

function proposedQuestionItem(record = {}, options = {}) {
  const prompt = safeString(record.prompt);
  return publicItem({
    type: 'proposed_question',
    sessionSlug: sanitizeSessionSlug(record.sessionSlug),
    questionId: safeString(record.questionId),
    createdAt: safeString(record.createdAt),
    status: safeString(record.status || 'active'),
    summary: prompt ? `Question proposed: ${prompt.slice(0, 140)}` : 'Question proposed for review',
    pendingAction: '',
    content: {
      prompt,
      questionType: safeString(record.questionType),
      tags: Array.isArray(record.tags) ? record.tags.map(safeString).filter(Boolean) : [],
    },
  }, options);
}

function groupProposalItem(record = {}, options = {}) {
  return publicItem({
    type: 'group_proposal',
    sessionSlug: sanitizeSessionSlug(record.sessionSlug),
    createdAt: safeString(record.createdAt),
    status: safeString(record.status || 'pending_user_decision'),
    summary: safeString(record.message) || 'Group membership suggestion',
    pendingAction: 'review_group_proposal',
    content: {
      categoryId: safeString(record.categoryId),
      optionIds: Array.isArray(record.optionIds) ? record.optionIds.map(safeString).filter(Boolean) : [],
      message: safeString(record.message),
    },
  }, options);
}

function mostRecentFirst(a, b) {
  const time = (item) => Date.parse(createdAtOf(item)) || 0;
  return time(b) - time(a) || safeString(a.key).localeCompare(safeString(b.key));
}

// Keys are IDs, not timestamps. Keep only the best legacy rows as each
// batch arrives. Metadata lets us skip other users and defer content reads.
async function listRecentRecords(env, prefix, { includeContent, limit, filter }) {
  const kv = env?.AGENT_ACTION_KV;
  if (!kv?.list || !kv?.get) return [];
  const kept = [];
  const candidates = [];
  const trim = () => {
    kept.sort(mostRecentFirst);
    if (kept.length > limit) kept.length = limit;
  };
  const readMatching = async (keys) => {
    for await (const record of readKvRecords(kv, keys)) {
      if (filter(record)) kept.push(record);
      if (kept.length >= limit + 100) trim();
    }
    trim();
  };
  const hydrate = async () => {
    candidates.sort(mostRecentFirst);
    while (candidates.length) {
      // Recheck actual rows. If a key expired or changed owner, continue
      // with the next candidate instead of returning somebody else's row.
      const batch = candidates.splice(0, limit);
      const keys = batch.filter(row => kept.length < limit || mostRecentFirst(row, kept.at(-1)) < 0)
        .map(row => row.key);
      if (!keys.length) break;
      await readMatching(keys);
    }
    candidates.length = 0;
  };
  for await (const page of listKvPages(kv, prefix)) {
    const legacy = [];
    for (const entry of page) {
      const key = safeString(entry?.name || entry);
      if (!key) continue;
      const record = recordFromActivityMetadata(entry.metadata, key);
      if (!record) legacy.push(key);
      else if (filter(record)) (includeContent ? candidates : kept).push(record);
    }
    await readMatching(legacy);
    if (candidates.length > 1000) await hydrate();
  }
  await hydrate();
  return kept;
}

export async function listAgentActivity({
  env = {},
  telegramUserId = '',
  sessionSlugs = [],
  includeContent = false,
  limit = 50,
} = {}) {
  const userId = safeString(telegramUserId);
  if (!userId) return [];
  const slugs = Array.from(new Set((Array.isArray(sessionSlugs) ? sessionSlugs : [sessionSlugs])
    .map(sanitizeSessionSlug)
    .filter(Boolean)));
  const slugSet = new Set(slugs);
  const options = { includeContent, limit: Math.max(1, Math.min(100, Math.floor(Number(limit) || 50))) };
  const items = [];

  const drafts = await listRecentRecords(env, `${ANSWER_DRAFT_KV_PREFIX}${userId}:`, {
    ...options,
    filter: (record) => (!record.telegramUserId || safeString(record.telegramUserId) === userId)
      && (!slugSet.size || slugSet.has(sanitizeSessionSlug(record.sessionSlug))),
  });
  drafts
    .forEach((record) => items.push(draftItem(record, options)));

  for (const slug of slugs) {
    // Current writers encode subjects; historical records used the raw subject.
    // Exact record identity checks keep either lookup from widening access.
    for (const subjectKey of new Set([kvKeySafePart(userId), userId])) {
      const recommendations = await listRecentRecords(env, `${AGENT_QUESTION_VOTE_RECOMMENDATION_KV_PREFIX}${slug}:${subjectKey}:`, {
        ...options,
        filter: (record) => safeString(record.telegramUserId) === userId && record.recommendations?.length,
      });
      recommendations
        .forEach((record) => items.push(...recommendationItems(record, options)));

      const decisions = await listRecentRecords(env, `${AGENT_QUESTION_VOTE_DECISION_KV_PREFIX}${slug}:${subjectKey}:`, {
        ...options,
        filter: (record) => safeString(record.telegramUserId) === userId && record.decisions?.length,
      });
      decisions
        .forEach((record) => items.push(...decisionItems(record, options)));
    }

    const proposed = await listRecentRecords(env, `${PROPOSED_QUESTION_KV_PREFIX}${slug}:`, {
      ...options,
      filter: (record) => safeString(record.createdByTelegramUserId) === userId,
    });
    proposed
      .forEach((record) => items.push(proposedQuestionItem(record, options)));

    const groupProposals = await listRecentRecords(env, `${LIGHTWEIGHT_GROUP_PROPOSAL_KV_PREFIX}${slug}:`, {
      ...options,
      filter: (record) => [record.proposedBy, record.targetTelegramUserId].map(safeString).includes(userId),
    });
    groupProposals
      .forEach((record) => items.push(groupProposalItem(record, options)));
  }

  return items
    .filter(Boolean)
    .sort(mostRecentFirst)
    .slice(0, options.limit);
}
