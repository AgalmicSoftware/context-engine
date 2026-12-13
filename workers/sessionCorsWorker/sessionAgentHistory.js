// Chats with the Session Agent that the person asking chose to store: one
// entry per exchange in the session's coordinator, under its own prefix. An
// entry holds the day, the answer style, the question and the answer, and says
// who asked only when they chose that. It also says whom the answer was fit
// for, since an answer may hold what only they may read: `scope: 'admin'` for
// one given to an admin or results admin, `groups` for one that drew on files
// locked to those groups. `signedOut` marks one asked without signing in.
// Nothing reads these back into an answer.
import { SESSION_AGENT_LIMITS, sessionAgentSettingOf, sessionAgentStoresChats } from '../../shared/sessionAgent.mjs';
import { backupExportActive } from './storageBackupRevision.js';

const PREFIX = 'session-agent-history-v1:';
const META_KEY = 'session-agent-history-meta-v1';
const DELETE_BATCH = 128;
const ID = /^\d{12}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
// As the Worker's groups are named.
const GROUP_ID = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const MAX_GROUPS = 40;

export const SESSION_AGENT_HISTORY_LIMITS = Object.freeze({ stored: 5000, page: 100 });
const L = { ...SESSION_AGENT_HISTORY_LIMITS, ...SESSION_AGENT_LIMITS };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const refuse = (status, reason) => json({ ok: false, reason }, status);
const text = (value) => (typeof value === 'string' ? value.trim() : '');
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : 0);
const idOf = (sequence) => String(sequence).padStart(12, '0');

/**
 * One stored exchange as it is kept, or null when it isn't one. `by` and
 * `name` are there only when the asker chose them: without them nothing in the
 * entry says who asked.
 */
export const sessionAgentHistoryEntry = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const question = text(value.question);
  const answer = text(value.answer);
  const by = text(value.by).toLowerCase();
  const name = text(value.name);
  if (!DAY.test(text(value.day)) || !['general', 'detailed'].includes(value.answers)) return null;
  if (!question || question.length > L.questionChars || !answer || answer.length > L.answerChars) return null;
  if ((by && !ADDRESS.test(by)) || name.length > L.nameChars) return null;
  if (value.scope !== undefined && value.scope !== 'admin') return null;
  if (value.signedOut !== undefined && value.signedOut !== true) return null;
  const groups = value.groups === undefined ? [] : value.groups;
  if (!Array.isArray(groups) || groups.length > MAX_GROUPS || !groups.every((id) => typeof id === 'string' && GROUP_ID.test(id))) return null;
  return {
    day: text(value.day),
    answers: value.answers,
    question,
    answer,
    ...(value.scope ? { scope: 'admin' } : {}),
    ...(groups.length ? { groups: [...new Set(groups)].sort() } : {}),
    ...(value.signedOut ? { signedOut: true } : {}),
    ...(by ? { by } : {}),
    ...(name ? { name } : {}),
  };
};

/**
 * Puts a backup's chats back under their own ids. One the target already holds
 * with the same words is left as it is; if the target holds a different chat
 * under any of the ids, nothing is written and those keys come back as
 * `conflicts`. `journal(key)` is told each key before it is first written, so
 * an abandoned restore can take them out again.
 */
export const restoreSessionAgentHistory = async (storage, entries, journal = async () => {}) => {
  if (!entries.length) return { written: 0, skipped: 0, conflicts: [] };
  // A prior import may have stopped between any two writes. Count the actual
  // rows, including ones outside this backup, even when every row is present.
  const stored = await listSessionAgentHistory(storage);
  const existing = new Map(stored.map((entry) => [entry.id, entry]));
  const missing = [];
  const conflicts = [];
  for (const row of entries) {
    const { id, ...entry } = row;
    if (!existing.has(id)) missing.push([PREFIX + id, entry]);
    else if (JSON.stringify(existing.get(id)) !== JSON.stringify({ id, ...entry })) conflicts.push(PREFIX + id);
  }
  if (conflicts.length) return { written: 0, skipped: 0, conflicts };
  for (const [key, entry] of missing) {
    await journal(key);
    await storage.put(key, entry);
  }
  const meta = await storage.get(META_KEY);
  const next = Math.max(count(meta?.next), Number(stored.at(-1)?.id || 0), Number(entries.at(-1).id));
  const total = stored.length + missing.length;
  if (meta?.next !== next || meta?.stored !== total) {
    if (meta == null) await journal(META_KEY);
    await storage.put(META_KEY, { next, stored: total });
  }
  return { written: missing.length, skipped: entries.length - missing.length, conflicts };
};

/** A backup's entries as they must be: each a whole exchange under its own id, none twice, oldest first. */
export const isSessionAgentHistoryBackup = (entries) =>
  Array.isArray(entries) && entries.length <= L.stored && entries.every((row, index) => {
    if (!row || typeof row.id !== 'string' || !ID.test(row.id) || (index > 0 && row.id <= entries[index - 1].id)) return false;
    const { id, ...entry } = row;
    const kept = sessionAgentHistoryEntry(entry);
    return !!kept && JSON.stringify(kept) === JSON.stringify(entry);
  });

/** Every stored exchange, oldest first, each with its `id`. */
export const listSessionAgentHistory = async (storage) => {
  const entries = [];
  for (let startAfter = ''; ;) {
    const page = [...await storage.list({ prefix: PREFIX, limit: 1000, ...(startAfter ? { startAfter } : {}) })];
    page.forEach(([key, entry]) => entries.push({ id: key.slice(PREFIX.length), ...entry }));
    if (page.length < 1000) return entries;
    startAfter = page.at(-1)[0];
  }
};

// An export lease suppresses trimming. Appending increments both counters,
// so the gap changes only when a stored exchange disappears.
export const backupHistoryPosition = async (storage) => {
  const meta = await storage.get(META_KEY);
  const next = count(meta?.next);
  const stored = count(meta?.stored);
  const invalidNext = meta?.next !== undefined ? meta.next !== next : stored > 0;
  if (stored > next || (meta && (invalidNext || meta.stored !== stored)) ||
      (!stored && (await storage.list({ prefix: PREFIX, limit: 1 })).size)) {
    throw Object.assign(new Error('Chat history index is incomplete.'), { status: 409 });
  }
  return { through: idOf(next), total: Math.min(L.stored, stored), deleted: next - stored };
};

// Read newest first so gaps in the sequence never cost a retained chat.
// Limit the stored values in memory as well as the serialized reply.
const readBackupHistory = async (storage, { through, remaining }) => {
  if (!ID.test(through) || !Number.isInteger(remaining) || remaining < 1 || remaining > L.stored) {
    return refuse(400, 'session_agent_history_invalid');
  }
  // Bound the target's journal and chat writes per transaction even for tiny messages.
  const limit = Math.min(remaining, 256);
  const encoder = new TextEncoder();
  const entries = [];
  let bytes = 0;
  let end = PREFIX + through + '\u0000';
  while (entries.length < limit) {
    const page = await storage.list({ prefix: PREFIX, end, reverse: true, limit: Math.min(64, limit - entries.length) });
    if (!page.size) return refuse(409, 'backup_session_changed');
    for (const [key, entry] of page) {
      const row = { id: key.slice(PREFIX.length), ...entry };
      bytes += encoder.encode(JSON.stringify(row)).length + 1;
      if (bytes > 1024 * 1024 && entries.length) return json({ ok: true, entries: entries.reverse() });
      entries.push(row);
      end = key;
    }
  }
  return json({ ok: true, entries: entries.reverse() });
};

// Segments arrive newest first. Journal each write in the same transaction
// as the page offset, so an interrupted restore can retry or abandon cleanly.
export const restoreHistorySegment = async (transaction, rows, previous, journal) => {
  const meta = await transaction.get(META_KEY);
  const emptyMeta = meta && meta.next === undefined && meta.stored === 0;
  if (!previous && ((meta && !emptyMeta) || (await transaction.list({ prefix: PREFIX, limit: 1 })).size)) {
    throw Object.assign(new Error('Chat restore requires an empty target history.'), { status: 409 });
  }
  if (!previous) await journal(META_KEY);
  for (const { id, ...entry } of rows) {
    await journal(PREFIX + id);
    await transaction.put(PREFIX + id, entry);
  }
  await transaction.put(META_KEY, { next: meta?.next ?? Number(rows.at(-1).id), stored: previous + rows.length });
};

// Removes the given keys, a batch per transaction, keeping the stored count true.
const removeKeys = async (storage, keys) => {
  let deleted = 0;
  for (let start = 0; start < keys.length; start += DELETE_BATCH) {
    const batch = keys.slice(start, start + DELETE_BATCH);
    deleted += await storage.transaction(async (transaction) => {
      const present = [];
      for (const key of batch) if ((await transaction.get(key)) != null) present.push(key);
      if (!present.length) return 0;
      await transaction.delete(present);
      const meta = await transaction.get(META_KEY);
      await transaction.put(META_KEY, { ...meta, next: count(meta?.next), stored: Math.max(0, count(meta?.stored) - present.length) });
      return present.length;
    });
  }
  return deleted;
};

export const dispatchSessionAgentHistoryStore = async (coordinator, operation, payload = {}) => {
  const storage = coordinator.state.storage;

  if (operation === 'backup') return readBackupHistory(storage, payload);

  if (operation === 'add') {
    const entry = sessionAgentHistoryEntry(payload.entry);
    if (!entry) return refuse(400, 'session_agent_history_invalid');
    // The coordinator holds the setting as it is now: a chat whose answer came
    // back after an admin turned recording off is not kept.
    const authority = await coordinator.readSessionConfigAuthority(payload.slug);
    if (!sessionAgentStoresChats(sessionAgentSettingOf(authority?.config?.sessionAgent))) return refuse(409, 'session_agent_history_off');
    // Ids count up, so they sort in the order chats were stored and say nothing
    // of the time of day.
    const added = await storage.transaction(async (transaction) => {
      const meta = await transaction.get(META_KEY);
      const next = count(meta?.next) + 1;
      const stored = count(meta?.stored) + 1;
      await transaction.put(PREFIX + idOf(next), entry);
      await transaction.put(META_KEY, { next, stored });
      return { id: idOf(next), stored };
    });
    // Past the most a session keeps, the oldest go. Not while a backup is
    // running, which holds the chats it began with: the next chat stored after
    // it catches up.
    if (added.stored > L.stored && !await backupExportActive(storage)) {
      await removeKeys(storage, [...(await storage.list({ prefix: PREFIX, limit: added.stored - L.stored })).keys()]);
    }
    return json({ ok: true, id: added.id });
  }

  // Every stored exchange, oldest first, for the export.
  if (operation === 'all') return json({ ok: true, entries: await listSessionAgentHistory(storage) });

  if (operation === 'list') {
    const limit = payload.limit == null ? L.page : Number(payload.limit);
    const cursor = payload.cursor == null || payload.cursor === '' ? '' : String(payload.cursor);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > L.page || (cursor && !ID.test(cursor))) {
      return refuse(400, 'session_agent_history_page_invalid');
    }
    // Newest first: the list runs backwards from the cursor.
    const page = [...await storage.list({ prefix: PREFIX, reverse: true, limit: limit + 1, ...(cursor ? { end: PREFIX + cursor } : {}) })];
    const entries = page.slice(0, limit).map(([key, entry]) => ({ id: key.slice(PREFIX.length), ...entry }));
    return json({
      ok: true,
      entries,
      ...(page.length > limit ? { cursor: entries.at(-1).id } : {}),
      stored: count((await storage.get(META_KEY))?.stored),
    });
  }

  if (operation === 'delete') {
    const { ids, through } = payload;
    let deleted = 0;
    if (ids == null && typeof through === 'string' && ID.test(through)) {
      // Everything stored at or before `through`, the newest chat the admin read:
      // one stored since then stays, unread.
      const end = `${PREFIX}${through}\u0000`;
      for (let round = 0; round < 2 * Math.ceil(L.stored / DELETE_BATCH); round += 1) {
        const keys = [...(await storage.list({ prefix: PREFIX, end, limit: DELETE_BATCH })).keys()];
        if (!keys.length) break;
        deleted += await removeKeys(storage, keys);
      }
    } else {
      if (through != null || !Array.isArray(ids) || ids.length < 1 || ids.length > L.page ||
        !ids.every((id) => typeof id === 'string' && ID.test(id))) {
        return refuse(400, 'session_agent_history_invalid');
      }
      deleted = await removeKeys(storage, [...new Set(ids)].map((id) => PREFIX + id));
    }
    return json({ ok: true, deleted, stored: count((await storage.get(META_KEY))?.stored) });
  }

  return refuse(404, 'not_found');
};
