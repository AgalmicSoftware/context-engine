// Read through the participant storage routes so each record gets its normal access check.
// Only the coordinator store can list one account without scanning the room's response keys.
import { usesCoordinatorAnswers } from '../answerStoreBinding.js';
import { compareIdentity } from '../answerVersionStamp.js';
import { valueLooksEncrypted } from '../resultsAnalysisGeneration.js';
import { isClearedQuadraticAnswer, normalizeAnswerValue } from '../../../shared/questions/answerValue.mjs';
import { normalizeQuestionType } from '../../../shared/questions/questionFields.mjs';
import { authorityError } from './authority.mjs';
import { answerNeedsReview } from './submittedResults.mjs';

const text = value => typeof value === 'string' ? value.trim() : '';
const incomplete = () => authorityError('agent_progress_incomplete', 503);
const MAX_OWN_LIST_PAGES = 10;
const MAX_PAYLOAD_CHARS = 8 * 1024 * 1024;
// A cleared or encrypted field still takes precedence over an older spelling.
const firstStoredField = (record, keys) => {
  const key = keys.find(name => Object.hasOwn(record, name));
  return key === undefined ? undefined : record[key];
};
const isMask = value => value === '*' || value === '[encrypted]';
const newer = (row, prior) => !prior || row.time > prior.time || (row.time === prior.time && row.id > prior.id);

export function usesHostedQuestionProgress(env) {
  const { config, address, auth } = env.AGENT_CONTEXT || {};
  return config?.sessionModeProfile?.authority?.mode === 'worker_canonical' && usesCoordinatorAnswers(config) &&
    !!text(address) && text(auth?.delegation?.accountAddress).toLowerCase() === address.toLowerCase();
}

async function ownAnswerRows(env, questionIds) {
  const { address, config, slug, sessionId } = env.AGENT_CONTEXT;
  const reader = address.toLowerCase();
  const read = await env.AGENT_SERVICES.questionReader();
  const get = async (path, body) => {
    const response = await read(path, body);
    if (!response.ok) throw authorityError('agent_progress_incomplete', response.status >= 500 ? 503 : response.status);
    const page = await response.json().catch(() => null);
    if (!page || !Array.isArray(page.items)) throw incomplete();
    return page;
  };
  const latest = new Map();
  const unstamped = [];
  const seen = new Set();
  let cursor = '';
  for (;;) {
    const query = new URLSearchParams({ resource: 'responses', mine: 'true', limit: '100', ...(cursor ? { cursor } : {}) });
    const page = await get('/storage/list?' + query);
    if (text(page.responder).toLowerCase() !== reader || page.sessionId !== sessionId) throw incomplete();
    for (const { metadata, storageRef } of page.items) {
      const row = { id: text(storageRef?.id), createdAt: text(metadata?.createdAt), time: Date.parse(metadata?.createdAt) };
      if (text(metadata?.responder).toLowerCase() !== reader || !row.id || !Number.isFinite(row.time)) throw incomplete();
      // A stamped row passed the session identity check at upload. Only the current copy has to be read.
      const key = text(metadata.questionId).toLowerCase();
      if (!key) unstamped.push(row);
      else if (questionIds.has(key) && newer(row, latest.get(key))) latest.set(key, row);
    }
    if (page.listComplete === true) break;
    cursor = text(page.cursor);
    if (!cursor || seen.has(cursor) || seen.size + 1 >= MAX_OWN_LIST_PAGES) throw incomplete();
    seen.add(cursor);
  }
  const wanted = [...latest.values(), ...unstamped];
  latest.clear();
  // Release each batch as it lands. Retain only the answer and comment for current, listed questions.
  let charsRead = 0;
  for (let start = 0; start < wanted.length; start += 50) {
    const rows = wanted.slice(start, start + 50);
    const batch = await get('/storage/read-batch', { ids: rows.map(row => row.id) });
    const byId = new Map(batch.items.map(item => [item.id, item]));
    for (const row of rows) {
      const item = byId.get(row.id);
      if (item?.status !== 200 || typeof item.text !== 'string') throw incomplete();
      charsRead += item.text.length;
      if (charsRead > MAX_PAYLOAD_CHARS) throw incomplete();
      let payload;
      try { payload = JSON.parse(item.text); } catch { throw incomplete(); }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw incomplete();
      if (!compareIdentity({ slug, config, suppliedSlug: payload.sessionSlug, suppliedSessionId: payload.sessionId || payload.sessionIdHex })) continue;
      if (Array.isArray(payload.responses) && text(payload.surveyID || payload.surveyId)) continue;
      const key = text(payload.questionId || payload.questionID || payload.id).toLowerCase();
      if (!key) throw incomplete();
      if (!questionIds.has(key) || !newer(row, latest.get(key))) continue;
      const field = firstStoredField(payload, ['answer', 'value', 'response']);
      const additional = firstStoredField(payload, ['additional', 'additionalComments', 'comments', 'comment']);
      const locked = payload.encrypted === true || payload.payloadEncrypted === true || payload.locked === true || valueLooksEncrypted(field);
      const value = field && typeof field === 'object' && !Array.isArray(field) ? field.value : field;
      const comments = valueLooksEncrypted(additional) ? '' : text(additional?.value ?? additional);
      latest.set(key, { ...row, type: normalizeQuestionType(payload, ''), value: locked ? null : value, comments, locked });
    }
  }
  return latest;
}

function storedAnswer(row, questionType, normalized) {
  const value = normalized.ok ? normalized.value : row.value;
  const isScalar = ['string', 'number', 'boolean'].includes(typeof value);
  if (!isScalar && !(Array.isArray(value) && value.every(v => typeof v === 'string' || typeof v === 'number'))) return null;
  const answer = { answeredAt: row.createdAt, status: 'direct_submitted', questionType };
  if (questionType === 'freeform') answer.text = value;
  else if (questionType === 'multichoice') answer.values = Array.isArray(value) ? value : [value];
  else answer.value = questionType === 'binary' && normalized.ok ? value.toLowerCase() : value;
  if (row.comments && !isMask(row.comments)) answer.comments = row.comments;
  return answer;
}

export async function hostedQuestionProgress({ env, questions, hydrate, records, receiptAnswer }) {
  const slug = env.AGENT_CONTEXT.slug;
  const byId = new Map(questions.filter(q => q.sessionSlug === slug).map(q => [q.questionId.toLowerCase(), q]));
  const rows = byId.size ? await ownAnswerRows(env, byId) : new Map();
  if (hydrate) {
    for (const q of await hydrate([...rows.keys()].map(id => byId.get(id)))) byId.set(q.questionId.toLowerCase(), q);
  }
  const receipts = new Map(records.filter(record => record.onChain?.storageId).map(record => [record.onChain.storageId, record]));
  const answeredByRef = new Map();
  let answeredCount = 0;
  for (const [id, row] of rows) {
    const question = byId.get(id);
    if (question.locked || question.payloadUnavailable) continue;
    const ref = slug + ':' + question.questionId;
    if (row.locked) {
      answeredByRef.set(ref, { answeredByUser: false, answeredAt: row.createdAt, answerStatus: 'needs_review' });
      continue;
    }
    const value = row.value;
    if (value == null || (typeof value === 'string' && (!value.trim() || isMask(value.trim()))) ||
        (Array.isArray(value) && !value.length) || isClearedQuadraticAnswer(question, value)) continue;
    const questionType = row.type || question.questionType;
    const normalized = normalizeAnswerValue({ ...question, type: questionType }, value);
    const receipt = receipts.get(row.id);
    // An agent receipt carries its request ID and original quadratic option labels. Only reuse it for that exact stored revision.
    const myAnswer = receipt ? receiptAnswer(receipt) : storedAnswer(row, questionType, normalized);
    const needsReview = !myAnswer || !normalized.ok || answerNeedsReview(question, myAnswer, receipt?.answer?.controlType);
    if (!needsReview) answeredCount++;
    answeredByRef.set(ref, { answeredByUser: !needsReview, answeredAt: row.createdAt,
      answerStatus: needsReview ? 'needs_review' : 'direct_submitted', ...(myAnswer ? { myAnswer } : {}) });
  }
  return { source: 'session_storage', answeredByRef, answeredCount, unansweredCount: questions.length - answeredCount };
}
