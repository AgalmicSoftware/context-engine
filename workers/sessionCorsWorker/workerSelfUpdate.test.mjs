import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { executeWorkerSelfUpdate, workerNameFromUrl, workerReleaseRepository } from './workerSelfUpdate.js';

const ACCOUNT = 'a'.repeat(32);
const WORKER = 'ce-town-hall-0123456789ab';
const WORKER_URL = `https://${WORKER}.example-sub.workers.dev/admin/update-worker`;
const API = 'https://api.cloudflare.com/client/v4';
const SCRIPT = `${API}/accounts/${ACCOUNT}/workers/scripts/${WORKER}`;
const REPOSITORY = 'AgalmicSoftware/context-engine';
const COMMIT = 'c'.repeat(40);
const releaseUrl = (file, { host = 'https://github.com', repository = REPOSITORY, commit = COMMIT } = {}) => (
  `${host}/${repository}/releases/download/worker-bundles-${commit}/${file}`
);
const BUNDLE_URL = releaseUrl('sessionCorsWorker.bundle.js');
const MANIFEST_URL = releaseUrl('worker-release-manifest.json');
const NEW_BUNDLE = 'export class SessionWriteCoordinator {}\nexport default { fetch() {} };\n';
const sha = (value) => createHash('sha256').update(value).digest('hex');
const NEW_SHA = sha(NEW_BUNDLE);
const OLD_SHA = 'b'.repeat(64);
const ENV = Object.freeze({ CE_DEPLOYMENT_ID: 'deployment-1', DEFAULT_SESSION_SLUG: 'town-hall' });

const manifestFor = (digest, source = {}) => ({
  schemaVersion: 1,
  artifactSet: 'context-engine-worker-bundles',
  source: { repository: REPOSITORY, commit: COMMIT, tree: 'd'.repeat(40), ref: 'refs/heads/main', ...source },
  replay: { privateSourceCommit: 'e'.repeat(40), publicReplayCommit: 'f'.repeat(40), publicCommit: 'c'.repeat(40), publicTree: 'd'.repeat(40) },
  builder: { workflow: 'CI', runId: '7' },
  artifacts: [{ file: 'sessionCorsWorker.bundle.js', kind: 'session-cors-worker', sha256: digest, bytes: 100 }],
});

const OLD_BINDINGS = Object.freeze([
  { name: 'GROUP_KV', type: 'kv_namespace', namespace_id: 'kv1' },
  { name: 'CE_SESSION_COORDINATOR', type: 'durable_object_namespace', class_name: 'SessionWriteCoordinator' },
  { name: 'TOKEN_HMAC_SECRET', type: 'secret_text' },
  { name: 'CE_STORAGE_ENVELOPE_KEK', type: 'secret_text' },
  { name: 'DEFAULT_SESSION_SLUG', type: 'plain_text', text: 'town-hall' },
  { name: 'CE_DEPLOYMENT_ID', type: 'plain_text', text: 'deployment-1' },
  { name: 'CE_BUNDLE_SHA256', type: 'plain_text', text: OLD_SHA },
  { name: 'WORKER_BUNDLE_URL', type: 'plain_text', text: releaseUrl('sessionCorsWorker.bundle.js', { commit: '9'.repeat(40) }) },
  { name: 'WORKER_BUNDLE_MANIFEST_URL', type: 'plain_text', text: releaseUrl('worker-release-manifest.json', { commit: '9'.repeat(40) }) },
  { name: 'AI', type: 'ai' },
]);

// A stand-in for Cloudflare's API and the release host. The script's bindings
// change only when an upload is accepted, as Cloudflare's do.
const cloudflare = (options = {}) => {
  const state = {
    bindings: (options.bindings || OLD_BINDINGS).map((binding) => ({ ...binding })),
    settings: { compatibility_date: '2025-01-01', compatibility_flags: ['nodejs_compat'], observability: { enabled: true }, ...options.settings },
    versions: options.versions || [{ version_id: 'version-old', percentage: 100 }],
    uploads: [],
    rollbacks: [],
    calls: [],
  };
  const reply = (result, status = 200) => new Response(JSON.stringify({ success: status < 400, result, errors: status < 400 ? [] : [{ code: status, message: `refused ${status}` }] }), { status });
  const fetchImpl = async (input, init = {}) => {
    const url = String(input?.url || input);
    const method = init.method || input?.method || 'GET';
    state.calls.push(`${method} ${url}`);
    if (options.release?.[url]) return options.release[url]();
    if (url === MANIFEST_URL) return new Response(JSON.stringify(options.manifest || manifestFor(NEW_SHA)));
    if (url === BUNDLE_URL) return new Response(options.bundle ?? NEW_BUNDLE);
    const authorization = new Headers(init.headers).get('Authorization');
    // Cloudflare answers an unknown token with 401, and a real one that may not do this with 403.
    if (authorization !== 'Bearer good-token') return reply(null, 401);
    if (url.startsWith(`${API}/accounts?`)) {
      if (options.accountsStatus) return reply(null, options.accountsStatus);
      return reply(options.accounts || [{ id: ACCOUNT, name: 'Organiser' }]);
    }
    if (url === `${SCRIPT}/settings`) {
      if (options.settingsStatus) return reply(null, options.settingsStatus);
      // After an upload, Cloudflare's settings may show the earlier script for some reads.
      if (state.staleBindings && state.staleReads > 0) {
        state.staleReads -= 1;
        return reply({ ...state.settings, bindings: state.staleBindings });
      }
      return reply({ ...state.settings, bindings: state.bindings });
    }
    if (url === `${SCRIPT}/deployments` && method === 'GET') return reply({ deployments: [{ versions: state.versions }] });
    if (url === `${SCRIPT}/deployments` && method === 'POST') {
      state.rollbacks.push(JSON.parse(init.body));
      if (options.rollbackStatus) return reply(null, options.rollbackStatus);
      state.bindings = (options.bindings || OLD_BINDINGS).map((binding) => ({ ...binding }));
      return reply({});
    }
    if (url === SCRIPT && method === 'PUT') {
      const metadata = JSON.parse(await init.body.get('metadata').text());
      state.uploads.push({ metadata, script: await init.body.get('worker.mjs').text() });
      if (options.uploadStatus && !options.uploadAppliesAnyway) return reply(null, options.uploadStatus);
      const sent = new Map(metadata.bindings.map((binding) => [binding.name, binding]));
      const keptTypes = options.cloudflareKeeps || metadata.keep_bindings;
      if (options.settingsLagReads) Object.assign(state, { staleBindings: state.bindings, staleReads: options.settingsLagReads });
      state.bindings = [
        ...state.bindings.filter((binding) => !sent.has(binding.name) && keptTypes.includes(binding.type)),
        ...sent.values(),
      ];
      state.versions = [{ version_id: 'version-new', percentage: 100 }];
      return options.uploadStatus ? reply(null, options.uploadStatus) : reply({});
    }
    return reply(null, 404);
  };
  return { state, fetchImpl };
};

const run = (cf, overrides = {}) => executeWorkerSelfUpdate({
  apiToken: 'good-token',
  requestUrl: WORKER_URL,
  env: ENV,
  fetchImpl: cf.fetchImpl,
  wait: async () => {},
  ...overrides,
  body: { bundleUrl: BUNDLE_URL, bundleManifestUrl: MANIFEST_URL, targetBundleSha256: NEW_SHA, ...overrides.body },
});

test('the worker name comes only from a workers.dev address', () => {
  assert.equal(workerNameFromUrl(WORKER_URL), WORKER);
  assert.equal(workerNameFromUrl('https://sessions.example.org/admin/update-worker'), '');
  assert.equal(workerNameFromUrl('https://a.b.c.workers.dev/x'), '');
  assert.equal(workerNameFromUrl('not a url'), '');
});

test('an update replaces the code and keeps every binding, secret and setting', async () => {
  const cf = cloudflare();
  const result = await run(cf);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, {
    ok: true, updated: true, workerName: WORKER, fromBundle: OLD_SHA, bundle: NEW_SHA, bindings: OLD_BINDINGS.length, previousVersionId: 'version-old',
  });
  assert.equal(cf.state.uploads.length, 1);
  const { metadata, script } = cf.state.uploads[0];
  assert.equal(script, NEW_BUNDLE);
  assert.equal(metadata.migrations, undefined, 'an update never sends a storage migration');
  assert.deepEqual(metadata.keep_bindings, ['kv_namespace', 'durable_object_namespace', 'r2_bucket', 'secret_text', 'plain_text', 'ai', 'queue']);
  assert.deepEqual(metadata.bindings, [
    { name: 'CE_BUNDLE_SHA256', type: 'plain_text', text: NEW_SHA },
    { name: 'WORKER_BUNDLE_URL', type: 'plain_text', text: BUNDLE_URL },
    { name: 'WORKER_BUNDLE_MANIFEST_URL', type: 'plain_text', text: MANIFEST_URL },
  ]);
  assert.equal(metadata.compatibility_date, '2025-01-01');
  // A Worker deployed before the outbound checks gains their flag; its other flags stay.
  assert.deepEqual(metadata.compatibility_flags, ['nodejs_compat', 'global_fetch_strictly_public']);
  assert.deepEqual(metadata.observability, { enabled: true });
  const names = cf.state.bindings.map((binding) => binding.name).sort();
  assert.deepEqual(names, OLD_BINDINGS.map((binding) => binding.name).sort());
  assert.equal(cf.state.calls.filter((call) => !call.startsWith('GET')).length, 1, 'the upload is the only write');
});

test('a Worker that never recorded its release gets no release addresses', async () => {
  const cf = cloudflare({ bindings: OLD_BINDINGS.filter((binding) => !binding.name.startsWith('WORKER_BUNDLE')) });
  const result = await run(cf);
  assert.equal(result.status, 200);
  assert.deepEqual(cf.state.uploads[0].metadata.bindings, [{ name: 'CE_BUNDLE_SHA256', type: 'plain_text', text: NEW_SHA }]);
});

test('a missing or wrong token changes nothing', async () => {
  const missing = cloudflare();
  assert.equal((await run(missing, { apiToken: ' ' })).body.reason, 'update_token_missing');
  assert.deepEqual(missing.state.calls, []);
  const wrong = cloudflare();
  const refused = await run(wrong, { apiToken: 'bad-token' });
  assert.equal(refused.status, 403);
  assert.equal(refused.body.reason, 'update_token_rejected');
  assert.equal(wrong.state.uploads.length, 0);
});

test('a token that cannot name its one account asks for the account ID, and updates once it is given', async () => {
  const narrow = cloudflare({ accountsStatus: 403 });
  const asked = await run(narrow);
  assert.equal(asked.status, 409);
  assert.equal(asked.body.reason, 'update_account_unresolved');
  assert.match(asked.body.error, /account ID/);
  assert.equal(narrow.state.uploads.length, 0);
  assert.equal((await run(narrow, { body: { accountId: ACCOUNT.toUpperCase() } })).body.updated, true);
  const several = cloudflare({ accounts: [{ id: ACCOUNT }, { id: 'b'.repeat(32) }] });
  assert.equal((await run(several)).body.reason, 'update_account_unresolved');
  assert.equal((await run(several, { body: { accountId: ACCOUNT } })).body.updated, true);
  // The ID is no way round the token: a wrong token is still refused, and another account's ID finds no such Worker.
  assert.equal((await run(cloudflare(), { apiToken: 'bad-token', body: { accountId: ACCOUNT } })).body.reason, 'update_token_rejected');
  assert.equal((await run(cloudflare({ settingsStatus: 404 }), { body: { accountId: 'b'.repeat(32) } })).body.reason, 'update_wrong_account');
});

test('a token for another account is refused', async () => {
  const cf = cloudflare({ settingsStatus: 404 });
  const result = await run(cf);
  assert.equal(result.status, 409);
  assert.equal(result.body.reason, 'update_wrong_account');
  assert.equal(cf.state.uploads.length, 0);
});

test('a Worker of the same name that is not this deployment is refused', async () => {
  const cf = cloudflare();
  const result = await run(cf, { env: { CE_DEPLOYMENT_ID: 'another-deployment', DEFAULT_SESSION_SLUG: 'town-hall' } });
  assert.equal(result.body.reason, 'update_not_this_worker');
  assert.equal(cf.state.uploads.length, 0);
});

test('a Worker that is already current is not uploaded again', async () => {
  const cf = cloudflare({ bindings: OLD_BINDINGS.map((binding) => (binding.name === 'CE_BUNDLE_SHA256' ? { ...binding, text: NEW_SHA } : binding)) });
  const result = await run(cf);
  assert.equal(result.status, 409);
  assert.equal(result.body.reason, 'update_already_current');
  assert.equal(cf.state.uploads.length, 0);
});

test('a Worker that moved since the dialog opened is refused', async () => {
  const cf = cloudflare();
  const result = await run(cf, { body: { fromBundleSha256: 'c'.repeat(64) } });
  assert.equal(result.body.reason, 'update_worker_changed');
  assert.equal(cf.state.uploads.length, 0);
});

test('a Worker with the optional answers queue keeps it, and flags it already has are not repeated', async () => {
  const queue = { name: 'AGENT_RESPONSE_QUEUE', type: 'queue', queue_name: 'session-agent-responses' };
  const cf = cloudflare({
    bindings: [...OLD_BINDINGS, queue],
    settings: { compatibility_flags: ['global_fetch_strictly_public', 'nodejs_compat', 'other_flag'] },
  });
  const result = await run(cf);
  assert.equal(result.body.updated, true);
  assert.deepEqual(cf.state.bindings.find((binding) => binding.name === queue.name), queue);
  assert.deepEqual(cf.state.uploads[0].metadata.compatibility_flags, ['global_fetch_strictly_public', 'nodejs_compat', 'other_flag']);
  // Were Cloudflare not to keep it after all, the previous version goes back.
  const dropped = cloudflare({ bindings: [...OLD_BINDINGS, queue], cloudflareKeeps: ['kv_namespace', 'durable_object_namespace', 'r2_bucket', 'secret_text', 'plain_text', 'ai'] });
  assert.equal((await run(dropped)).body.reason, 'update_rolled_back');
});

test('a binding the upload would drop stops the update before it starts', async () => {
  const cf = cloudflare({ bindings: [...OLD_BINDINGS, { name: 'DB', type: 'd1' }] });
  const result = await run(cf);
  assert.equal(result.body.reason, 'update_unkept_bindings');
  assert.deepEqual(result.body.bindings, ['DB:d1']);
  assert.equal(cf.state.uploads.length, 0);
});

test('a secret named like a release setting is never overwritten', async () => {
  const cf = cloudflare({ bindings: OLD_BINDINGS.map((binding) => (binding.name === 'CE_BUNDLE_SHA256' ? { name: binding.name, type: 'secret_text' } : binding)) });
  const result = await run(cf);
  assert.equal(result.body.reason, 'update_unkept_bindings');
  assert.equal(cf.state.uploads.length, 0);
});

test('a Worker serving two versions is refused', async () => {
  const cf = cloudflare({ versions: [{ version_id: 'v1', percentage: 50 }, { version_id: 'v2', percentage: 50 }] });
  const result = await run(cf);
  assert.equal(result.body.reason, 'update_deployment_unclear');
  assert.equal(cf.state.uploads.length, 0);
});

test('a bundle that does not match its manifest or the asked hash is refused', async () => {
  const tampered = cloudflare({ bundle: `${NEW_BUNDLE}// changed` });
  assert.equal((await run(tampered)).body.reason, 'update_bundle_mismatch');
  assert.equal(tampered.state.uploads.length, 0);
  const otherRelease = cloudflare({ manifest: manifestFor('d'.repeat(64)) });
  assert.equal((await run(otherRelease)).body.reason, 'update_bundle_mismatch');
  assert.equal(otherRelease.state.uploads.length, 0);
  const notASessionWorker = 'export default { fetch() {} };\n';
  const wrongKind = cloudflare({ bundle: notASessionWorker, manifest: manifestFor(sha(notASessionWorker)) });
  assert.equal((await run(wrongKind, { body: { targetBundleSha256: sha(notASessionWorker) } })).body.reason, 'update_bundle_mismatch');
  assert.equal(wrongKind.state.uploads.length, 0);
});

test('a release is named by its addresses, and held to the manifest hash a site pins', async () => {
  const pinned = { targetBundleSha256: undefined, manifestSha256: sha(JSON.stringify(manifestFor(NEW_SHA))) };
  const cf = cloudflare();
  const result = await run(cf, { body: pinned });
  assert.equal(result.body.updated, true);
  assert.equal(result.body.bundle, NEW_SHA);
  const swapped = cloudflare({ manifest: manifestFor('d'.repeat(64)) });
  assert.equal((await run(swapped, { body: pinned })).body.reason, 'update_manifest_mismatch');
  assert.equal(swapped.state.uploads.length, 0);
  const unpinned = await run(cloudflare(), { body: { targetBundleSha256: undefined } });
  assert.equal(unpinned.body.bundle, NEW_SHA);
  const unnamed = await run(cloudflare(), { body: { bundleUrl: '' } });
  assert.equal(unnamed.body.reason, 'update_release_missing');
  const elsewhere = await run(cloudflare(), { body: { bundleManifestUrl: 'https://other.example.test/worker-release-manifest.json' } });
  assert.equal(elsewhere.body.reason, 'update_release_missing');
});

// Any https address used to do, checked only against the manifest beside it.
test('code from anywhere but the project’s own releases is refused, and nothing is fetched or changed', async () => {
  const refused = async (bundleUrl, more = {}) => {
    const cf = cloudflare(more.cf);
    const result = await run(cf, { env: more.env || ENV, body: { bundleUrl, bundleManifestUrl: bundleUrl.replace(/[^/]*$/, 'worker-release-manifest.json') } });
    // An address that is not written plainly is refused a step earlier, as no release at all.
    assert.ok(['update_release_not_allowed', ...(more.orMissing ? ['update_release_missing'] : [])].includes(result.body.reason), `${bundleUrl}: ${result.body.reason}`);
    assert.equal(cf.state.uploads.length, 0);
    assert.equal(cf.state.calls.some((call) => !call.includes('api.cloudflare.com') && !call.includes(MANIFEST_URL)), false, 'no other host is asked');
    return cf;
  };
  // Another host, with a manifest that vouches for its own bundle.
  await refused('https://evil.example/sessionCorsWorker.bundle.js');
  // Another repository on GitHub.
  await refused(releaseUrl('sessionCorsWorker.bundle.js', { repository: 'evil/fork' }));
  // Hosts that only look like GitHub.
  await refused(releaseUrl('sessionCorsWorker.bundle.js', { host: 'https://github.com.evil.example' }));
  // Build the user info separately so the public export keeps the same test URL.
  const withUserInfo = new URL(releaseUrl('sessionCorsWorker.bundle.js', { host: 'https://evil.example' }));
  withUserInfo.username = 'github.com';
  await refused(withUserInfo.href);
  await refused(releaseUrl('sessionCorsWorker.bundle.js', { host: 'https://evil.example/github.com' }));
  // Paths that reach something other than a release asset.
  await refused(`https://github.com/${REPOSITORY}/releases/download/worker-bundles-${COMMIT}/../../../../evil/fork/raw/main/sessionCorsWorker.bundle.js`, { orMissing: true });
  await refused(`https://github.com/${REPOSITORY}/raw/main/worker-bundles-${COMMIT}/sessionCorsWorker.bundle.js`);
  await refused(`${BUNDLE_URL}?x=1`, { orMissing: true });
  await refused(releaseUrl('sessionCorsWorker.bundle.js', { commit: 'main' }));
  // A manifest built from another repository, or from another commit than its release names.
  await refused(BUNDLE_URL, { cf: { manifest: manifestFor(NEW_SHA, { repository: 'evil/fork' }) } });
  await refused(BUNDLE_URL, { cf: { manifest: manifestFor(NEW_SHA, { commit: 'a'.repeat(40) }) } });
  await refused(BUNDLE_URL, { cf: { manifest: { ...manifestFor(NEW_SHA), source: { commit: COMMIT, tree: 'd'.repeat(40), ref: 'refs/heads/main' } } } });
});

test('a release asset is followed only to GitHub’s own asset hosts', async () => {
  const moved = (to) => () => new Response(null, { status: 302, headers: { location: to } });
  const assets = 'https://release-assets.githubusercontent.com/github-production-release-asset/1/2';
  const github = cloudflare({ release: {
    [MANIFEST_URL]: moved(`${assets}?manifest`),
    [`${assets}?manifest`]: () => new Response(JSON.stringify(manifestFor(NEW_SHA))),
    [BUNDLE_URL]: moved(`${assets}?bundle`),
    [`${assets}?bundle`]: () => new Response(NEW_BUNDLE),
  } });
  assert.equal((await run(github)).body.updated, true);
  const away = cloudflare({ release: { [MANIFEST_URL]: moved('https://evil.example/worker-release-manifest.json') } });
  assert.equal((await run(away)).body.reason, 'update_manifest_unread');
  assert.equal(away.state.calls.some((call) => call.includes('evil.example')), false);
  const bundleAway = cloudflare({ release: { [BUNDLE_URL]: moved('https://evil.example/sessionCorsWorker.bundle.js') } });
  assert.equal((await run(bundleAway)).body.reason, 'update_bundle_unread');
  assert.equal(bundleAway.state.uploads.length, 0);
});

test('a copy of the project takes its own releases, named by the Worker’s settings and never by the request', async () => {
  const fork = 'example-org/context-engine';
  assert.equal(workerReleaseRepository({}), REPOSITORY);
  assert.equal(workerReleaseRepository({ WORKER_BUNDLE_URL: 'https://releases.example.test/sessionCorsWorker.bundle.js' }), REPOSITORY);
  const env = { ...ENV, WORKER_BUNDLE_URL: releaseUrl('sessionCorsWorker.bundle.js', { repository: fork, commit: '9'.repeat(40) }) };
  assert.equal(workerReleaseRepository(env), fork);
  const bundleUrl = releaseUrl('sessionCorsWorker.bundle.js', { repository: fork });
  const manifestUrl = releaseUrl('worker-release-manifest.json', { repository: fork });
  const cf = cloudflare({ release: {
    [manifestUrl]: () => new Response(JSON.stringify(manifestFor(NEW_SHA, { repository: fork }))),
    [bundleUrl]: () => new Response(NEW_BUNDLE),
  } });
  assert.equal((await run(cf, { env, body: { bundleUrl, bundleManifestUrl: manifestUrl } })).body.updated, true);
  // That Worker no longer takes the original project's releases, and a request cannot say otherwise.
  const other = await run(cloudflare(), { env, body: { repository: REPOSITORY } });
  assert.equal(other.body.reason, 'update_release_not_allowed');
});

test('a dry run makes every check and changes nothing', async () => {
  const cf = cloudflare();
  const result = await run(cf, { body: { dryRun: true } });
  assert.deepEqual(result.body, { ok: true, updated: false, ready: true, workerName: WORKER, fromBundle: OLD_SHA, bundle: NEW_SHA });
  assert.equal(cf.state.uploads.length, 0);
  assert.equal(cf.state.calls.some((call) => call.startsWith('PUT') || call.startsWith('POST')), false);
  assert.equal((await run(cloudflare(), { apiToken: 'bad-token', body: { dryRun: true } })).body.reason, 'update_token_rejected');
});

test('a refused upload leaves the old Worker running', async () => {
  const cf = cloudflare({ uploadStatus: 400 });
  const result = await run(cf);
  assert.equal(result.status, 502);
  assert.equal(result.body.reason, 'update_upload_refused');
  assert.equal(result.body.oldWorkerRunning, true);
  assert.equal(cf.state.bindings.find((binding) => binding.name === 'CE_BUNDLE_SHA256').text, OLD_SHA);
});

test('a failed upload that changed nothing reports the old Worker running', async () => {
  const cf = cloudflare({ uploadStatus: 503 });
  const result = await run(cf);
  assert.equal(result.body.reason, 'update_upload_failed');
  assert.equal(result.body.oldWorkerRunning, true);
  assert.equal(cf.state.rollbacks.length, 0);
});

test('an upload whose reply was lost but was applied counts as done', async () => {
  const cf = cloudflare({ uploadStatus: 503, uploadAppliesAnyway: true });
  const result = await run(cf);
  assert.equal(result.status, 200);
  assert.equal(result.body.bundle, NEW_SHA);
});

test('an update that drops a binding puts the previous version back', async () => {
  const cf = cloudflare({ cloudflareKeeps: ['kv_namespace', 'durable_object_namespace', 'plain_text', 'ai'] });
  const result = await run(cf);
  assert.equal(result.body.reason, 'update_rolled_back');
  assert.deepEqual(result.body.bindings, ['TOKEN_HMAC_SECRET:secret_text', 'CE_STORAGE_ENVELOPE_KEK:secret_text']);
  assert.deepEqual(cf.state.rollbacks, [{ strategy: 'percentage', versions: [{ version_id: 'version-old', percentage: 100 }] }]);
  assert.equal(result.body.oldWorkerRunning, true);
});

test('a failed way back says which version to restore by hand', async () => {
  const cf = cloudflare({ cloudflareKeeps: ['kv_namespace'], rollbackStatus: 500 });
  const result = await run(cf);
  assert.equal(result.body.reason, 'update_bindings_lost');
  assert.equal(result.body.previousVersionId, 'version-old');
  assert.match(result.body.error, /version-old/);
});

test('a value that could not be a token is refused before any request, and never quoted', async () => {
  for (const apiToken of ['secret-part1\nsecret-part2', 'secret part', 'secret-\u00e9', 'secret\u0000']) {
    const cf = cloudflare();
    const result = await run(cf, { apiToken });
    assert.deepEqual([result.status, result.body.reason], [400, 'update_token_rejected']);
    assert.doesNotMatch(JSON.stringify(result.body), /secret/);
    assert.deepEqual(cf.state.calls, []);
  }
});

test('an accepted upload whose settings lag is still checked for lost bindings', async () => {
  // Cloudflare takes the upload and drops the secrets, but its settings show the old script for a while.
  const cf = cloudflare({ cloudflareKeeps: ['kv_namespace', 'durable_object_namespace', 'plain_text', 'ai'], settingsLagReads: 6 });
  const waits = [];
  const result = await run(cf, { wait: async (ms) => { waits.push(ms); } });
  assert.equal(result.body.reason, 'update_rolled_back');
  assert.equal(cf.state.rollbacks.length, 1);
  assert.equal(waits.length > 4, true);
});

test('the token never appears in a reply', async () => {
  for (const options of [{}, { uploadStatus: 400 }, { settingsStatus: 404 }, { cloudflareKeeps: [] }]) {
    const result = await run(cloudflare(options), { apiToken: 'good-token' });
    assert.ok(!JSON.stringify(result).includes('good-token'));
  }
});
