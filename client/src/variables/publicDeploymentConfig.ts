// NOTE: The demo session uses a project-hosted worker hard-coded by default as https://demo-worker-030226.agalmic.workers.dev.
// All other OSS sessions are bring-your-own-worker.
// DEFAULT_SHARED_WORKER_URL still remains env-overridable; the hard-coded value is only the default.
// `/new` deploys through the deploy helper with a Cloudflare API token; native
// Cloudflare deployment is its token-free alternative.
// All public deployment URLs below remain env-overridable via REACT_APP_CE_* variables.

import { readPublicBoolEnv, readPublicEnv } from './publicEnv.js';
import { buildPublicRepoReleaseAssetUrl } from './publicRepoMetadata.js';
import workerReleasePin from './workerReleasePin.json';
import {
  buildCloudflareNativeDeployUrl,
  normalizeCloudflareNativeDeployCommit,
} from '../utilities/worker/cloudflareNativeDeploy.js';

const DEFAULT_PROJECT_DEPLOY_HELPER_URL = 'https://ce-deploy-helper.agalmic.workers.dev/';
const DEFAULT_DEMO_WORKER_URL = 'https://demo-worker-030226.agalmic.workers.dev';

export const DEFAULT_SHARED_WORKER_URL = readPublicEnv('REACT_APP_CE_SHARED_WORKER_URL', DEFAULT_DEMO_WORKER_URL);

export const DEPLOY_HELPER_URL = readPublicEnv('REACT_APP_CE_DEPLOY_HELPER_URL', DEFAULT_PROJECT_DEPLOY_HELPER_URL);

// Netlify injects COMMIT_REF in every context, but only production publishes its Worker.
// Other hosts can explicitly select a published commit without a Netlify context.
const netlifyContext = readPublicEnv('REACT_APP_CE_NETLIFY_CONTEXT');
export const SITE_COMMIT_IS_PUBLISHED = !netlifyContext || netlifyContext === 'production';

// Keep the native Cloudflare deploy, bundle and manifest on one immutable release.
// An invalid commit leaves all three defaults empty.
export const CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT = normalizeCloudflareNativeDeployCommit(
  SITE_COMMIT_IS_PUBLISHED
    ? readPublicEnv('REACT_APP_CE_CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT', workerReleasePin.commit)
    : workerReleasePin.commit,
);

/**
 * Whether Create deploys a Worker other than the pinned one: the hosted site's, built from the site's own commit.
 * A build with no commit of its own deploys the pinned Worker, of the release before this one.
 */
export const DEPLOYS_OWN_RELEASE_WORKER =
  !!CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT &&
  CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT !== normalizeCloudflareNativeDeployCommit(workerReleasePin.commit);

const WORKER_RELEASE_TAG = CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT
  ? `worker-bundles-${CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT}`
  : '';

export const WORKER_BUNDLE_URL = readPublicEnv(
  'REACT_APP_CE_WORKER_BUNDLE_URL',
  buildPublicRepoReleaseAssetUrl(WORKER_RELEASE_TAG, 'sessionCorsWorker.bundle.js'),
);

export const WORKER_RELEASE_MANIFEST_URL = readPublicEnv(
  'REACT_APP_CE_WORKER_RELEASE_MANIFEST_URL',
  buildPublicRepoReleaseAssetUrl(WORKER_RELEASE_TAG, 'worker-release-manifest.json'),
);

export const DEFAULT_EMBEDDED_DEPLOY_HELPER_ENABLED = readPublicBoolEnv(
  'REACT_APP_CE_DEFAULT_EMBEDDED_DEPLOY_HELPER_ENABLED',
  true,
);

export const CLOUDFLARE_NATIVE_DEPLOY_URL = buildCloudflareNativeDeployUrl({
  commit: CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT,
});
