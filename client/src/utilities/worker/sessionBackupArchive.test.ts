/** @jest-environment node */
import { createHash } from 'node:crypto';
import {
  backupBlob,
  checkBackup,
  compareBackupSummaries,
  fetchBackupPages,
  sha256OfBlob,
  type BackupPage,
} from './sessionBackupArchive';

const SLUG = 'town-hall';
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const item = (id: string, text: string, resource = 'responses') => {
  const bytes = Buffer.from(text);
  const half = Math.ceil(bytes.length / 2);
  return [
    { kind: 'record', key: `k:${id}`, id, resource, metadata: { id, resource } },
    { kind: 'payload', id, size: bytes.length, sha256: sha(bytes), chunkCount: 2, metadata: { id, resource } },
    { kind: 'chunk', id, index: 0, base64url: bytes.subarray(0, half).toString('base64url') },
    { kind: 'chunk', id, index: 1, base64url: bytes.subarray(half).toString('base64url') },
  ];
};
const SETTINGS = { configAuthority: { config: { sessionName: 'Town hall' } }, workerGroups: [] };
const SETTINGS_DIGEST = sha(Buffer.from(JSON.stringify(SETTINGS)));
const page = (pageNumber: number, entries: unknown[], complete: boolean, counts = {}): BackupPage => ({
  ok: true,
  archiveId: 'archive-1',
  pageNumber,
  nextCursor: complete ? '' : `cursor-${pageNumber + 1}`,
  snapshotDigest: SETTINGS_DIGEST,
  ...(pageNumber === 0 ? { coordinator: structuredClone(SETTINGS) } : {}),
  entries,
  manifest: {
    type: 'ce_session_backup',
    version: 1,
    sessionSlug: SLUG,
    sessionId: `0x${'1'.repeat(32)}`,
    complete,
    counts: { records: 0, payloads: 0, owners: 0, hidden: 0, bytes: 0, ...counts },
  } as BackupPage['manifest'],
});
const goodBackup = () => [
  page(0, [{ kind: 'owner', key: 'o:1', value: '1' }, ...item('a1', 'first answer')], false),
  page(1, [...item('a2', 'second answer'), ...item('q1', 'a question', 'questions')], true, {
    records: 3,
    payloads: 3,
    owners: 1,
    bytes: 35,
  }),
];

test('a complete backup passes its check and reports what it holds', async () => {
  await expect(checkBackup(goodBackup(), SLUG)).resolves.toEqual({
    records: { responses: 2, questions: 1 },
    items: 3,
    owners: 1,
    hidden: 0,
    bytes: 35,
    chats: 0,
    settingsDigest: SETTINGS_DIGEST,
    contentDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
});

test('a backup that is incomplete, mixed, damaged or miscounted fails its check', async () => {
  await expect(checkBackup([], SLUG)).rejects.toThrow(/empty/);
  await expect(checkBackup(goodBackup().slice(0, 1), SLUG)).rejects.toThrow(/not complete/);
  await expect(checkBackup(goodBackup(), 'another-session')).rejects.toThrow(/do not belong together/);
  const mixed = goodBackup();
  mixed[1].archiveId = 'archive-2';
  await expect(checkBackup(mixed, SLUG)).rejects.toThrow(/do not belong together/);
  const damaged = goodBackup();
  (damaged[0].entries as { base64url?: string }[])[3].base64url = Buffer.from('fIrst ').toString('base64url');
  await expect(checkBackup(damaged, SLUG)).rejects.toThrow(/damaged/);
  const missingPiece = goodBackup();
  (missingPiece[0].entries as unknown[]).pop();
  await expect(checkBackup(missingPiece, SLUG)).rejects.toThrow(/damaged/);
  const miscounted = goodBackup();
  (miscounted[1].manifest as unknown as { counts: { records: number } }).counts.records = 4;
  await expect(checkBackup(miscounted, SLUG)).rejects.toThrow(/counts/);
  const alteredSettings = goodBackup();
  (alteredSettings[0].coordinator as typeof SETTINGS).configAuthority.config.sessionName = 'Another';
  await expect(checkBackup(alteredSettings, SLUG)).rejects.toThrow(/damaged/);
  const noSettings = goodBackup();
  delete noSettings[0].coordinator;
  await expect(checkBackup(noSettings, SLUG)).rejects.toThrow(/damaged/);
  const otherDigest = goodBackup();
  otherDigest[1].snapshotDigest = 'f'.repeat(64);
  await expect(checkBackup(otherDigest, SLUG)).rejects.toThrow(/do not belong together/);
  const lostOwner = goodBackup();
  (lostOwner[0].entries as unknown[]).shift();
  await expect(checkBackup(lostOwner, SLUG)).rejects.toThrow(/counts/);
});

test('agent chats stored in segments are counted against the totals the Worker gives', async () => {
  const withChats = (groupChats: unknown[], groupHistories = 1) => {
    const pages = goodBackup();
    pages.forEach((entry) => Object.assign(entry.manifest, { historyCount: 3, groupHistories }));
    (pages[0].entries as unknown[]).push({ kind: 'history', entries: [{ id: '2' }, { id: '3' }] });
    (pages[1].entries as unknown[]).push(
      { kind: 'history', entries: [{ id: '1' }] },
      { kind: 'history', groupId: 'g1', total: 2, entries: groupChats },
    );
    return pages;
  };
  await expect(checkBackup(withChats([{ id: '1' }, { id: '2' }]), SLUG)).resolves.toMatchObject({ chats: 5 });
  await expect(checkBackup(withChats([{ id: '2' }]), SLUG)).rejects.toThrow(/counts/);
  // The Worker says how many groups have chats: a backup with all of one group's chats gone, or with a group's
  // chats it never announced, is refused.
  await expect(checkBackup(withChats([{ id: '1' }, { id: '2' }], 2), SLUG)).rejects.toThrow(/counts/);
  await expect(checkBackup(withChats([{ id: '1' }, { id: '2' }], 0), SLUG)).rejects.toThrow(/counts/);
  const noSegments = goodBackup();
  noSegments.forEach((entry) => Object.assign(entry.manifest, { historyCount: 3 }));
  await expect(checkBackup(noSegments, SLUG)).rejects.toThrow(/counts/);
});

test('large settings travel as a stored item and are held to the same digest', async () => {
  const bytes = Buffer.from(JSON.stringify(SETTINGS));
  const chunked = (sha256: string) => {
    const pages = goodBackup();
    pages[0].coordinator = { chunked: true, sha256: SETTINGS_DIGEST };
    (pages[0].entries as unknown[]).push(
      { kind: 'payload', id: 'coordinator', target: 'coordinator', size: bytes.length, sha256, chunkCount: 1 },
      { kind: 'chunk', id: 'coordinator', target: 'coordinator', index: 0, base64url: bytes.toString('base64url') },
    );
    return pages;
  };
  await expect(checkBackup(chunked(SETTINGS_DIGEST), SLUG)).resolves.toMatchObject({ items: 3 });
  const missing = goodBackup();
  missing[0].coordinator = { chunked: true, sha256: SETTINGS_DIGEST };
  await expect(checkBackup(missing, SLUG)).rejects.toThrow(/damaged/);
});

test('two summaries of an unchanged session compare equal, and each difference is named', async () => {
  const before = await checkBackup(goodBackup(), SLUG);
  expect(compareBackupSummaries(before, before)).toEqual([]);
  const after = { ...before, records: { responses: 1, questions: 1, context: 1 }, items: 2, settingsDigest: 'other' };
  expect(compareBackupSummaries(before, after)).toEqual([
    'context: 0 before, 1 after',
    'responses: 2 before, 1 after',
    'Stored items: 3 before, 2 after',
    'Settings, keys, groups or agent chats changed.',
  ]);
});

test('pages are fetched in order, through the group snapshot wait, until the last one', async () => {
  const replies: unknown[] = [{ preparing: true, nextCursor: 'prep-1' }, ...goodBackup()];
  const cursors: unknown[] = [];
  const pages: BackupPage[] = [];
  await fetchBackupPages({
    request: async (action, body) => {
      expect(action).toBe('export-session-backup');
      cursors.push(body.cursor);
      return replies.shift();
    },
    slug: SLUG,
    pages,
  });
  expect(cursors).toEqual(['', 'prep-1', 'cursor-1']);
  expect(pages.map((entry) => entry.pageNumber)).toEqual([0, 1]);
});

test('a session that changed during the export asks for a restart', async () => {
  const pages: BackupPage[] = [];
  await expect(
    fetchBackupPages({
      request: async () => ({ complete: false, reason: 'backup_session_changed', error: 'Export again.' }),
      slug: SLUG,
      pages,
    }),
  ).rejects.toMatchObject({ reason: 'backup_session_changed' });
  await expect(
    fetchBackupPages({ request: async () => ({ ...goodBackup()[1] }), slug: SLUG, pages: [] }),
  ).rejects.toThrow(/invalid backup page/);
});

test('the saved file is the pages one a line, and its hash is stable', async () => {
  const blob = backupBlob(goodBackup());
  expect((await blob.text()).trim().split('\n')).toHaveLength(2);
  expect(await sha256OfBlob(blob)).toBe(await sha256OfBlob(backupBlob(goodBackup())));
  expect(await sha256OfBlob(blob)).toMatch(/^[0-9a-f]{64}$/);
});

test.each([
  { id: 'a1', index: -1 },
  { id: 'a1', index: 0 },
  { id: 'a1', index: 1.1 },
  { id: 'a1', index: '1' },
  { id: 'orphan', index: 0 },
  { id: 'a1', index: 2 },
  { id: 'a1', index: 0, base64url: '***' },
])('rejects malformed or unclaimed backup pieces %j', async (extra) => {
  const pages = goodBackup();
  (pages[0].entries as unknown[]).push({ kind: 'chunk', base64url: 'YQ', ...extra });
  await expect(checkBackup(pages, SLUG)).rejects.toThrow(/damaged/);
});

test('the update check catches a same-size replacement but tolerates reordered pages of items', async () => {
  const original = await checkBackup(goodBackup(), SLUG);
  const edited = goodBackup();
  edited[0].entries = [{ kind: 'owner', key: 'o:1', value: '1' }, ...item('a1', 'other answer')];
  const replacement = await checkBackup(edited, SLUG);
  expect(replacement.bytes).toBe(original.bytes);
  expect(compareBackupSummaries(original, replacement)).toEqual(['Stored content changed.']);
  const rearranged = goodBackup();
  for (const page of rearranged) page.entries = [...(page.entries as unknown[])].reverse();
  expect(compareBackupSummaries(original, await checkBackup(rearranged, SLUG))).toEqual([]);
});

test('the update check catches changed ownership even with the same totals', async () => {
  const original = await checkBackup(goodBackup(), SLUG);
  const edited = goodBackup();
  edited[0].entries = [{ kind: 'owner', key: 'o:1', value: '2' }, ...item('a1', 'first answer')];
  expect(compareBackupSummaries(original, await checkBackup(edited, SLUG))).toEqual(['Stored content changed.']);
});

test('moving a payload to another page and changing chunk boundaries preserves its contents', async () => {
  const before = await checkBackup(goodBackup(), SLUG);
  const pages = goodBackup();
  const payload = (pages[0].entries as unknown[]).splice(2) as Record<string, unknown>[];
  (pages[1].entries as unknown[]).push(
    { ...payload[0], chunkCount: 1 },
    {
      kind: 'chunk',
      id: 'a1',
      index: 0,
      base64url: Buffer.from('first answer').toString('base64url'),
    },
  );
  expect(compareBackupSummaries(before, await checkBackup(pages, SLUG))).toEqual([]);
});

test.each(['', 'group-1'])('compares individual chats in scope %s independently of page segments', async (groupId) => {
  const withChats = (messages: string[], split = false) => {
    const pages = goodBackup();
    const entries = messages.map((text, id) => ({ id, text }));
    pages.forEach((p) => Object.assign(p.manifest, groupId ? { groupHistories: 1 } : { historyCount: entries.length }));
    const segment = { kind: 'history', groupId, total: entries.length };
    (pages[0].entries as unknown[]).push({ ...segment, entries: split ? entries.slice(1) : entries });
    if (split) (pages[1].entries as unknown[]).push({ ...segment, entries: entries.slice(0, 1) });
    return checkBackup(pages, SLUG);
  };
  const before = await withChats(['one', 'two']);
  expect(compareBackupSummaries(before, await withChats(['one', 'two'], true))).toEqual([]);
  expect(compareBackupSummaries(before, await withChats(['one', 'six']))).toEqual(['Stored content changed.']);
  expect(compareBackupSummaries(before, await withChats(['one', 'six', 'new']))).toContain('Stored content changed.');
});
