/** @file Which Session Worker release this site can update a Worker to, or take it back to, and what changes. */
import {
  CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT,
  WORKER_BUNDLE_URL,
  WORKER_RELEASE_MANIFEST_URL,
} from '../../variables/publicDeploymentConfig';
import { buildPublicRepoReleaseAssetUrl } from '../../variables/publicRepoMetadata';
import releaseNotes from '../../variables/workerReleaseNotes.json';
import releasePin from '../../variables/workerReleasePin.json';

export const WORKER_SELF_UPDATE_FEATURE = 'worker_self_update_v1';

/** One release's entry in workerReleaseNotes.json, newest first. */
export type WorkerReleaseNote = {
  release: string;
  date: string;
  /** The public commit whose `worker-bundles-<commit>` release holds this Worker; known once it is published. */
  commit?: string;
  /** Whether a Worker on this release can be taken back to the release before it without losing sight of data. */
  canGoBack: boolean;
  changes: string[];
};
export type WorkerReleaseTarget = {
  release: string;
  bundleUrl: string;
  bundleManifestUrl: string;
  /** Set when this site pins the release; the Worker then refuses any other manifest. */
  manifestSha256?: string;
};
export type WorkerUpdatePlan = {
  update: WorkerReleaseTarget | null;
  back: WorkerReleaseTarget | null;
  /** The entries an update brings, newest first. */
  changes: WorkerReleaseNote[];
  /** The Worker is older than the oldest entry, so the list is not the whole story. */
  earlier: boolean;
};

export const compareReleases = (left: string, right: string): number => {
  const a = left.split('.').map(Number);
  const b = right.split('.').map(Number);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (a[index] || 0) - (b[index] || 0);
    if (difference) return difference;
  }
  return 0;
};

type PlanInput = {
  /** The release the Worker reports; empty when it reports none. */
  workerRelease: string;
  /** This site's own release. */
  appRelease: string;
  /** The commit this site takes Worker bundles from: its own on the hosted site, else the pinned one. */
  siteCommit?: string;
  siteBundleUrl?: string;
  siteManifestUrl?: string;
  notes?: WorkerReleaseNote[];
  pin?: { commit: string; manifestSha256: string };
};

export const planWorkerUpdate = ({
  workerRelease,
  appRelease,
  siteCommit = CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT,
  siteBundleUrl = WORKER_BUNDLE_URL,
  siteManifestUrl = WORKER_RELEASE_MANIFEST_URL,
  notes = releaseNotes,
  pin = releasePin,
}: PlanInput): WorkerUpdatePlan => {
  const running = workerRelease || '0';
  const pinned = notes.find((note) => note.commit === pin.commit);
  // A site built from a published commit offers its own release; any other build offers the pinned one.
  const siteIsPin = siteCommit === pin.commit;
  const siteRelease = siteIsPin ? pinned?.release || '' : appRelease;
  const update =
    siteRelease && siteBundleUrl && siteManifestUrl && compareReleases(running, siteRelease) < 0
      ? {
          release: siteRelease,
          bundleUrl: siteBundleUrl,
          bundleManifestUrl: siteManifestUrl,
          ...(siteIsPin ? { manifestSha256: pin.manifestSha256 } : {}),
        }
      : null;
  const changes = update
    ? notes.filter(
        (note) => compareReleases(note.release, running) > 0 && compareReleases(note.release, update.release) <= 0,
      )
    : [];
  // Back to the pinned release, when every release since allows it. A release this file does not know never does.
  const since = pinned ? notes.filter((note) => compareReleases(note.release, pinned.release) > 0) : [];
  const steps = since.filter((note) => compareReleases(note.release, running) <= 0);
  const back =
    pinned && steps.length && steps[0].release === running && steps.every((note) => note.canGoBack)
      ? {
          release: pinned.release,
          bundleUrl: buildPublicRepoReleaseAssetUrl(`worker-bundles-${pin.commit}`, 'sessionCorsWorker.bundle.js'),
          bundleManifestUrl: buildPublicRepoReleaseAssetUrl(
            `worker-bundles-${pin.commit}`,
            'worker-release-manifest.json',
          ),
          manifestSha256: pin.manifestSha256,
        }
      : null;
  return { update, back, changes, earlier: !!update && !notes.some((note) => note.release === workerRelease) };
};
