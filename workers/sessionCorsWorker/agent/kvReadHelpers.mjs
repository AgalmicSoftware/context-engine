import { safeString, safeJsonParse } from './runtimePrimitives.mjs';

// Cloudflare allows 1,000 KV operations per invocation. A bulk get of up to
// 100 keys counts as one, so each listed page of 1,000 keys costs 11.
const BULK_GET_KEYS = 100;

// Cloudflare also refuses a bulk reply over 25 MB, and one stored answer can
// be half a megabyte, so a batch that fails is read again in halves. Agent
// storage hides why a read failed, so any failure splits; a key that fails
// alone fails as a single get would.
async function getBatch(kv, keys) {
  try {
    return await kv.get(keys);
  } catch (error) {
    if (keys.length < 2) throw error;
    const half = Math.ceil(keys.length / 2);
    const first = await getBatch(kv, keys.slice(0, half));
    return new Map([...first, ...await getBatch(kv, keys.slice(half))]);
  }
}

export async function* readKvRecords(kv, keys, parseJson = safeJsonParse) {
  for (let offset = 0; offset < keys.length; offset += BULK_GET_KEYS) {
    const batch = keys.slice(offset, offset + BULK_GET_KEYS);
    const values = await getBatch(kv, batch);
    for (const key of batch) {
      const record = parseJson(values.get(key), null);
      if (record && typeof record === 'object' && !Array.isArray(record)) yield { ...record, key };
    }
  }
}

export async function* listKvPages(kv, prefix, limit = 1000) {
  const seen = new Set();
  let cursor;
  do {
    const page = await kv.list({ prefix, limit, ...(cursor ? { cursor } : {}) });
    if (!Array.isArray(page?.keys)) throw new Error('agent_storage_invalid_page');
    cursor = page.list_complete === false ? safeString(page.cursor) : '';
    if (page.list_complete === false && (!cursor || seen.has(cursor))) throw new Error('agent_storage_invalid_cursor');
    if (cursor) seen.add(cursor);
    yield page.keys;
  } while (cursor);
}

export async function listKvRecordsByPrefix(env = {}, prefix = '', {
  limit = Infinity,
  parseJson = safeJsonParse,
  // Applied as each batch arrives, so only what a caller keeps stays in memory.
  select = (record) => record,
} = {}) {
  const kv = env?.AGENT_ACTION_KV;
  if (!kv || typeof kv.list !== 'function' || typeof kv.get !== 'function') return [];
  const records = [];
  const maxRecords = Number.isFinite(Number(limit)) && Number(limit) > 0
    ? Math.floor(Number(limit))
    : Infinity;
  for await (const page of listKvPages(kv, prefix, Math.min(1000, Math.max(1, maxRecords)))) {
    const keys = page.map((entry) => safeString(entry?.name || entry)).filter(Boolean);
    for await (const record of readKvRecords(kv, keys, parseJson)) {
      const selected = select(record);
      if (selected) records.push(selected);
      if (records.length >= maxRecords) return records;
    }
  }
  return records;
}
