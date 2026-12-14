import { isResponseRecencyNewer, toResponseRecencyPair, type ResponseRecencyPair } from './responseRecency';
import { isWorkerResponseNewer } from './workerResponseRecency';

type UnknownRecord = Record<string, unknown>;
const asRecordOrNull = (value: unknown): UnknownRecord | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as UnknownRecord) : null;
const asRecord = (value: unknown): UnknownRecord => asRecordOrNull(value) || {};

type CompareRevision = {
  record: UnknownRecord;
  recency: ResponseRecencyPair;
  storageRefId: string;
  fallbackOnly?: boolean;
};

const readCompareRevision = (raw: unknown, metadata?: unknown): CompareRevision | null => {
  let record: UnknownRecord | null;
  try {
    record = asRecordOrNull(typeof raw === 'string' ? JSON.parse(raw) : raw);
  } catch {
    return null;
  }
  if (!record) return null;
  const meta = asRecord(metadata);
  const storageRefId = String(meta.storageRefId || '');
  // Worker ordering comes exclusively from the receipt. Legacy payloads use timeStamp in milliseconds.
  const recency = toResponseRecencyPair(metadata ?? record, storageRefId ? null : record);
  if (!storageRefId && !recency.ts) {
    const rawTimestamp = record.ts ?? record.timestamp ?? record.timeStamp;
    const timestamp = Number(rawTimestamp);
    recency.ts = Number.isFinite(timestamp) ? timestamp : Date.parse(String(rawTimestamp || '')) || 0;
  }
  if (recency.ts >= 1e12) recency.ts /= 1000;
  return { record, recency, storageRefId };
};

type Answers = Map<string, CompareRevision>;

const isNewer = (next: CompareRevision, prev: CompareRevision): boolean => {
  // A multi-answer envelope dates the snapshot only. Use its date to order undated
  // fallback copies against one another, never to displace a per-question revision.
  if (!!next.fallbackOnly !== !!prev.fallbackOnly) return !next.fallbackOnly;
  if (prev.storageRefId && next.storageRefId) {
    return isWorkerResponseNewer(next.recency.ts, next.storageRefId, {
      ts: prev.recency.ts,
      storageRefId: prev.storageRefId,
    });
  }
  return isResponseRecencyNewer(next.recency, prev.recency);
};

const keepLatest = (rows: Answers, id: string, next: CompareRevision) => {
  const prev = rows.get(id);
  if (!prev || isNewer(next, prev)) rows.set(id, next);
};

const mergeSurveyRows = (answers: Answers, envelope: CompareRevision) => {
  const rows = envelope.record.responses;
  if (!Array.isArray(rows)) return;
  const parsed: Array<{ qid: string; revision: CompareRevision }> = [];
  const distinctQuestionIds = new Set<string>();
  for (const raw of rows) {
    const revision = readCompareRevision(raw);
    if (!revision) continue;
    const qid = String(revision.record.questionID || revision.record.questionId || '')
      .trim()
      .toLowerCase();
    if (!qid) continue;
    distinctQuestionIds.add(qid);
    parsed.push({ qid, revision });
  }
  const withinEnvelope = new Map<string, CompareRevision>();
  for (const { qid, revision } of parsed) {
    if (!revision.recency.bn && !revision.recency.ts) {
      // A save changes at least one row. Only a single-question container identifies which one.
      revision.recency = envelope.recency;
      revision.fallbackOnly = distinctQuestionIds.size > 1;
    }
    const prev = withinEnvelope.get(qid);
    if (!prev || !isNewer(prev, revision)) {
      withinEnvelope.set(qid, revision);
    }
  }
  for (const [qid, revision] of withinEnvelope) {
    keepLatest(answers, qid, revision);
  }
};

// Keep clears in the ordering. Decide which answers can be displayed after merging every cache.
export const collectCompareAnswers = (
  addresses: Set<string>,
  questionsCaches: UnknownRecord[],
  surveysCaches: UnknownRecord[],
) => {
  const byUser = new Map(
    Array.from(addresses, (address) => [
      address,
      { latest: new Map<string, CompareRevision>(), surveyAnswers: new Map<string, Answers>() },
    ]),
  );
  const collect = (caches: UnknownRecord[], kind: 'question' | 'survey') => {
    const details: Record<string, UnknownRecord> = {};
    for (const cache of caches) {
      for (const network of Object.values(asRecord(cache))) {
        const net = asRecord(network);
        for (const [key, detail] of Object.entries(asRecord(net[kind + 's']))) {
          const id = key.toLowerCase();
          if (!details[id]) details[id] = asRecord(detail);
        }
        const meta = asRecord(net[kind + 'ResponsesMeta']);
        for (const [key, responses] of Object.entries(asRecord(net[kind + 'Responses']))) {
          const id = key.toLowerCase();
          const perUserMeta = asRecord(meta[key] ?? meta[id]);
          for (const [address, raw] of Object.entries(asRecord(responses))) {
            const lower = address.toLowerCase();
            const user = byUser.get(lower);
            if (!user) continue;
            const revision = readCompareRevision(raw, perUserMeta[address] ?? perUserMeta[lower]);
            if (!revision) continue;
            if (kind === 'question') keepLatest(user.latest, id, revision);
            else {
              const answers = user.surveyAnswers.get(id) || new Map<string, CompareRevision>();
              mergeSurveyRows(answers, revision);
              user.surveyAnswers.set(id, answers);
            }
          }
        }
      }
    }
    return details;
  };
  const questions = collect(questionsCaches, 'question');
  const surveys = collect(surveysCaches, 'survey');
  for (const { latest, surveyAnswers } of byUser.values()) {
    for (const answers of surveyAnswers.values()) {
      for (const [qid, revision] of answers) {
        // Worker receipts already order each answer independently of client-clock survey snapshots.
        if (!latest.get(qid)?.storageRefId) keepLatest(latest, qid, revision);
      }
    }
  }
  return { questions, surveys, byUser };
};
