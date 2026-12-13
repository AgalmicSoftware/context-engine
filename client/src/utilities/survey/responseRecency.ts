import { isWorkerResponseNewer } from './workerResponseRecency';

export type ResponseRecencyPair = Record<string, unknown> & {
  bn: number;
  txi: number;
  li: number;
  ts: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const RESPONSE_RECENCY_KEYS = [
  ['bn', 'blockNumber'],
  ['txi', 'transactionIndex', 'txIndex'],
  ['li', 'logIndex'],
  ['ts', 'timestamp'],
] as const;

const readResponseRecencyField = (value: unknown, keys: readonly string[]): number => {
  const source = isRecord(value) ? value : {};
  const raw = keys.reduce<unknown>((resolved, key) => resolved ?? source[key], undefined);
  return Number(raw ?? 0);
};

const compareResponseRecencyValues = (incomingRecency: unknown, existingRecency: unknown): number | null => {
  for (const keys of RESPONSE_RECENCY_KEYS) {
    const incoming = readResponseRecencyField(incomingRecency, keys);
    const existing = readResponseRecencyField(existingRecency, keys);
    if (!Number.isFinite(incoming) || !Number.isFinite(existing)) return null;
    if (incoming > existing) return 1;
    if (incoming < existing) return -1;
  }
  return 0;
};

export const toResponseRecencyPair = (value: unknown, responseValue: unknown = null): ResponseRecencyPair => {
  const src = isRecord(value) ? value : {};
  const responseObj = isRecord(responseValue) ? responseValue : {};
  return {
    bn: Number(src.bn ?? src.blockNumber ?? responseObj.blockNumber ?? responseObj.bn ?? 0) || 0,
    txi:
      Number(
        src.txi ?? src.transactionIndex ?? src.txIndex ?? responseObj.transactionIndex ?? responseObj.txIndex ?? 0,
      ) || 0,
    li: Number(src.li ?? src.logIndex ?? responseObj.logIndex ?? responseObj.li ?? 0) || 0,
    ts: Number(src.ts ?? src.timestamp ?? responseObj.timestamp ?? 0) || 0,
  };
};

export const isResponseRecencyNewer = (incomingRecency: unknown, existingRecency: unknown): boolean =>
  compareResponseRecencyValues(incomingRecency, existingRecency) === 1;

export const isResponseRecencyAtLeast = (incomingRecency: unknown, existingRecency: unknown): boolean => {
  const comparison = compareResponseRecencyValues(incomingRecency, existingRecency);
  return comparison !== null && comparison >= 0;
};

export const INVALID_RESPONSE_TIMESTAMP = Number.NEGATIVE_INFINITY;

export const normalizeResponseTimestampMs = (value: unknown): number => {
  if (value === null || value === undefined || value === '') return INVALID_RESPONSE_TIMESTAMP;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return INVALID_RESPONSE_TIMESTAMP;
    return Math.abs(value) < 1e12 ? Math.floor(value * 1000) : value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return INVALID_RESPONSE_TIMESTAMP;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (!Number.isFinite(numeric)) return INVALID_RESPONSE_TIMESTAMP;
      return Math.abs(numeric) < 1e12 ? Math.floor(numeric * 1000) : numeric;
    }
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? INVALID_RESPONSE_TIMESTAMP : parsed;
  }
  return INVALID_RESPONSE_TIMESTAMP;
};

// Keep a clear in the comparison. Only the winning row should be checked for a visible contribution.
const responseVersion = (metadata: unknown, response: unknown) => {
  const meta = isRecord(metadata) ? metadata : {};
  const storageRefId = typeof meta.storageRefId === 'string' ? meta.storageRefId : '';
  // Worker rows are ordered by storage receipts. A payload's EVM fields are irrelevant there.
  let payload = storageRefId ? null : response;
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload);
    } catch {
      payload = null;
    }
  }
  const row = isRecord(payload) ? payload : {};
  const rank = toResponseRecencyPair(meta, row);
  const time = normalizeResponseTimestampMs(meta.ts ?? meta.timestamp ?? row.timestamp ?? row.timeStamp);
  rank.ts = Number.isFinite(time) ? time : 0;
  return { ...rank, storageRefId };
};

export const isQuestionResponseNewer = (
  response: unknown,
  metadata: unknown,
  previous: unknown,
  previousMetadata: unknown,
) => {
  const current = responseVersion(previousMetadata, previous);
  const incoming = responseVersion(metadata, response);
  return current.storageRefId && incoming.storageRefId
    ? isWorkerResponseNewer(incoming.ts, incoming.storageRefId, current)
    : isResponseRecencyNewer(incoming, current);
};
