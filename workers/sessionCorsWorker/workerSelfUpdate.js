// Replaces this Worker's own code with a newer release, in place, keeping its
// bindings, secrets and stored data. The admin sends a Cloudflare API token for
// the account that hosts the Worker; it is used for this request only and never
// stored or logged. Nothing but the script is written: no KV, no secret, no
// settings, no storage migration.
import {
  buildBundleDiagnostics,
  cfFetch,
  lookupCloudflareAccount,
} from '../shared/deployHelperCore.mjs';
import { fetchArtifactText, MAX_MANIFEST_BYTES } from '../shared/artifactFetch.mjs';
import {
  deriveWorkerReleaseManifestUrl,
  normalizeWorkerBundleSha256,
  readWorkerBundleDigestFromManifest,
} from '../shared/workerReleaseManifest.mjs';

export const WORKER_SELF_UPDATE_FEATURE = 'worker_self_update_v1';

const BUNDLE_SHA256_BINDING = 'CE_BUNDLE_SHA256';
const BUNDLE_URL_BINDING = 'WORKER_BUNDLE_URL';
const BUNDLE_MANIFEST_URL_BINDING = 'WORKER_BUNDLE_MANIFEST_URL';
const DEPLOYMENT_ID_BINDING = 'CE_DEPLOYMENT_ID';
const SESSION_SLUG_BINDING = 'DEFAULT_SESSION_SLUG';
const COORDINATOR_CLASS = 'SessionWriteCoordinator';
// The binding types a Session Worker is deployed with. Cloudflare's upload
// keeps a previous binding only when its type is named, so a Worker holding
// any other type is refused before anything changes.
const KEPT_BINDING_TYPES = Object.freeze([
  'kv_namespace', 'durable_object_namespace', 'r2_bucket', 'secret_text', 'plain_text', 'ai',
  // The optional queue for agents' answers (AGENT_RESPONSE_QUEUE).
  'queue',
]);
// Settings a script upload would reset by leaving them out.
const CARRIED_SETTINGS = Object.freeze(['observability', 'placement', 'limits', 'logpush', 'tail_consumers']);
const DEFAULT_COMPATIBILITY_DATE = '2024-09-02';
const STRICT_FETCH_FLAG = 'global_fetch_strictly_public';
const DEFAULT_COMPATIBILITY_FLAGS = Object.freeze(['nodejs_compat', STRICT_FETCH_FLAG]);
// A release is this project's own: an asset of a `worker-bundles-<commit>`
// release of its public repository on GitHub, and nothing else. An admin key
// with a Cloudflare token must not be able to install code from anywhere.
const CANONICAL_REPOSITORY = 'AgalmicSoftware/context-engine';
const RELEASE_ASSET = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/releases\/download\/worker-bundles-([a-f0-9]{40})\/(sessionCorsWorker\.bundle\.js|worker-release-manifest\.json)$/;
// GitHub serves a release asset by a redirect to one of its own asset hosts.
const RELEASE_HOSTS = Object.freeze(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']);
const releaseAsset = (url) => {
  const [, repository = '', commit = '', file = ''] = RELEASE_ASSET.exec(url) || [];
  return { repository, commit, file };
};
// A copy of the project that publishes its own releases records one on the
// Workers it deploys, in WORKER_BUNDLE_URL: a setting only someone who can
// already change the Worker's code can write. A Worker with no such record
// takes this project's releases. The request never names the repository.
export const workerReleaseRepository = (env = {}) => releaseAsset(text(env.WORKER_BUNDLE_URL)).repository || CANONICAL_REPOSITORY;

const CONFIRM_DELAYS_MS = Object.freeze([500, 1000, 2000, 3000]);
// An upload Cloudflare accepted is live; its settings can take longer to show
// it, and the check for lost bindings needs them.
const ACCEPTED_CONFIRM_DELAYS_MS = Object.freeze([...CONFIRM_DELAYS_MS, 4000, 5000, 5000]);

const text = (value) => (typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim());
const refuse = (status, reason, error, extra = {}) => ({ ok: false, status, body: { error, reason, ...extra } });
const bindingsOf = (settings) => (Array.isArray(settings?.data?.result?.bindings) ? settings.data.result.bindings : []);
const plainValue = (bindings, name) => text(bindings.find((binding) => binding?.name === name && binding?.type === 'plain_text')?.text);
const bindingKey = (binding) => `${text(binding?.name)}:${text(binding?.type)}`;
const tokenRefused = (result) => [401, 403].includes(Number(result?.status || 0));
// A reply that does not prove the upload was refused: it may have been applied.
const uncertain = (result) => {
  const status = Number(result?.status || 0);
  return !status || status >= 500 || [408, 409, 412, 425, 429, 499].includes(status);
};

/** The script name of a workers.dev address, `<name>.<subdomain>.workers.dev`; empty for any other host. */
export const workerNameFromUrl = (url) => {
  try {
    const labels = new URL(url).hostname.toLowerCase().split('.');
    return labels.length === 4 && labels.slice(2).join('.') === 'workers.dev' && /^[a-z0-9][a-z0-9-]*$/.test(labels[0])
      ? labels[0]
      : '';
  } catch {
    return '';
  }
};

const sha256OfText = async (value) => Array.from(
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
  (byte) => byte.toString(16).padStart(2, '0'),
).join('');

// The bundle a release names. A site that pins a release knows its manifest's
// hash; a manifest with any other hash is refused before it is read.
const readReleaseBundleDigest = async ({ bundleManifestUrl, manifestSha256, release, fetchImpl }) => {
  let manifestText = '';
  try {
    manifestText = await fetchArtifactText(bundleManifestUrl, { fetchImpl, maxBytes: MAX_MANIFEST_BYTES, accept: 'application/json', allowedHosts: RELEASE_HOSTS });
  } catch (error) {
    return refuse(502, 'update_manifest_unread', `Could not fetch the release manifest: ${text(error?.message || error)}`);
  }
  if (manifestSha256 && await sha256OfText(manifestText) !== manifestSha256) {
    return refuse(409, 'update_manifest_mismatch', 'The release manifest is not the one this site names.');
  }
  let read = { ok: false, error: 'The release manifest is not JSON.' };
  try {
    const manifest = JSON.parse(manifestText);
    // The manifest must say it was built from the repository and commit its address names.
    if (text(manifest?.source?.repository) !== release.repository || text(manifest?.source?.commit) !== release.commit) {
      return refuse(409, 'update_release_not_allowed', 'The release manifest was not built from the release its address names.');
    }
    read = readWorkerBundleDigestFromManifest(manifest, { artifactFile: 'sessionCorsWorker.bundle.js', artifactKind: 'session-cors-worker' });
  } catch { /* keeps the not-JSON refusal */ }
  return read.ok ? read : refuse(502, 'update_manifest_unread', read.error);
};

const activeVersionId = (deployments) => {
  const versions = deployments?.data?.result?.deployments?.[0]?.versions;
  if (!Array.isArray(versions) || versions.length !== 1 || Number(versions[0]?.percentage) !== 100) return '';
  return text(versions[0]?.version_id);
};

export const executeWorkerSelfUpdate = async ({
  apiToken,
  requestUrl,
  body = {},
  env = {},
  fetchImpl = globalThis.fetch,
  wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
} = {}) => {
  const token = text(apiToken);
  if (!token) return refuse(400, 'update_token_missing', 'Enter a Cloudflare API token for the account that hosts this session.');
  // A token goes into a request header. A value that cannot would make the
  // runtime's own error quote it, so it is refused here, unquoted.
  if (!/^[\x21-\x7e]+$/.test(token)) return refuse(400, 'update_token_rejected', 'That is not a Cloudflare API token: it has spaces, line breaks or other characters a token never has.');
  const manifestSha256 = normalizeWorkerBundleSha256(body.manifestSha256);
  const askedBundle = normalizeWorkerBundleSha256(body.targetBundleSha256);
  const bundleUrl = text(body.bundleUrl);
  const bundleManifestUrl = text(body.bundleManifestUrl);
  // The manifest must sit beside the bundle, as in a published release. A hash
  // of the manifest or the bundle, when the site knows one, is held to below.
  if (!bundleUrl || !bundleManifestUrl || deriveWorkerReleaseManifestUrl(bundleUrl) !== bundleManifestUrl) {
    return refuse(400, 'update_release_missing', 'Name the release to update to: its bundle address and the manifest address beside it.');
  }
  const release = releaseAsset(bundleUrl);
  if (release.file !== 'sessionCorsWorker.bundle.js' || release.repository !== workerReleaseRepository(env)) {
    return refuse(400, 'update_release_not_allowed', `An update must be a published release of ${workerReleaseRepository(env)} on GitHub.`);
  }
  const workerName = workerNameFromUrl(requestUrl) || text(body.workerName);
  if (!/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(workerName)) {
    return refuse(400, 'update_worker_name_unknown', 'This Worker is not on a workers.dev address, so its name must be given.');
  }
  const ownDeploymentId = text(env.CE_DEPLOYMENT_ID);
  const ownSlug = text(env.DEFAULT_SESSION_SLUG);
  if (!ownDeploymentId && !ownSlug) {
    return refuse(409, 'update_identity_missing', 'This Worker has no deployment id or session name to recognise itself by, so it cannot update itself.');
  }
  const cf = { fetchImpl, env };
  const call = (path, options = {}) => cfFetch(token, path, options, cf);

  let accountId = text(body.accountId).toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(accountId)) {
    const account = await lookupCloudflareAccount({ apiToken: token, fetchImpl, env });
    if (!account.ok) {
      const status = Number(account.status);
      if (status === 401) return refuse(403, 'update_token_rejected', 'Cloudflare did not accept this token.');
      // A token narrowed to one Worker often may not list accounts, and one for
      // several accounts cannot say which: either way the account ID settles it.
      return refuse([403, 404, 409].includes(status) ? 409 : 502, 'update_account_unresolved',
        status === 403 ? 'Cloudflare did not let this token list its accounts. Check the token, or give the Cloudflare account ID.'
          : status === 409 ? 'This token reaches more than one Cloudflare account. Give the Cloudflare account ID.'
            : `${account.error} If it persists, give the Cloudflare account ID.`);
    }
    accountId = account.accountId;
  }
  const scriptPath = `/accounts/${accountId}/workers/scripts/${workerName}`;

  const before = await call(`${scriptPath}/settings`);
  if (!before.ok) {
    if (tokenRefused(before)) return refuse(403, 'update_token_rejected', 'This token may not change this Worker. It needs "Workers Scripts: Edit" on the account that hosts the session.');
    if (Number(before.status) === 404) return refuse(409, 'update_wrong_account', 'This token belongs to a Cloudflare account that does not host this session\'s Worker.');
    return refuse(502, 'update_settings_unread', before.error || 'Could not read this Worker\'s settings from Cloudflare.');
  }
  const bindings = bindingsOf(before);
  const sameWorker = ownDeploymentId
    ? plainValue(bindings, DEPLOYMENT_ID_BINDING) === ownDeploymentId
    : plainValue(bindings, SESSION_SLUG_BINDING) === ownSlug;
  if (!sameWorker) return refuse(409, 'update_not_this_worker', 'The Worker this token reaches under that name is not this session\'s Worker.');
  const manifest = await readReleaseBundleDigest({ bundleManifestUrl, manifestSha256, release, fetchImpl });
  if (!manifest.ok) return manifest;
  const target = manifest.digest;
  if (askedBundle && askedBundle !== target) return refuse(409, 'update_bundle_mismatch', 'The release manifest names a different bundle from the one asked for.');
  const running = plainValue(bindings, BUNDLE_SHA256_BINDING);
  if (running === target) return refuse(409, 'update_already_current', 'This Worker already runs that release.', { bundle: target });
  const fromExpected = normalizeWorkerBundleSha256(body.fromBundleSha256);
  if (fromExpected && running !== fromExpected) {
    return refuse(409, 'update_worker_changed', 'This Worker no longer runs the release the update started from. Reload and try again.', { bundle: running });
  }
  const unkept = bindings.filter((binding) => !KEPT_BINDING_TYPES.includes(text(binding?.type))).map(bindingKey);
  if (unkept.length) {
    return refuse(409, 'update_unkept_bindings', `This Worker has bindings an update would drop: ${unkept.join(', ')}.`, { bindings: unkept });
  }
  // A setting written over a secret of the same name deletes the secret.
  const shadowed = bindings.filter((binding) => (
    [BUNDLE_SHA256_BINDING, BUNDLE_URL_BINDING, BUNDLE_MANIFEST_URL_BINDING].includes(binding?.name) && binding?.type !== 'plain_text'
  )).map(bindingKey);
  if (shadowed.length) return refuse(409, 'update_unkept_bindings', `These bindings must be plain settings: ${shadowed.join(', ')}.`, { bindings: shadowed });

  // The upload keeps bindings from the newest uploaded version, so the Worker
  // must be serving exactly one version; that version is also the way back.
  const deployments = await call(`${scriptPath}/deployments`);
  const previousVersionId = deployments.ok ? activeVersionId(deployments) : '';
  if (!previousVersionId) {
    return refuse(deployments.ok ? 409 : 502, 'update_deployment_unclear',
      deployments.ok ? 'This Worker is serving more than one version. Finish or undo that rollout in Cloudflare first.' : deployments.error || 'Could not read this Worker\'s deployments from Cloudflare.');
  }

  let bundleSource = '';
  try {
    bundleSource = await fetchArtifactText(bundleUrl, { fetchImpl, allowedHosts: RELEASE_HOSTS });
  } catch (error) {
    return refuse(502, 'update_bundle_unread', `Could not fetch the release bundle: ${text(error?.message || error)}`);
  }
  const diagnostics = await buildBundleDiagnostics(bundleSource, 'bundleUrl');
  if (diagnostics.sha256 !== target) return refuse(409, 'update_bundle_mismatch', 'The release bundle does not match its manifest.');
  if (!diagnostics.hasAnyExport || !bundleSource.includes(COORDINATOR_CLASS)) {
    return refuse(409, 'update_bundle_mismatch', 'The release bundle is not a Session Worker with this Worker\'s storage class.');
  }

  // Every check above has passed and nothing has changed: the dialog asks this
  // first, so a wrong token is found before the backup is taken.
  if (body.dryRun === true) return { ok: true, status: 200, body: { ok: true, updated: false, ready: true, workerName, fromBundle: running || null, bundle: target } };

  const live = before.data.result;
  const recordsRelease = bindings.some((binding) => binding?.name === BUNDLE_URL_BINDING || binding?.name === BUNDLE_MANIFEST_URL_BINDING);
  const metadata = {
    main_module: 'worker.mjs',
    compatibility_date: text(live.compatibility_date) || DEFAULT_COMPATIBILITY_DATE,
    // The live flags, plus the one every release since the outbound checks is
    // deployed with: a Worker from before them gains it with the new code.
    compatibility_flags: Array.isArray(live.compatibility_flags) && live.compatibility_flags.length
      ? [...new Set([...live.compatibility_flags, STRICT_FETCH_FLAG])]
      : [...DEFAULT_COMPATIBILITY_FLAGS],
    keep_bindings: [...KEPT_BINDING_TYPES],
    bindings: [
      { name: BUNDLE_SHA256_BINDING, type: 'plain_text', text: target },
      // A Worker that records its release sponsors deploys of it; keep that record true.
      ...(recordsRelease
        ? [
            { name: BUNDLE_URL_BINDING, type: 'plain_text', text: bundleUrl },
            { name: BUNDLE_MANIFEST_URL_BINDING, type: 'plain_text', text: bundleManifestUrl },
          ]
        : []),
    ],
  };
  for (const key of CARRIED_SETTINGS) {
    const value = live[key];
    if (value != null && !(Array.isArray(value) && !value.length)) metadata[key] = value;
  }
  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }), 'metadata.json');
  form.append('worker.mjs', new Blob([bundleSource], { type: 'application/javascript+module' }), 'worker.mjs');
  const upload = await call(scriptPath, { method: 'PUT', body: form });
  if (!upload.ok && !uncertain(upload)) {
    return refuse(tokenRefused(upload) ? 403 : 502, tokenRefused(upload) ? 'update_token_rejected' : 'update_upload_refused',
      `Cloudflare refused the upload: ${upload.error} The previous Worker is still running.`, { oldWorkerRunning: true });
  }

  // Settings can lag an accepted upload, and a lost reply may still have applied it.
  let after = null;
  for (const delay of [0, ...(upload.ok ? ACCEPTED_CONFIRM_DELAYS_MS : CONFIRM_DELAYS_MS)]) {
    if (delay) await wait(delay);
    after = await call(`${scriptPath}/settings`);
    if (after.ok && plainValue(bindingsOf(after), BUNDLE_SHA256_BINDING) === target) break;
  }
  const applied = !!after?.ok && plainValue(bindingsOf(after), BUNDLE_SHA256_BINDING) === target;
  if (!applied) {
    const stillOld = !!after?.ok && plainValue(bindingsOf(after), BUNDLE_SHA256_BINDING) === running;
    if (!upload.ok && stillOld) {
      return refuse(502, 'update_upload_failed', `The upload did not go through: ${upload.error} The previous Worker is still running.`, { oldWorkerRunning: true });
    }
    return refuse(502, 'update_unconfirmed', 'Cloudflare has not confirmed the update. Check the Worker version again in a minute before retrying.', { previousVersionId });
  }
  const kept = new Set(bindingsOf(after).map(bindingKey));
  const lost = bindings.map(bindingKey).filter((key) => !kept.has(key));
  if (lost.length) {
    // The new version lacks something the old one had: put the old version back.
    const back = await call(`${scriptPath}/deployments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ strategy: 'percentage', versions: [{ version_id: previousVersionId, percentage: 100 }] }),
    });
    return refuse(502, back.ok ? 'update_rolled_back' : 'update_bindings_lost',
      back.ok
        ? `The update dropped bindings (${lost.join(', ')}), so the previous version was put back. Nothing was changed.`
        : `The update dropped bindings (${lost.join(', ')}) and the previous version could not be put back: ${back.error} Roll back to version ${previousVersionId} in Cloudflare now.`,
      { bindings: lost, previousVersionId, oldWorkerRunning: back.ok });
  }
  return {
    ok: true,
    status: 200,
    body: { ok: true, updated: true, workerName, fromBundle: running || null, bundle: target, bindings: kept.size, previousVersionId },
  };
};
