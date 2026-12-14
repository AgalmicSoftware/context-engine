type RecordLike = Record<string, unknown>;
const record = (value: unknown): RecordLike =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as RecordLike) : {};
const text = (value: unknown): string => String(value || '').trim();

export const isWorkerResponseNewer = (timestamp: number, storageRefId: string, current: unknown): boolean => {
  const prior = record(current);
  const parsed = Number(prior.ts ?? prior.timestamp ?? 0);
  const priorTimestamp = Number.isFinite(parsed) ? parsed : 0;
  // Worker time is authoritative; payload EVM fields cannot order these rows.
  // Equal times have no chronology, so immutable refs provide a stable tie-break.
  return timestamp > priorTimestamp || (timestamp === priorTimestamp && storageRefId > text(prior.storageRefId));
};

// Old snapshots may have consumed a newer same-second ref. Upgrade before
// either a submit or a load writes rows, so the next load keeps fresh submits.
export const WORKER_RESPONSE_CACHE_VERSION = 1;
export const prepareWorkerResponseCache = (network: RecordLike): void => {
  if (network.workerResponseCacheVersion === WORKER_RESPONSE_CACHE_VERSION) return;
  network.questionResponses = {};
  network.questionResponsesMeta = {};
  network.workerResponseStorageRefs = {};
  network.workerResponseCacheVersion = WORKER_RESPONSE_CACHE_VERSION;
};

export const indexSubmittedWorkerResponses = (receipt: unknown) => {
  const refs = record(receipt).questionResponseRefs;
  const byQuestion = new Map<string, RecordLike>();
  if (Array.isArray(refs)) {
    for (const item of refs) {
      const entry = record(item);
      const id = text(entry.questionId).toLowerCase();
      if (id && !byQuestion.has(id)) byQuestion.set(id, record(entry.storageRef));
    }
  }
  return (questionId: string) => {
    const ref = byQuestion.get(text(questionId).toLowerCase());
    const createdAt = Date.parse(text(ref?.createdAt));
    return {
      // Older receipts lack per-question refs. Keep their optimistic fallback precise.
      ts: Number.isFinite(createdAt) && createdAt > 0 ? createdAt / 1000 : Date.now() / 1000,
      storageRefId: text(ref?.id),
    };
  };
};
