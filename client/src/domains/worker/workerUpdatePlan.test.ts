import fs from 'node:fs';
import path from 'node:path';
import { compareReleases, planWorkerUpdate, type WorkerReleaseNote } from './workerUpdatePlan';
import releaseNotes from '../../variables/workerReleaseNotes.json';
import releasePin from '../../variables/workerReleasePin.json';

const PIN = { commit: 'a'.repeat(40), manifestSha256: 'b'.repeat(64) };
const OWN = 'c'.repeat(40);
const note = (release: string, more: Partial<WorkerReleaseNote> = {}): WorkerReleaseNote => ({
  release,
  date: '2026-01-01',
  canGoBack: true,
  changes: [`Change in ${release}.`],
  ...more,
});
const NOTES = [note('1.3.0'), note('1.2.0', { commit: PIN.commit }), note('1.1.0')];
const plan = (workerRelease: string, more = {}) =>
  planWorkerUpdate({
    workerRelease,
    appRelease: '1.3.0',
    siteCommit: OWN,
    siteBundleUrl: 'https://releases.test/own/sessionCorsWorker.bundle.js',
    siteManifestUrl: 'https://releases.test/own/worker-release-manifest.json',
    notes: NOTES,
    pin: PIN,
    ...more,
  });

test('releases compare by number, not by text', () => {
  expect(compareReleases('0.9.9', '0.9.10')).toBeLessThan(0);
  expect(compareReleases('1.0', '1.0.0')).toBe(0);
  expect(compareReleases('1.2.0', '1.1.9')).toBeGreaterThan(0);
});

test('the hosted site offers its own release and lists every change on the way', () => {
  const found = plan('1.1.0');
  expect(found.update).toEqual({
    release: '1.3.0',
    bundleUrl: 'https://releases.test/own/sessionCorsWorker.bundle.js',
    bundleManifestUrl: 'https://releases.test/own/worker-release-manifest.json',
  });
  expect(found.changes.map((entry) => entry.release)).toEqual(['1.3.0', '1.2.0']);
  expect(found.earlier).toBe(false);
});

test('a Worker older than the notes is told the list is not the whole story', () => {
  expect(plan('1.0.0').earlier).toBe(true);
  expect(plan('').changes).toHaveLength(3);
});

test('a Worker that is current or newer is offered no update', () => {
  expect(plan('1.3.0').update).toBeNull();
  expect(plan('1.4.0').update).toBeNull();
  expect(plan('1.4.0').changes).toEqual([]);
});

test('a build without its own commit offers the pinned release, held to its manifest hash', () => {
  const found = plan('1.1.0', { siteCommit: PIN.commit });
  expect(found.update).toMatchObject({ release: '1.2.0', manifestSha256: PIN.manifestSha256 });
  expect(found.changes.map((entry) => entry.release)).toEqual(['1.2.0']);
  expect(plan('1.1.0', { siteCommit: PIN.commit, notes: [note('1.3.0')] }).update).toBeNull();
});

test('a preview build, whose own commit has no published bundle, offers the pinned release', () => {
  const found = plan('1.1.0', { sitePublished: false });
  expect(found.update).toMatchObject({ release: '1.2.0', manifestSha256: PIN.manifestSha256 });
  expect(found.update?.bundleUrl).toContain(`worker-bundles-${PIN.commit}/sessionCorsWorker.bundle.js`);
  expect(found.update?.bundleManifestUrl).toContain(`worker-bundles-${PIN.commit}/worker-release-manifest.json`);
  expect(plan('1.2.0', { sitePublished: false }).update).toBeNull();
});

test('going back is offered to the pinned release only when every release since allows it', () => {
  expect(plan('1.3.0').back).toMatchObject({ release: '1.2.0', manifestSha256: PIN.manifestSha256 });
  expect(plan('1.3.0').back?.bundleUrl).toContain(`worker-bundles-${PIN.commit}/sessionCorsWorker.bundle.js`);
  expect(plan('1.2.0').back).toBeNull();
  expect(plan('1.4.0').back).toBeNull();
  const blocked = [note('1.3.0', { canGoBack: false }), ...NOTES.slice(1)];
  expect(plan('1.3.0', { notes: blocked }).back).toBeNull();
});

test('the notes file covers this release, newest first, and agrees with the pin', () => {
  const version = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../package.json'), 'utf8')).version;
  expect(releaseNotes[0].release).toBe(version);
  releaseNotes.forEach((entry, index) => {
    expect(entry.changes.length).toBeGreaterThan(0);
    if (index) expect(compareReleases(releaseNotes[index - 1].release, entry.release)).toBeGreaterThan(0);
  });
  // Without the pinned release's entry, a self-hosted site offers no update and no way back.
  const pinned = releaseNotes.filter((entry) => 'commit' in entry && entry.commit === releasePin.commit);
  expect(pinned).toHaveLength(1);
  expect(compareReleases(pinned[0].release, version)).toBeLessThan(0);
});
