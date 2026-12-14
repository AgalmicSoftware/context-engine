import { signBackupPage, signBackupCursor, authenticateBackupCursor } from './sessionBackupAuthentication.js';
import { callSessionConfigCoordinator, noteSessionAnswerStore } from './sessionConfigAuthority.js';
import { coordinateWorkerGroupBackup } from './workerGroups.js';
import { resolveCanonicalWorkerSessionIdHex } from './sessionConfigMutation.js';
import { sessionSlugStorageKey } from './sessionSlugResolution.js';
import { recoveryKeyFingerprint } from '../shared/recoveryKey.mjs';
import { sha256Hex } from '../shared/deployHelperCore.mjs';
import { base64urlToBytes, bytesToBase64url } from './storageEnvelopeEncryption.js';
import { BACKUP_RESOURCES, MAX_BACKUP_COORDINATOR_BYTES } from './sessionBackupImport.js';
import { isSafeCloudflareStorageRefId } from './storageRefNormalization.js';
import { isSessionAgentHistoryBackup, sessionAgentHistoryScope } from './sessionAgentHistory.js';
import { toStr } from './stringCoercion.js';
import {
  getStorageIndexBinding, getStorageR2Binding, buildIndexKey, buildPayloadKey, readStoredCloudflarePayloadBytes,
} from './storageRouteExecution.js';
import { BACKUP_EXPORT_SETTLE_MS } from './storageBackupRevision.js';
import { STORAGE_EXPORT_PAGE_LIMITS, createStorageExportBudget, jsonByteLength, storageExportCursor, parseStorageExportCursor } from './storageScanBudget.js';

const encoder = new TextEncoder();
const CHUNK_BYTES = 256 * 1024;
const fail = (message, status = 409, reason) => { throw Object.assign(new Error(message), { status, ...(reason ? { reason } : {}) }); };
const missingPayload = () => fail('A backup payload is missing or unreadable. Retry the export from the start.', 503, 'backup_session_changed');

// Records, KV payloads and R2 objects arrive in different orders, often on
// different pages. Carry an order-independent checksum and a count in the
// signed cursor, not an unbounded list of ids. Add each fully emitted indexed
// payload and subtract each record. Payload-only orphans never offset a gap.
const noteCoverage = async (position, id, direction) => {
  const hash = BigInt('0x' + await sha256Hex(id));
  const prior = BigInt('0x' + position.coverage.digest);
  position.coverage.digest = BigInt.asUintN(256, prior + BigInt(direction) * hash).toString(16);
  position.coverage.balance += direction;
};

const digestBytes = async (bytes) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((v) => v.toString(16).padStart(2, '0')).join('');
// Cloudflare reads up to 100 KV keys in one bulk get, one operation.
const BULK_KEYS = 100;
const prefixes = (slug) => [null, `ce-storage-hidden:${slug}:`, `ce-storage-owner:${slug}:`, `ce-storage-payload:${slug}:`, `ce-storage:${slug}:`, `sessions/${slug}/storage/`];

// The first page waits after taking the export lease so that every write that
// skipped its marks (markStorageBackupWrite) has finished before it reads the
// revision it starts from.
const settleAfterLease = () => new Promise((resolve) => setTimeout(resolve, BACKUP_EXPORT_SETTLE_MS));

// The bytes of a KV payload value, or null where a strict payload read finds
// none: no value, no metadata, or a payload that does not decode.
const kvPayloadBytes = (raw) => {
  let envelope;
  try { envelope = JSON.parse(raw || 'null'); } catch { return null; }
  if (!envelope || typeof envelope !== 'object' || !envelope.metadata || typeof envelope.metadata !== 'object' ||
      Array.isArray(envelope.metadata) || !toStr(envelope.metadata.id).trim() || typeof envelope.payloadBase64url !== 'string') return null;
  try { return base64urlToBytes(envelope.payloadBase64url); } catch { return null; }
};

// Reads the values of one listed page in bulk gets instead of one get each.
// Hidden, owner and record values are small (stored metadata is capped at
// 64 KiB), so all of a page's are read at once. A payload can be 25 MiB, so
// its size is taken from its record first, and payloads are read in groups of
// at most what the page has room for; a payload without a record of known size
// is read on its own. A value not read in bulk is read singly, as before, as
// are all of a bulk get Cloudflare refuses (say, more than 25 MB in all where a
// record understates its size).
const bulkReader = async ({ index, slug, phase, prefix, keys, room }) => {
  const values = new Map();
  // A refused bulk get leaves its keys to single reads, which still fail on an outage.
  const bulkGet = (names) => index.get(names).catch((error) => {
    console.warn(`Backup bulk read of ${names.length} keys failed; reading them one by one: ${error?.message || error}`);
    return null;
  });
  // R2 object keys need the same KV duplicate check as payload keys. Read
  // those checks together, under the same size bounds as the payload phase.
  const kvKey = phase === 5 ? key => buildPayloadKey({ slug, id: key.slice(prefix.length) }) : key => key;
  const getMany = async (names) => {
    for (let i = 0; i < names.length; i += BULK_KEYS) {
      const part = names.slice(i, i + BULK_KEYS);
      const got = await bulkGet(part.map(kvKey));
      if (got) for (const name of part) values.set(name, got.get(kvKey(name)) ?? null);
    }
  };
  // Payload keys of known size not yet read, in listed order, with their sizes.
  const sizes = new Map();
  const indexed = new Set();
  const retryResources = [];
  if (phase !== 3 && phase !== 5) await getMany(keys);
  else if (keys.length) {
    const ids = keys.map((key) => key.slice(prefix.length));
    // One bulk get per resource, side by side, since a payload key does not say
    // which resource its record is filed under.
    await Promise.all([...BACKUP_RESOURCES].map(async (resource) => {
      const names = ids.map((id) => buildIndexKey({ slug, resource, id }));
      const got = await bulkGet(names);
      if (!got) {
        retryResources.push(resource);
        return;
      }
      ids.forEach((id, n) => {
        let metadata = null;
        try { metadata = JSON.parse(got.get(names[n]) ?? 'null'); } catch { metadata = null; }
        if (metadata?.id !== id) return;
        indexed.add(id);
        const size = Number(metadata.size);
        if (Number.isSafeInteger(size) && size >= 0) sizes.set(keys[n], Math.ceil(size * 4 / 3) + 65_536);
      });
    }));
  }
  const queue = keys.filter((key) => sizes.has(key));
  const read = async (key) => {
    const at = values.has(key) ? -1 : queue.indexOf(key);
    if (at >= 0) {
      let end = at;
      for (let bytes = 0; end < queue.length && end - at < BULK_KEYS; end += 1) {
        bytes += sizes.get(queue[end]);
        if (end > at && bytes > room()) break;
      }
      await getMany(queue.splice(at, end - at));
    }
    if (!values.has(key)) return index.get(kvKey(key));
    const value = values.get(key);
    values.delete(key);
    return value;
  };
  // Resolve refused metadata reads only for the payload being emitted. The
  // page's 16-operation reserve covers all seven resources and the payload.
  const hasRecord = async (id) => {
    if (indexed.has(id)) return true;
    for (const resource of retryResources) {
      if (await index.get(buildIndexKey({ slug, resource, id })) != null) return true;
    }
    return false;
  };
  return { read, hasRecord };
};

// Access state is pinned across pages. Storage writes must be quiescent during
// export: KV and R2 do not offer a joint, point-in-time snapshot.
export const exportSessionBackup = async ({ env, slug, expectedAuthority, cursor = '', settle = settleAfterLease }) => {
  const keySlug = sessionSlugStorageKey(slug);
  // Authenticate the entire position before trusting scan offsets or revisions.
  // Page MACs alone would let an admin ask us to sign an incomplete archive.
  let authenticatedCursor = '';
  try {
    authenticatedCursor = cursor ? await authenticateBackupCursor(cursor, env) : '';
  } catch (error) {
    if (error.reason === 'backup_cursor_authentication_failed') error.reason = 'backup_cursor_invalid';
    throw error;
  }
  const budget = createStorageExportBudget();
  const rawIndex = getStorageIndexBinding(env);
  let index = rawIndex ? budget.wrap(rawIndex) : null;
  if (!index?.list || !index?.get) fail('Backup storage is unavailable.', 503);
  const readExport = async () => {
    const result = await callSessionConfigCoordinator({ env, slug, path: 'backup/export', expectedAuthority });
    if (!result.ok) fail(result.body?.error || 'Backup authority is unavailable.', result.status);
    return result;
  };
  let current = await readExport();
  if (!cursor) {
    await settle();
    current = await readExport();
  }
  const coordinator = current.body.coordinator;
  const answerStore = coordinator.configAuthority.config?.answerStore;
  if (answerStore) {
    // The archive reads answers from the coordinator, where this config says they are.
    noteSessionAnswerStore(env, slug, coordinator.configAuthority.config);
    index = budget.wrap(getStorageIndexBinding(env));
  }
  const sessionId = resolveCanonicalWorkerSessionIdHex(coordinator.configAuthority.config);
  if (!sessionId) fail('The session has no canonical identity.');
  const prefix = `ce-backup:${keySlug}:`;
  let parsed;
  try {
    parsed = parseStorageExportCursor({ cursor: authenticatedCursor, prefix, sessionId });
    if (cursor && !parsed.continuation) throw new Error('Missing backup position.');
  } catch {
    fail('Invalid backup cursor. Restart the export.', 400, 'backup_cursor_invalid');
  }
  // Bind every continuation (including group preparation) to the same
  // deployment and to the newest restorable chats at the start of the lease.
  const source = {
    workerBundle: env.CE_BUNDLE_SHA256 || null,
    kekFingerprint: await recoveryKeyFingerprint(env.CE_STORAGE_ENVELOPE_KEK),
    ...(env.CE_STORAGE_ENVELOPE_PREVIOUS_KEK ? { previousKekFingerprint: await recoveryKeyFingerprint(env.CE_STORAGE_ENVELOPE_PREVIOUS_KEK) } : {}),
  };
  const history = parsed.continuation?.history || { ...current.body.history, remaining: current.body.history.total };
  // Each group's agent's chats follow the session's, a group at a time by id.
  // The cursor has no room for a list of groups, so it holds which groups had
  // chats at the start, and how many each had lost, as one digest: a group's
  // first chat or a deleted one since then restarts the export. A group's
  // window is fixed as its turn comes.
  const groupChats = current.body.groupHistory || [];
  const groupChatsDigest = (body) => sha256Hex(JSON.stringify((body.groupHistory || []).map(({ groupId, deleted }) => [groupId, deleted])));
  const groupHistory = parsed.continuation?.groupHistory || { digest: await groupChatsDigest(current.body), groups: groupChats.length, after: '' };
  if (history.deleted !== current.body.history.deleted || groupHistory.digest !== await groupChatsDigest(current.body) ||
      (parsed.continuation && JSON.stringify(parsed.continuation.source) !== JSON.stringify(source))) {
    fail('The Worker or chat history changed. Restart the export.', 409, 'backup_session_changed');
  }
  const position = parsed.continuation || { phase: 0, listCursor: '', lastKey: '', chunk: -1, pageNumber: 0, history, groupHistory, source,
    coverage: { digest: '0', balance: 0 },
    exportedAt: new Date().toISOString(), writeRevision: current.body.writeRevision, leaseSince: current.body.leaseSince,
    configDigest: await sha256Hex(JSON.stringify(coordinator)), counts: { records: 0, payloads: 0, owners: 0, hidden: 0, bytes: 0 } };
  // An older Worker's in-progress export cannot certify its earlier pages.
  if (!Number.isSafeInteger(position.coverage?.balance) || !/^[a-f0-9]{1,64}$/.test(position.coverage?.digest || '')) {
    fail('Backup cursor is obsolete. Restart the export.', 409, 'backup_cursor_invalid');
  }
  // A write marked since the start, or the lease lapsed so writes skipped marks.
  const changedSince = async (result) => position.writeRevision !== result.body.writeRevision || position.leaseSince !== result.body.leaseSince ||
    history.deleted !== result.body.history.deleted || groupHistory.digest !== await groupChatsDigest(result.body);
  const nextCursor = () => signBackupCursor(storageExportCursor({ prefix, sessionId, continuation: position }), env);
  if (position.configDigest !== await sha256Hex(JSON.stringify(coordinator))) fail('Session config changed during backup. Restart the export.', 409, 'backup_session_changed');
  const groups = await coordinateWorkerGroupBackup({ env, slug, sessionId, operation: 'export',
    snapshotId: position.groupSnapshotId, checkOnly: position.phase > 0 });
  if (!groups.ok) fail(groups.error || 'Group backup is unavailable.', groups.status, groups.status === 409 ? 'backup_session_changed' : undefined);
  budget.consume(groups.operations || 0);
  position.groupSnapshotId = groups.snapshotId;
  if (groups.preparing) {
    position.preparation = (position.preparation || 0) + 1;
    return { ok: true, preparing: true, nextCursor: await nextCursor() };
  }
  let chats = [];
  if (history.remaining) {
    const result = await callSessionConfigCoordinator({ env, slug, path: 'session-agent-history/backup',
      through: history.through, remaining: history.remaining });
    chats = result.body?.entries;
    if (!result.ok || !isSessionAgentHistoryBackup(chats) || !chats.length || chats.length > history.remaining) {
      fail('Stored chats could not be read. Restart the export.', 409, 'backup_session_changed');
    }
    if (chats.length < history.total) history.segmented = true;
  }
  // After the snapshot is emitted the signed cursor already carries its digest.
  // Keep checking the config, group revision and lease without reloading every group.
  let snapshotBytes;
  if (position.phase === 0) {
    coordinator.workerGroups = groups.snapshot;
    coordinator.sessionAgentHistory = history.segmented ? [] : chats;
    snapshotBytes = encoder.encode(JSON.stringify(coordinator));
    if (snapshotBytes.length > MAX_BACKUP_COORDINATOR_BYTES) fail('Coordinator data exceeds the restore limit.', 413);
    const digest = await digestBytes(snapshotBytes);
    if (position.snapshotDigest && position.snapshotDigest !== digest) fail('Session config or groups changed during backup. Restart the export.', 409, 'backup_session_changed');
    position.snapshotDigest = digest;
    position.archiveId = await sha256Hex(`${sessionId}:${position.exportedAt}:${digest}`);
  }
  const { snapshotDigest } = position;
  const paths = prefixes(keySlug);
  if (!Number.isSafeInteger(position.phase) || position.phase < 0 || position.phase > 6 ||
      !Number.isSafeInteger(position.chunk) || position.chunk < -1 || !Number.isSafeInteger(position.pageNumber) || position.pageNumber < 0 ||
      typeof position.listCursor !== 'string' || position.listCursor.length > 4096 || typeof position.lastKey !== 'string' ||
      (position.lastKey && position.phase > 0 && !position.lastKey.startsWith(paths[position.phase])) ||
      !position.counts || !['records', 'payloads', 'owners', 'hidden', 'bytes'].every((key) => Number.isSafeInteger(position.counts[key]) && position.counts[key] >= 0) ||
      !Number.isFinite(Date.parse(position.exportedAt))) fail('Invalid backup cursor.', 400, 'backup_cursor_invalid');
  // Version 2 marks an archive whose answers restore into the coordinator; older Workers refuse it.
  const manifest = { type: 'ce_session_backup', version: answerStore ? 2 : 1, ...(answerStore ? { answerStore } : {}), sessionSlug: keySlug, sessionId,
    exportedAt: position.exportedAt, ...position.source,
    ...(history.segmented ? { historyCount: history.total } : {}),
    ...(groupHistory.groups ? { groupHistories: groupHistory.groups } : {}),
    counts: position.counts, complete: false };
  const page = { ok: true, manifest, pageNumber: position.pageNumber, entries: [], nextCursor: '', snapshotDigest,
    archiveId: position.archiveId };
  const finish = async () => {
    const latest = await readExport();
    const groupCheck = await coordinateWorkerGroupBackup({ env, slug, sessionId, operation: 'export', snapshotId: position.groupSnapshotId, checkOnly: true });
    if (!groupCheck.ok && groupCheck.status !== 409) fail(groupCheck.error || 'Group backup is unavailable.', groupCheck.status);
    if (!groupCheck.ok || await changedSince(latest)) {
      manifest.complete = false;
      page.nextCursor = '';
      page.reason = 'backup_session_changed';
      page.error = 'The session changed during export; export again.';
    }
    return signBackupPage(page, env);
  };
  if (await changedSince(current)) return finish();
  let used = jsonByteLength(page) + 16384;
  let rows = 0;
  const append = (entry) => {
    const size = jsonByteLength(entry) + 1;
    if (size > STORAGE_EXPORT_PAGE_LIMITS.encodedBytes - 16384) fail(`Backup metadata record ${entry.id || entry.key || 'unknown'} exceeds the page limit.`);
    if (used + size > STORAGE_EXPORT_PAGE_LIMITS.encodedBytes) return false;
    page.entries.push(entry);
    used += size;
    return true;
  };
  const payload = async (id, bytes, metadata, target) => {
    const sha256 = await digestBytes(bytes);
    const chunkCount = Math.max(1, Math.ceil(bytes.length / CHUNK_BYTES));
    if (position.chunk === -1) {
      if (!append({ kind: 'payload', id, size: bytes.length, sha256, chunkCount, ...(metadata ? { metadata } : {}), ...(target ? { target } : {}) })) return false;
      position.chunk = 0;
      position.chunkDigest = sha256;
    } else if (position.chunkDigest !== sha256) missingPayload();
    for (; position.chunk < chunkCount; position.chunk += 1) {
      if (!append({ kind: 'chunk', id, index: position.chunk, base64url: bytesToBase64url(bytes.subarray(position.chunk * CHUNK_BYTES, (position.chunk + 1) * CHUNK_BYTES)), ...(target ? { target } : {}) })) return false;
    }
    position.chunk = -1;
    delete position.chunkDigest;
    if (!target) { position.counts.payloads += 1; position.counts.bytes += bytes.length; }
    return true;
  };
  if (position.phase === 0) {
    if (snapshotBytes.length <= STORAGE_EXPORT_PAGE_LIMITS.metadataBytes && position.chunk === -1) {
      page.coordinator = coordinator;
      used += snapshotBytes.length;
    } else {
      if (position.pageNumber === 0) page.coordinator = { chunked: true, sha256: snapshotDigest };
      if (!await payload('coordinator', snapshotBytes, null, 'coordinator')) {
        position.pageNumber += 1;
        page.nextCursor = await nextCursor();
        return finish();
      }
    }
    if (!history.segmented) history.remaining = 0;
    position.phase = 1;
  }
  if (history.segmented && history.remaining) {
    if (append({ kind: 'history', entries: chats })) {
      history.remaining -= chats.length;
      history.through = String(Number(chats[0].id) - 1).padStart(12, '0');
    }
    if (history.remaining) {
      position.pageNumber += 1;
      page.nextCursor = await nextCursor();
      return finish();
    }
  }
  // Then each group's chats, always in segments named for their group and
  // saying how many that group has in all, a segment a page.
  if (!groupHistory.groupId) {
    const next = groupChats.find((row) => row.groupId > groupHistory.after);
    if (next) Object.assign(groupHistory, { groupId: next.groupId, through: next.through, remaining: next.total, total: next.total });
  }
  if (groupHistory.groupId) {
    const { groupId, through, remaining, total } = groupHistory;
    const result = await callSessionConfigCoordinator({ env, slug, path: 'session-agent-history/backup', groupId, through, remaining });
    const entries = result.body?.entries;
    if (!result.ok || !isSessionAgentHistoryBackup(entries, sessionAgentHistoryScope(groupId)) || !entries.length || entries.length > remaining) {
      fail('Stored chats could not be read. Restart the export.', 409, 'backup_session_changed');
    }
    if (append({ kind: 'history', groupId, total, entries })) {
      Object.assign(groupHistory, remaining > entries.length
        ? { remaining: remaining - entries.length, through: String(Number(entries[0].id) - 1).padStart(12, '0') }
        : { after: groupId, groupId: undefined, through: undefined, remaining: undefined, total: undefined });
    }
    if (groupHistory.groupId || groupChats.some((row) => row.groupId > groupHistory.after)) {
      position.pageNumber += 1;
      page.nextCursor = await nextCursor();
      return finish();
    }
  }
  outer: while (position.phase < paths.length && rows < STORAGE_EXPORT_PAGE_LIMITS.rows && budget.remaining >= 16) {
    const r2 = position.phase === 5 ? getStorageR2Binding(env) : null;
    if (position.phase === 5 && !r2) { position.phase += 1; break; }
    const listed = await (r2 || index).list({ prefix: paths[position.phase], ...(position.listCursor ? { cursor: position.listCursor } : {}), limit: STORAGE_EXPORT_PAGE_LIMITS.rows });
    const keys = (r2 ? listed.objects?.map(({ key }) => key) : listed.keys?.map(({ name }) => name));
    if (!Array.isArray(keys)) fail('Backup storage listing is unavailable.', 503);
    keys.sort();
    if (position.chunk !== -1 && !keys.includes(position.lastKey)) missingPayload();
    const { read, hasRecord } = await bulkReader({ index, slug, phase: position.phase, prefix: paths[position.phase],
      keys: keys.filter((key) => key > position.lastKey || (key === position.lastKey && position.chunk !== -1))
        .slice(0, STORAGE_EXPORT_PAGE_LIMITS.rows - rows),
      room: () => STORAGE_EXPORT_PAGE_LIMITS.encodedBytes - used });
    for (const key of keys) {
      if (!key.startsWith(paths[position.phase])) fail('Invalid backup storage key.', 503);
      if (key < position.lastKey || (key === position.lastKey && position.chunk === -1)) continue;
      if (rows >= STORAGE_EXPORT_PAGE_LIMITS.rows || budget.remaining < 16) break outer;
      if (position.phase === 3 || position.phase === 5) {
        const id = key.slice(paths[position.phase].length);
        const raw = await read(key);
        if (!r2 && raw == null) missingPayload();
        if (r2 && raw != null) {
          if (position.chunk !== -1) missingPayload();
          position.lastKey = key;
          rows += 1;
          continue;
        }
        let metadata;
        try { metadata = raw != null ? JSON.parse(raw)?.metadata : { id }; } catch { missingPayload(); }
        if (!metadata?.id || !isSafeCloudflareStorageRefId(id)) missingPayload();
        const indexed = await hasRecord(id);
        if (indexed && metadata.id !== id) missingPayload();
        // Without R2 the KV value just read is the payload, so it is not read
        // again, unless its metadata names another id, which the payload read uses.
        const bytes = r2 || getStorageR2Binding(env) || toStr(metadata?.id).trim() !== id
          ? await readStoredCloudflarePayloadBytes({ env, index, slug, metadata, strict: true }) : kvPayloadBytes(raw);
        if (!bytes) missingPayload();
        // A partial payload resumes this same listed key, without skipping it.
        const priorKey = position.lastKey;
        position.lastKey = key;
        // An alias reads from its named payload, but restores at its own key.
        if (!await payload(id, bytes, metadata.id === id ? metadata : { ...metadata, id })) {
          if (position.chunk === -1) position.lastKey = priorKey;
          break outer;
        }
        if (indexed) await noteCoverage(position, id, 1);
      } else {
        const value = await read(key);
        if (value == null) fail('A storage record changed during backup. Restart the export.', 409, 'backup_session_changed');
        let metadata = null;
        if (position.phase === 4) {
          try { metadata = JSON.parse(value); } catch { missingPayload(); }
          if (!BACKUP_RESOURCES.has(metadata?.resource) || !isSafeCloudflareStorageRefId(metadata?.id) ||
              key !== buildIndexKey({ slug, resource: metadata.resource, id: metadata.id })) missingPayload();
        }
        const entry = metadata ? { kind: 'record', key, id: metadata.id, resource: metadata.resource, metadata }
          : { kind: position.phase === 1 ? 'hidden' : 'owner', key, value };
        if (!append(entry)) break outer;
        if (metadata) await noteCoverage(position, metadata.id, -1);
        position.counts[metadata ? 'records' : position.phase === 1 ? 'hidden' : 'owners'] += 1;
        position.lastKey = key;
      }
      rows += 1;
    }
    const more = r2 ? listed.truncated === true : listed.list_complete === false;
    if (more) {
      if (!listed.cursor || listed.cursor === position.listCursor) fail('Backup list cursor did not advance.', 503);
      position.listCursor = listed.cursor;
      position.lastKey = '';
    } else {
      position.phase += 1;
      position.listCursor = '';
      position.lastKey = '';
    }
  }
  if (position.phase === paths.length &&
      (position.chunk !== -1 || position.coverage.balance !== 0 || position.coverage.digest !== '0')) missingPayload();
  manifest.complete = position.phase === paths.length;
  if (!manifest.complete) {
    position.pageNumber += 1;
    page.nextCursor = await nextCursor();
  }
  return finish();
};
