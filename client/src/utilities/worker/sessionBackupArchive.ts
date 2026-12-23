/** @file A session backup as the Worker exports it: fetching its pages, checking them, and saving them as one file. */
import { stableCanonicalSerialize } from '@ce-shared/canonicalJson.mjs';
import { tr } from '../i18n/translate';

export type BackupPage = {
  ok: boolean;
  archiveId: string;
  pageNumber: number;
  nextCursor: string;
  manifest: { type: string; version: number; sessionSlug: string; sessionId: string; complete: boolean };
  [key: string]: unknown;
};
export type BackupRequest = (action: string, body: Record<string, unknown>) => Promise<unknown>;
/** What a checked backup holds; two backups of an unchanged session give equal summaries. */
export type BackupSummary = {
  /** Stored records by kind: `responses`, `questions`, `context`, and so on. */
  records: Record<string, number>;
  items: number;
  owners: number;
  hidden: number;
  bytes: number;
  /** Agent chats stored apart from the settings, for the session and for each group. */
  chats: number;
  /** Fingerprint of the session's settings, keys, groups and its shorter agent chat histories. */
  settingsDigest: string;
  /** Verified payload hashes, records and segmented chats, independent of chunk and page boundaries. */
  contentDigest: string;
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export const isBackupPage = (value: unknown, slug: string): value is BackupPage => {
  const page = record(value);
  const manifest = record(page.manifest);
  return (
    page.ok === true &&
    typeof page.archiveId === 'string' &&
    Number.isSafeInteger(page.pageNumber) &&
    typeof page.nextCursor === 'string' &&
    manifest.type === 'ce_session_backup' &&
    // Version 2: a session that keeps its answers in its coordinator.
    (manifest.version === 1 || manifest.version === 2) &&
    manifest.sessionSlug === (slug || 'general') &&
    /^0x[0-9a-f]{32}$/.test(String(manifest.sessionId)) &&
    typeof manifest.complete === 'boolean' &&
    Array.isArray(page.entries)
  );
};

/** The Worker reasons that mean an export cannot continue and must start again. */
export const backupMustRestart = (failure: unknown): boolean =>
  ['backup_session_changed', 'backup_cursor_invalid'].includes(String(record(failure).reason));

/**
 * Fetches the rest of a backup into `pages`, which may already hold its first pages. Throws with the Worker's
 * `reason` when the export must start again.
 */
export const fetchBackupPages = async ({
  request,
  slug,
  pages,
  onStatus = () => {},
}: {
  request: BackupRequest;
  slug: string;
  pages: BackupPage[];
  onStatus?: (status: string) => void;
}): Promise<void> => {
  for (;;) {
    onStatus(tr('Downloading page {page}…', { page: pages.length + 1 }));
    const last = pages.at(-1);
    let cursor = last?.nextCursor || '';
    let value: unknown;
    for (;;) {
      value = await request('export-session-backup', { cursor });
      const preparation = record(value);
      if (preparation.preparing !== true) break;
      if (typeof preparation.nextCursor !== 'string' || preparation.nextCursor === cursor)
        throw new Error(tr('The group snapshot did not advance. Restart the download.'));
      cursor = preparation.nextCursor;
      onStatus(tr('Preparing the group snapshot…'));
    }
    if (backupMustRestart(value))
      throw Object.assign(new Error(String(record(value).error)), { reason: record(value).reason });
    if (
      !isBackupPage(value, slug) ||
      value.pageNumber !== pages.length ||
      (last && value.archiveId !== last.archiveId) ||
      (!value.manifest.complete && !value.nextCursor) ||
      (last && value.nextCursor && value.nextCursor === last.nextCursor)
    )
      throw new Error(tr('The Worker returned an invalid backup page. Restart the download.'));
    pages.push(value);
    if (value.manifest.complete) return;
  }
};

export const backupBlob = (pages: BackupPage[]): Blob =>
  new Blob(
    pages.map((page) => `${JSON.stringify(page)}\n`),
    { type: 'application/x-ndjson' },
  );

export const backupFileName = (slug: string, partial = false): string =>
  `${slug || 'general'}-backup${partial ? '.partial' : ''}.jsonl`;

export const saveBackupFile = (pages: BackupPage[], slug: string, partial = false): void => {
  const url = URL.createObjectURL(backupBlob(pages));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = backupFileName(slug, partial);
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

const hex = (bytes: ArrayBuffer): string =>
  Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('');

export const sha256OfBlob = async (blob: Blob): Promise<string> =>
  hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()));

const fromBase64url = (value: string): Uint8Array => {
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
};

/**
 * Checks a whole backup without the network: one archive, pages in order, the last one complete, every stored item
 * rebuilt from its pieces with the size and SHA-256 the Worker recorded, and the counts the Worker reported. Throws
 * naming what is wrong; returns what the backup holds.
 */
export const checkBackup = async (pages: BackupPage[], slug: string): Promise<BackupSummary> => {
  const bad = (what: string) => new Error(tr('The backup failed its check: {what}', { what }));
  if (!pages.length) throw bad(tr('it is empty.'));
  pages.forEach((page, index) => {
    if (!isBackupPage(page, slug) || page.pageNumber !== index || page.archiveId !== pages[0].archiveId)
      throw bad(tr('its pages do not belong together.'));
    if (page.manifest.complete !== (index === pages.length - 1)) throw bad(tr('it is not complete.'));
  });
  const summary: BackupSummary = {
    records: {},
    items: 0,
    owners: 0,
    hidden: 0,
    bytes: 0,
    chats: 0,
    settingsDigest: '',
    contentDigest: '',
  };
  const last = pages[pages.length - 1];
  const digest = String(last.snapshotDigest || '');
  if (!/^[0-9a-f]{64}$/.test(digest) || pages.some((page) => page.snapshotDigest !== digest))
    throw bad(tr('its pages do not belong together.'));
  const pieces = new Map<string, Map<number, Uint8Array>>();
  const content: string[] = [];
  const payloadKeys = new Set<string>();
  const headers: Record<string, unknown>[] = [];
  const counted = { records: 0, payloads: 0, owners: 0, hidden: 0, bytes: 0 };
  // Chats arrive in segments: the session's, then each group's, which says how many that group has in all.
  const chats = new Map<string, { found: number; total: number }>();
  const historyCount = record(last.manifest).historyCount;
  if (typeof historyCount === 'number') chats.set('', { found: 0, total: historyCount });
  for (const page of pages) {
    for (const raw of page.entries as unknown[]) {
      const entry = record(raw);
      const key = `${String(entry.target || '')}:${String(entry.id)}`;
      // Compare the contents across exports even when an edit leaves the totals unchanged.
      // Chunk boundaries may vary. The payload digest is checked against the bytes below.
      if (entry.kind === 'payload' && !entry.target) {
        content.push(stableCanonicalSerialize(['payload', entry.id, entry.sha256, entry.metadata]));
      } else if (entry.kind === 'record' || entry.kind === 'owner' || entry.kind === 'hidden') {
        content.push(stableCanonicalSerialize(entry));
      }
      if (entry.kind === 'chunk') {
        const list = pieces.get(key) || new Map<number, Uint8Array>();
        const { index, base64url } = entry;
        if (
          typeof index !== 'number' ||
          !Number.isSafeInteger(index) ||
          index < 0 ||
          list.has(index) ||
          typeof base64url !== 'string' ||
          !/^[a-zA-Z0-9_-]*$/.test(base64url)
        ) {
          throw bad(tr('a stored item is damaged.'));
        }
        try {
          list.set(index, fromBase64url(base64url));
        } catch {
          throw bad(tr('a stored item is damaged.'));
        }
        pieces.set(key, list);
      } else if (entry.kind === 'payload') {
        if (payloadKeys.has(key)) throw bad(tr('a stored item is damaged.'));
        payloadKeys.add(key);
        headers.push(entry);
        if (!entry.target) {
          counted.payloads += 1;
          counted.bytes += Number(entry.size) || 0;
        }
      } else if (entry.kind === 'owner') {
        counted.owners += 1;
      } else if (entry.kind === 'hidden') {
        counted.hidden += 1;
      } else if (entry.kind === 'history') {
        const scope = String(entry.groupId || '');
        const total = scope ? Number(entry.total) : Number(record(page.manifest).historyCount);
        const seen = chats.get(scope) || { found: 0, total };
        const segment = Array.isArray(entry.entries) ? entry.entries : [];
        for (const chat of segment) content.push(stableCanonicalSerialize(['history', scope, chat]));
        seen.found += segment.length;
        chats.set(scope, seen);
      } else if (entry.kind === 'record') {
        const resource = String(entry.resource || 'other');
        summary.records[resource] = (summary.records[resource] || 0) + 1;
        counted.records += 1;
      }
    }
  }
  for (const header of headers) {
    const key = `${String(header.target || '')}:${String(header.id)}`;
    const chunks = pieces.get(key) || new Map<number, Uint8Array>();
    if (chunks.size !== header.chunkCount) throw bad(tr('a stored item is damaged.'));
    const parts: Uint8Array[] = [];
    for (let index = 0; index < chunks.size; index += 1) {
      const chunk = chunks.get(index);
      if (!chunk) throw bad(tr('a stored item is damaged.'));
      parts.push(chunk);
    }
    pieces.delete(key);
    const size = parts.reduce((total, part) => total + part.length, 0);
    if (size !== Number(header.size) || (await sha256OfBlob(new Blob(parts as BlobPart[]))) !== header.sha256)
      throw bad(tr('a stored item is damaged.'));
  }
  if (pieces.size) throw bad(tr('a stored item is damaged.'));
  // The settings, keys and groups travel in the first page, or as a stored item when they are large; either way they
  // must hash to the digest every page carries.
  const snapshot = pages[0].coordinator;
  const settingsIntact =
    record(snapshot).chunked === true
      ? record(snapshot).sha256 === digest &&
        headers.some((header) => header.target === 'coordinator' && header.sha256 === digest)
      : !!snapshot && (await sha256OfBlob(new Blob([JSON.stringify(snapshot)]))) === digest;
  if (!settingsIntact) throw bad(tr('a stored item is damaged.'));
  const counts = record(record(last.manifest).counts);
  const miscounted = (Object.keys(counted) as (keyof typeof counted)[]).some((key) => counts[key] !== counted[key]);
  // The Worker also says how many groups have chats, so a group that lost every one of its chats shows too.
  const groupsWithChats = [...chats.keys()].filter(Boolean).length;
  const groupsExpected = Number(record(last.manifest).groupHistories) || 0;
  if (
    miscounted ||
    groupsWithChats !== groupsExpected ||
    [...chats.values()].some(({ found, total }) => found !== total)
  )
    throw bad(tr('its counts do not match what the Worker reported.'));
  summary.items = counted.payloads;
  summary.owners = counted.owners;
  summary.hidden = counted.hidden;
  summary.bytes = counted.bytes;
  summary.chats = [...chats.values()].reduce((sum, { found }) => sum + found, 0);
  summary.settingsDigest = digest;
  summary.contentDigest = await sha256OfBlob(new Blob([JSON.stringify(content.sort())]));
  return summary;
};

/** What differs between two summaries, as plain lines; empty when the session reads the same. */
export const compareBackupSummaries = (before: BackupSummary, after: BackupSummary): string[] => {
  const lines: string[] = [];
  const differ = (label: string, was: number, now: number) => {
    if (was !== now) lines.push(tr('{label}: {before} before, {after} after', { label, before: was, after: now }));
  };
  for (const resource of [...new Set([...Object.keys(before.records), ...Object.keys(after.records)])].sort())
    differ(resource, before.records[resource] || 0, after.records[resource] || 0);
  differ(tr('Stored items'), before.items, after.items);
  differ(tr('Owner records'), before.owners, after.owners);
  differ(tr('Hidden items'), before.hidden, after.hidden);
  differ(tr('Stored bytes'), before.bytes, after.bytes);
  differ(tr('Agent chats'), before.chats, after.chats);
  if (before.contentDigest !== after.contentDigest) lines.push(tr('Stored content changed.'));
  if (before.settingsDigest !== after.settingsDigest) lines.push(tr('Settings, keys, groups or agent chats changed.'));
  return lines;
};
