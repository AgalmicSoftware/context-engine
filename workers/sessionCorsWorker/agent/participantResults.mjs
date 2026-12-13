import { safeString, lower } from './runtimePrimitives.mjs';
import { safeAnswerString, questionId, shortQuestionId } from './runtimeCore.mjs';
import { normalizeAnswerValue, ratingScaleFor } from '../../../shared/questions/answerValue.mjs';
import { questionPromptById } from './submittedResults.mjs';

export function participantAlias(id = '', index = 0) {
  return `P${index + 1}`;
}

export function answerScore(label = '', value = '', question = {}) {
  const type = lower(question.questionType || question.type || question.controlType);
  if (type !== 'binary' && type !== 'rating') return null;
  const answer = normalizeAnswerValue({ ...question, type }, value === '' || value == null ? label : value);
  if (!answer.ok) return null;
  if (type === 'binary') return { Agree: 1, Disagree: -1, Unsure: 0 }[answer.value];
  const { min, max } = ratingScaleFor(question);
  return 2 * (answer.value - min) / (max - min) - 1;
}

export function averageAnswerScore(records = [], questionLookup = new Map()) {
  const scored = records
    .map((record) => answerScore(record.label, record.value, questionLookup.get(record.questionId)))
    .filter((score) => Number.isFinite(score));
  if (!scored.length) return null;
  return scored.reduce((sum, score) => sum + score, 0) / scored.length;
}

export function countResultVotes(records = [], questionLookup = new Map()) {
  const counts = { agree: 0, disagree: 0, unsure: 0, responded: 0 };
  for (const record of records) {
    const score = answerScore(record.label, record.value, questionLookup.get(record.questionId));
    if (!Number.isFinite(score)) continue;
    if (score > 0.25) counts.agree += 1;
    else if (score < -0.25) counts.disagree += 1;
    else counts.unsure += 1;
    counts.responded += 1;
  }
  return {
    ...counts,
    agreeRate: counts.responded ? Number(((counts.agree * 100) / counts.responded).toFixed(1)) : 0,
    disagreeRate: counts.responded ? Number(((counts.disagree * 100) / counts.responded).toFixed(1)) : 0,
    unsureRate: counts.responded ? Number(((counts.unsure * 100) / counts.responded).toFixed(1)) : 0,
  };
}

export function questionTypeById(questions = []) {
  const map = new Map();
  for (const question of questions) {
    const id = questionId(question);
    if (id) map.set(id, lower(question.questionType || question.type || question.controlType));
  }
  return map;
}

export function qualitativeTextFromResultRecord(record = {}, questionTypeLookup = new Map()) {
  const type = lower(record.questionType || questionTypeLookup.get(record.questionId));
  const text = safeAnswerString(record.text);
  const comments = safeAnswerString(record.comments);
  const parts = [];
  if (type === 'freeform' && text) parts.push(text);
  if (comments) parts.push(comments);
  return parts.join(' ').trim();
}

export function qualitativeResponsesForGroup({
  records = [],
  aliases = new Map(),
  questionIndex = new Map(),
  promptMap = new Map(),
  questionTypeLookup = new Map(),
  limit = 8,
} = {}) {
  const responses = [];
  for (const record of records) {
    const text = qualitativeTextFromResultRecord(record, questionTypeLookup);
    if (!text) continue;
    responses.push({
      participant: aliases.get(record.telegramUserId) || 'Participant',
      questionId: record.questionId,
      questionLabel: questionIndex.get(record.questionId) || 'Q?',
      prompt: promptMap.get(record.questionId) || shortQuestionId(record.questionId),
      text: text.slice(0, 500),
    });
    if (responses.length >= limit) break;
  }
  return responses;
}

export function groupBucketForScore(score = 0) {
  if (score > 0.25) return { bucketId: 'support', theme: 'higher agreement' };
  if (score < -0.25) return { bucketId: 'concern', theme: 'higher disagreement' };
  return { bucketId: 'mixed', theme: 'mixed or unsure' };
}

export function groupThemeForScore(score = 0) {
  if (score > 0.35) return 'higher agreement';
  if (score < -0.35) return 'higher disagreement';
  if (score > 0.08) return 'leaning agreement';
  if (score < -0.08) return 'leaning disagreement';
  return 'mixed or unsure';
}

const bucketAverageScore = (bucket) => bucket.scoredCount ? bucket.scoreTotal / bucket.scoredCount : 0;

function indexRows(records, field) {
  const rows = new Map();
  for (const record of records) {
    const key = record[field];
    if (!rows.has(key)) rows.set(key, []);
    rows.get(key).push(record);
  }
  return rows;
}

export function requestedScoreBuckets({ records = [], byPerson = indexRows(records, 'telegramUserId'), participantIds = [], questionLookup = new Map(), clusterCount = null } = {}) {
  const count = Number(clusterCount);
  if (!Number.isFinite(count) || count <= 0) return null;
  const scored = participantIds
    .map((id) => ({
      id,
      score: averageAnswerScore(byPerson.get(id) || [], questionLookup),
    }))
    .sort((left, right) => (right.score ?? 0) - (left.score ?? 0) || String(left.id).localeCompare(String(right.id)));
  const resolvedCount = Math.max(1, Math.min(6, Math.floor(count), scored.length));
  if (!resolvedCount || !scored.length) return [];
  const buckets = Array.from({ length: resolvedCount }, (_, index) => ({
    bucketId: `cluster-${index + 1}`,
    theme: '',
    participantIds: [],
    scoreTotal: 0,
    scoredCount: 0,
  }));
  scored.forEach((item, index) => {
    const bucketIndex = Math.min(resolvedCount - 1, Math.floor(index * resolvedCount / scored.length));
    const bucket = buckets[bucketIndex];
    bucket.participantIds.push(item.id);
    if (Number.isFinite(item.score)) {
      bucket.scoreTotal += item.score;
      bucket.scoredCount += 1;
    }
  });
  buckets.forEach((bucket) => {
    bucket.theme = groupThemeForScore(bucketAverageScore(bucket));
  });
  return buckets;
}

export function buildParticipantResultGroups({
  records = [],
  participantIds = [],
  aliases = new Map(),
  questionIds = [],
  questionIndex = new Map(),
  promptMap = new Map(),
  questionTypeLookup = new Map(),
  questionLookup = new Map(),
  clusterCount = null,
  byPerson = indexRows(records, 'telegramUserId'),
  groupsOnly = false,
} = {}) {
  const requestedBuckets = requestedScoreBuckets({ byPerson, participantIds, questionLookup, clusterCount });
  const buckets = Array.isArray(requestedBuckets) ? requestedBuckets : (() => {
    const out = new Map();
    for (const id of participantIds) {
      const participantRecords = byPerson.get(id) || [];
      const score = averageAnswerScore(participantRecords, questionLookup);
      const bucket = groupBucketForScore(score);
      if (!out.has(bucket.bucketId)) {
        out.set(bucket.bucketId, {
          bucketId: bucket.bucketId,
          theme: bucket.theme,
          participantIds: [],
          scoreTotal: 0,
          scoredCount: 0,
        });
      }
      const item = out.get(bucket.bucketId);
      item.participantIds.push(id);
      if (Number.isFinite(score)) {
        item.scoreTotal += score;
        item.scoredCount += 1;
      }
    }
    return Array.from(out.values());
  })();

  const bucketByPerson = new Map();
  for (const bucket of buckets) {
    bucket.records = [];
    for (const id of bucket.participantIds) bucketByPerson.set(id, bucket);
  }
  // Preserve the original order of comments, including interleaved people.
  for (const record of records) bucketByPerson.get(record.telegramUserId)?.records.push(record);
  const overall = new Map();
  for (const [id, rows] of indexRows(records, 'questionId')) {
    overall.set(id, { average: averageAnswerScore(rows, questionLookup), votes: countResultVotes(rows, questionLookup) });
  }
  return buckets
    .filter((bucket) => bucket.participantIds.length)
    .sort((left, right) => (
      bucketAverageScore(right) - bucketAverageScore(left) ||
      right.participantIds.length - left.participantIds.length ||
      left.theme.localeCompare(right.theme)
    ))
    .map((bucket, index) => {
      const clusterRecords = bucket.records;
      const byQuestion = indexRows(clusterRecords, 'questionId');
      const qualitativeResponses = groupsOnly ? [] : qualitativeResponsesForGroup({
        records: clusterRecords,
        aliases,
        questionIndex,
        promptMap,
        questionTypeLookup,
      });
      const topStatements = questionIds.map((id, questionNumber) => {
        const clusterQuestionRecords = byQuestion.get(id) || [];
        const clusterAverage = averageAnswerScore(clusterQuestionRecords, questionLookup);
        const totals = overall.get(id);
        return {
          label: questionIndex.get(id) || `Q${questionNumber + 1}`,
          questionId: id,
          questionIndex: questionNumber,
          prompt: promptMap.get(id) || shortQuestionId(id),
          cluster: countResultVotes(clusterQuestionRecords, questionLookup),
          overall: totals?.votes,
          differenceScore: Number(Math.abs(clusterAverage - totals?.average).toFixed(3)),
        };
      })
        .filter((statement) => statement.cluster.responded > 0)
        .sort((left, right) => (
          right.differenceScore - left.differenceScore ||
          right.cluster.responded - left.cluster.responded ||
          left.prompt.localeCompare(right.prompt)
        ))
        .slice(0, 5);
      return {
        groupId: `group-${index + 1}`,
        label: `Group ${index + 1}`,
        theme: bucket.theme,
        size: bucket.participantIds.length,
        aliases: bucket.participantIds.map((id) => aliases.get(id)).filter(Boolean),
        averageScore: Number(bucketAverageScore(bucket).toFixed(3)),
        topStatements,
        qualitativeResponses,
      };
    });
}

export function buildParticipantGraph(records = [], questions = [], options = {}) {
  const questionTypeLookup = questionTypeById(questions);
  const questionLookup = new Map(questions.map((question) => [questionId(question), question]));
  const graphRecords = (Array.isArray(records) ? records : []).map((record) => ({
    ...record,
    questionType: safeString(questionTypeLookup.get(record.questionId) || record.questionType),
  }));
  const questionIds = Array.from(new Set(graphRecords.map((record) => record.questionId).filter(Boolean)));
  const questionIndex = new Map(questionIds.map((id, index) => [id, `Q${index + 1}`]));
  const byPerson = indexRows(graphRecords, 'telegramUserId');
  const participants = Array.from(byPerson.keys()).filter(Boolean);
  const aliases = new Map(participants.map((id, index) => [id, participantAlias(id, index)]));
  const lines = options.groupsOnly ? [] : participants.map((id) => {
    const answered = byPerson.get(id)
      .map((record) => `${questionIndex.get(record.questionId) || 'Q?'}:${record.label}`);
    return `${aliases.get(id)} -> ${answered.join(', ') || 'No answers'}`;
  });
  const promptMap = questionPromptById(questions);
  const legend = options.groupsOnly ? [] : questionIds.slice(0, 5).map((id, index) => `${index + 1}. ${promptMap.get(id) || shortQuestionId(id)}`);
  const imageParticipants = options.groupsOnly ? [] : participants.slice(0, 8).map((id) => ({
    participant: aliases.get(id),
    answers: byPerson.get(id)
      .map((record) => ({
        question: questionIndex.get(record.questionId) || 'Q?',
        label: record.label,
      })),
  }));
  const groups = buildParticipantResultGroups({
    records: graphRecords,
    byPerson,
    groupsOnly: options.groupsOnly,
    participantIds: participants,
    aliases,
    questionIds,
    questionIndex,
    promptMap,
    questionTypeLookup,
    questionLookup,
    clusterCount: options.clusterCount,
  });
  return {
    lines,
    legend,
    participants: imageParticipants,
    groups,
    participantCount: participants.length,
    questionCount: questionIds.length,
  };
}
