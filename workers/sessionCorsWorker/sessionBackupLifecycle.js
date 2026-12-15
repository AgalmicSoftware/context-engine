import { readAuthorizationEpoch } from './authorizationScopeFreshness.js';
import { normalizeWorkerSessionSlug, sessionSlugStorageKey } from './sessionSlugResolution.js';
import { getStorageR2Binding } from './storageRouteExecution.js';
import { getKvStorageIndexBinding } from './storageKvBindings.js';
import { answerStoreIndex } from './answerStoreBinding.js';
import { callAnswerStore } from './answerStore.js';

// A restore's storage index. It writes where its archive says: KV, or for an
// archive whose session keeps answers in its coordinator, this object's own
// answer store, whatever config the target holds while the restore runs.
export const backupImportIndex = (coordinator, slug, answerStore) => {
  const kv = getKvStorageIndexBinding(coordinator.env);
  return kv && answerStore
    ? answerStoreIndex(kv, slug, (operation, payload) => callAnswerStore(coordinator.state.storage, operation, payload))
    : kv;
};
import { coordinateWorkerGroupBackup } from './workerGroups.js';

export const BACKUP_IMPORT_TTL_MS = 7 * 86400 * 1000;
export const BACKUP_IMPORT_ACTIVE_KEY = 'session-backup-import-active';
export const backupImportStateKey = (archiveId) => `session-backup-import:${archiveId}`;
export const backupImportStagePrefix = (slug, archiveId) => `ce-import-stage:${sessionSlugStorageKey(slug)}:${archiveId}:`;
const fail = (message) => { throw Object.assign(new Error(message), { status: 409 }); };

export const backupImportJournalKey = (archiveId, kind, key) => `${backupImportStateKey(archiveId)}:journal:${kind}:${encodeURIComponent(key)}`;
export const journalBackupImportWrite = (storage, archiveId, kind, key) =>
  storage.put(backupImportJournalKey(archiveId, kind, key), { kind, key });

export const cleanupBackupImportJournal = async (storage, archiveId, stores) => {
  const rows = await storage.list({ prefix: `${backupImportStateKey(archiveId)}:journal:`, limit: 100 });
  for (const [name, { kind, key }] of rows) {
    if (!stores[kind]?.delete) throw new Error('Restore cleanup storage is unavailable.');
    // Delete the journal entry last: a lost reply can only repeat a deletion.
    await stores[kind].delete(key);
    await storage.delete(name);
  }
  return { complete: rows.size < 100, operations: rows.size * 2 + 1 };
};

// Completion keeps restored rows; only abandonment follows journal targets.
// Delete small batches without a cursor so a lost reply safely repeats cleanup.
export const clearBackupImportMetadata = async (storage, archiveId) => {
  const rows = await storage.list({ prefix: `${backupImportStateKey(archiveId)}:`, limit: 200 });
  for (const [key] of rows) await storage.delete(key);
  return rows.size < 200;
};

export const cleanupCompletedBackupImport = async (coordinator, slug, archiveId, progress, budget) => {
  const { storage } = coordinator.state;
  if (!progress.committedAuthority) fail('Only a committed restore can complete.');
  if (budget && budget.remaining < 32) return false;
  const groups = await coordinateWorkerGroupBackup({ env: coordinator.env, slug, sessionId: progress.manifest.sessionId,
    operation: 'finish', archiveId });
  if (!groups.ok) throw Object.assign(new Error(groups.error || 'Group restore completion is unavailable.'), { status: groups.status || 503 });
  if (!groups.complete) return false;
  const rawIndex = backupImportIndex(coordinator, slug, progress.manifest.answerStore);
  const index = budget ? budget.wrap(rawIndex) : rawIndex;
  const limit = Math.min(100, budget ? budget.remaining - 8 : 100);
  const staged = await index.list({ prefix: backupImportStagePrefix(slug, archiveId), limit });
  if (!Array.isArray(staged.keys)) throw new Error('Restore cleanup storage could not be read.');
  for (const { name } of staged.keys) await index.delete(name);
  if (staged.list_complete === false || !await clearBackupImportMetadata(storage, archiveId)) return false;
  const authority = { ...progress.committedAuthority, projectionPending: true, projectionPendingSinceMs: coordinator.now() };
  await storage.transaction(async (transaction) => {
    await transaction.put('session-config-authority', authority);
    await transaction.put('session-backup-import-completion', { archiveId, completedAt: coordinator.now(), counts: progress.counts,
      actor: progress.actor, revision: authority.revision, authzEpoch: readAuthorizationEpoch(authority.config),
      pageNumber: progress.pageNumber, pageHash: progress.pageHash });
    await transaction.delete(backupImportStateKey(archiveId));
    await transaction.delete(BACKUP_IMPORT_ACTIVE_KEY);
  });
  await coordinator.projectSessionConfigAuthority(authority);
  await coordinator.repairPendingSessionConfigProjection();
  return true;
};

export const assertNoActiveBackupImport = async (coordinator) => {
  const { storage } = coordinator.state;
  const archiveId = await storage.get(BACKUP_IMPORT_ACTIVE_KEY);
  const progress = archiveId && await storage.get(backupImportStateKey(archiveId));
  if (progress) throw Object.assign(new Error('A backup restore is in progress. Resume or abandon it first.'),
    { status: 409, reason: 'backup_restore_in_progress' });
};

// The target was empty before this archive. Its write-ahead journals include
// rows whose write completed just before an interruption or expired staging.
// Keep the lock until every imported row and temporary chunk has been removed.
const cleanup = async (coordinator, slug, archiveId, progress, budget) => {
  const { storage } = coordinator.state;
  const key = backupImportStateKey(archiveId);
  progress.abandoning = true;
  await storage.put(key, progress);
  const rawIndex = backupImportIndex(coordinator, slug, progress.manifest.answerStore);
  const index = budget ? budget.wrap(rawIndex) : rawIndex;
  const groups = await coordinateWorkerGroupBackup({ env: coordinator.env, slug, sessionId: progress.manifest.sessionId,
    operation: 'abandon', archiveId });
  if (!groups.ok) throw Object.assign(new Error(groups.error || 'Group restore cleanup is unavailable.'), { status: groups.status || 503 });
  budget?.consume(groups.operations || 0);
  if (!groups.complete) return false;
  const groupKv = budget ? budget.wrap(coordinator.env.GROUP_KV) : coordinator.env.GROUP_KV;
  const journal = await cleanupBackupImportJournal(storage, archiveId, {
    index, group: groupKv, durable: storage, r2: getStorageR2Binding(coordinator.env),
  });
  if (!journal.complete) return false;
  const staged = await index.list({ prefix: backupImportStagePrefix(slug, archiveId), limit: 200 });
  for (const { name } of staged.keys || []) await index.delete(name);
  if (staged.list_complete === false) return false;
  const descriptors = await storage.list({ prefix: `${key}:`, limit: 200 });
  for (const [name] of descriptors) await storage.delete(name);
  if (descriptors.size === 200) return false;
  await storage.delete(key);
  await storage.delete(BACKUP_IMPORT_ACTIVE_KEY);
  return true;
};

export const readActiveBackupImport = async (coordinator, slug, cleanExpired = true, budget) => {
  const { storage } = coordinator.state;
  const archiveId = await storage.get(BACKUP_IMPORT_ACTIVE_KEY);
  if (!archiveId) return null;
  const progress = await storage.get(backupImportStateKey(archiveId));
  if (!progress) return null;
  // 0.8.0 published the restored config before its cleanup and recorded only
  // configPublished. That config is live, so such a restore can only finish.
  if (progress.configPublished === true && !progress.committedAuthority) {
    progress.committedAuthority = await storage.get('session-config-authority');
    if (!progress.committedAuthority) fail('The published restore has no session authority; nothing was deleted.');
  }
  const expired = !Number.isFinite(progress.expiresAt) || progress.expiresAt <= coordinator.now();
  if (cleanExpired && (expired || progress.abandoning) && !progress.committedAuthority) {
    if (await cleanup(coordinator, slug, archiveId, progress, budget)) return null;
  }
  return { archiveId, progress };
};

export const readCompletedBackupImport = async (coordinator, payload) => {
  const receipt = await coordinator.state.storage.get('session-backup-import-completion');
  if (!receipt || receipt.actor !== payload.expectedAuthority?.actor ||
      (payload.archiveId && receipt.archiveId !== payload.archiveId) ||
      !Number.isFinite(receipt.completedAt) || receipt.completedAt + BACKUP_IMPORT_TTL_MS <= coordinator.now()) return null;
  const authority = await coordinator.readSessionConfigAuthority(sessionSlugStorageKey(payload.slug));
  // This receipt only recovers the handoff result; later configuration changes
  // end that access, and it never authorizes a new restore or other admin action.
  if (!authority || authority.revision !== receipt.revision ||
      readAuthorizationEpoch(authority.config) !== receipt.authzEpoch) return null;
  await coordinator.repairPendingSessionConfigProjection();
  const projected = await coordinator.env.GROUP_KV.get(`session:${normalizeWorkerSessionSlug(payload.slug)}:config`);
  if (projected == null) return null;
  return receipt;
};

export const controlCoordinatorBackupImport = async (coordinator, payload, abandon = false) => {
  const completed = abandon ? null : await readCompletedBackupImport(coordinator, payload);
  // The counts tell the admin page that the restore finished, not that none was started.
  if (completed) return Response.json({ ok: true, restore: null, ...(completed.counts ? { counts: completed.counts } : {}) });
  if (payload.completedOnly) return Response.json({ error: 'Admin authorization failed.' }, { status: 403 });
  await coordinator.assertSessionAuthority(payload, { allowRestore: true });
  const active = await readActiveBackupImport(coordinator, payload.slug, !abandon);
  // A 0.8.0 restore already handed its config to that config's admins.
  if (active?.progress.committedAuthority && !active.progress.configPublished &&
      active.progress.actor !== payload.expectedAuthority.actor) {
    fail('Only the importing admin can finish this restore.');
  }
  if (abandon) {
    if (!active || active.archiveId !== payload.archiveId || active.progress.committedAuthority) {
      fail('Only an uncommitted restore can be abandoned.');
    }
    const complete = await cleanup(coordinator, payload.slug, active.archiveId, active.progress);
    return Response.json({ ok: true, complete });
  }
  if (active && payload.archiveId && active.archiveId !== payload.archiveId) fail('Another backup restore is in progress. Check restore status.');
  if (active?.progress.committedAuthority &&
      await cleanupCompletedBackupImport(coordinator, payload.slug, active.archiveId, active.progress)) {
    return Response.json({ ok: true, restore: null, counts: active.progress.counts });
  }
  return Response.json({ ok: true, restore: active ? {
    archiveId: active.archiveId, inProgress: true, canAbandon: !active.progress.committedAuthority,
    cleaning: active.progress.abandoning === true || !!active.progress.committedAuthority, expiresAt: active.progress.expiresAt,
  } : null });
};
