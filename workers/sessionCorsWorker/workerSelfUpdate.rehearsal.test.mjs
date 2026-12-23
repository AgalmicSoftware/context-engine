import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Wallet } from 'ethers';

import { ADMIN_ACTION_TYPES, buildAdminActionBodyHash, buildAdminActionTypedData } from './adminTypedData.mjs';
import {
  APP_ORIGIN, SESSION_ID, SLUG, buildPublicSessionConfig, createDurableStorage, createMemoryKv, withoutNonceLimit,
} from './sessionWorkerRuntimeFixture.mjs';
import { callSessionConfigCoordinator } from './sessionConfigAuthority.js';

// A rehearsal of a Worker updating itself, without Cloudflare. Two bundles of
// this Worker are built as a release builds them, reporting different releases.
// The old one runs over in-memory KV and coordinator storage and is filled
// through its own routes. A stand-in for Cloudflare's API then takes the
// upload the old one sends and starts the new bundle cold over the same
// storage, as Cloudflare does. Everything is then read again through the new one.

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const WORKER = 'ce-rehearsal-0123456789ab';
const WORKER_ORIGIN = `https://${WORKER}.example-sub.workers.dev`;
const ACCOUNT = 'a'.repeat(32);
const API = 'https://api.cloudflare.com/client/v4';
const SCRIPT = `${API}/accounts/${ACCOUNT}/workers/scripts/${WORKER}`;
const RELEASE = `https://github.com/AgalmicSoftware/context-engine/releases/download/worker-bundles-${'c'.repeat(40)}`;
const BUNDLE_URL = `${RELEASE}/sessionCorsWorker.bundle.js`;
const MANIFEST_URL = `${RELEASE}/worker-release-manifest.json`;
const TOKEN = 'rehearsal-cloudflare-token';
const sha = (value) => createHash('sha256').update(value).digest('hex');

// The bundles may hold on to `fetch` when they load, so the stand-in is in place first.
const realFetch = globalThis.fetch;
let outbound = async () => new Response('offline', { status: 599 });
globalThis.fetch = (input, init) => outbound(input, init);

let dir;
let oldBundle;
let newBundle;
// The site's own check of a backup, as the update dialog runs it.
let siteCheck;
const bundle = async (release) => {
  const built = await build({
    absWorkingDir: ROOT, entryPoints: ['workers/sessionCorsWorker/worker.js'], bundle: true, write: false,
    platform: 'browser', format: 'esm', preserveSymlinks: true, target: ['es2020'], logLevel: 'silent',
    define: { __CE_RELEASE_VERSION__: JSON.stringify(release) },
  });
  const text = built.outputFiles[0].text;
  const file = join(dir, `${release}.mjs`);
  writeFileSync(file, text);
  return { release, text, sha256: sha(text), module: await import(pathToFileURL(file).href) };
};
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'ce-self-update-rehearsal-'));
  oldBundle = await bundle('1.0.0');
  newBundle = await bundle('1.0.1');
  const site = await build({
    absWorkingDir: ROOT, entryPoints: ['client/src/utilities/worker/sessionBackupArchive.ts'], bundle: true, write: false,
    platform: 'node', format: 'esm', logLevel: 'silent', alias: { '@ce-shared': join(ROOT, 'shared') },
  });
  writeFileSync(join(dir, 'siteCheck.mjs'), site.outputFiles[0].text);
  siteCheck = await import(pathToFileURL(join(dir, 'siteCheck.mjs')).href);
});
after(() => {
  globalThis.fetch = realFetch;
  rmSync(dir, { recursive: true, force: true });
});

const manifestFor = (digest) => JSON.stringify({
  schemaVersion: 1,
  artifactSet: 'context-engine-worker-bundles',
  source: { repository: 'AgalmicSoftware/context-engine', commit: 'c'.repeat(40), tree: 'd'.repeat(40), ref: 'refs/heads/main' },
  replay: { privateSourceCommit: 'e'.repeat(40), publicReplayCommit: 'f'.repeat(40), publicCommit: 'c'.repeat(40), publicTree: 'd'.repeat(40) },
  builder: { workflow: 'CI', runId: '7' },
  artifacts: [{ file: 'sessionCorsWorker.bundle.js', kind: 'session-cors-worker', sha256: digest, bytes: 100 }],
});

// One deployment: its storage, the bundle it runs, and Cloudflare's view of its script.
const deploy = ({ uploadStatus = 0 } = {}) => {
  const admin = Wallet.createRandom();
  const resultsAdmin = Wallet.createRandom();
  const base = buildPublicSessionConfig({ admin: admin.address, overrides: {
    sessionName: 'Rehearsal session',
    resultsAdminAddresses: [resultsAdmin.address],
  } });
  // A full config, as the new-session page first saves it.
  const config = {
    ...base,
    sessionModeProfile: { ...base.sessionModeProfile, preset: 'custom', export: { scope: 'all_session' },
      results: { ...base.sessionModeProfile.results, exposure: { aggregateResultsEnabled: true, anonymizedGroupsEnabled: false, minGroupSize: 2 } } },
  };
  const storages = new Map();
  let instances = new Map();
  let running = oldBundle;
  const env = {
    // What the deploy helper leaves for a new session before its admin first saves.
    GROUP_KV: createMemoryKv({ [`session:${SLUG}:config`]: JSON.stringify({
      slug: SLUG, authzEpoch: 1, adminAddress: admin.address, allowOrigins: [APP_ORIGIN], corsWorkerUrl: WORKER_ORIGIN,
      workerGroupsBootstrap: { version: 2, state: 'fresh_empty', bootstrapId: 'b0'.repeat(32) },
    }) }),
    CE_STORAGE_INDEX_KV: createMemoryKv(),
    TOKEN_HMAC_SECRET: 'rehearsal-token-hmac-secret',
    CE_STORAGE_ENVELOPE_KEK: 'a'.repeat(64),
    DEFAULT_SESSION_SLUG: SLUG,
    BOOTSTRAP_ADMIN_ADDRESS: admin.address,
    ADMIN_TRUSTED_ORIGINS: APP_ORIGIN,
    CE_DEPLOYMENT_ID: 'b0'.repeat(32),
    CE_BUNDLE_SHA256: oldBundle.sha256,
    CE_SESSION_COORDINATOR: {
      idFromName: (name) => `memory:${name}`,
      get: (id) => {
        if (!instances.has(id)) {
          if (!storages.has(id)) storages.set(id, createDurableStorage());
          const coordinator = new running.module.SessionWriteCoordinator({ storage: storages.get(id) }, env);
          instances.set(id, { fetch: (input, init) => coordinator.fetch(input instanceof Request ? input : new Request(input, init)) });
        }
        return instances.get(id);
      },
    },
  };
  // The rehearsal signs more admin requests a minute than the Worker gives one account.
  withoutNonceLimit(env);
  const script = {
    bindings: [
      { name: 'GROUP_KV', type: 'kv_namespace', namespace_id: 'kv-groups' },
      { name: 'CE_STORAGE_INDEX_KV', type: 'kv_namespace', namespace_id: 'kv-index' },
      { name: 'CE_SESSION_COORDINATOR', type: 'durable_object_namespace', class_name: 'SessionWriteCoordinator' },
      { name: 'TOKEN_HMAC_SECRET', type: 'secret_text' },
      { name: 'CE_STORAGE_ENVELOPE_KEK', type: 'secret_text' },
      { name: 'DEFAULT_SESSION_SLUG', type: 'plain_text', text: SLUG },
      { name: 'BOOTSTRAP_ADMIN_ADDRESS', type: 'plain_text', text: admin.address },
      { name: 'ADMIN_TRUSTED_ORIGINS', type: 'plain_text', text: APP_ORIGIN },
      { name: 'CE_DEPLOYMENT_ID', type: 'plain_text', text: env.CE_DEPLOYMENT_ID },
      { name: 'CE_BUNDLE_SHA256', type: 'plain_text', text: oldBundle.sha256 },
    ],
    versions: [{ version_id: 'version-old', percentage: 100 }],
    uploads: 0,
    apiCalls: 0,
  };
  const reply = (result, status = 200) => new Response(JSON.stringify({
    success: status < 400, result, errors: status < 400 ? [] : [{ code: status, message: `refused ${status}` }],
  }), { status });
  outbound = async (input, init = {}) => {
    const url = String(input?.url || input);
    const method = init.method || input?.method || 'GET';
    if (url === MANIFEST_URL) return new Response(manifestFor(newBundle.sha256));
    if (url === BUNDLE_URL) return new Response(newBundle.text);
    if (!url.startsWith(API)) return new Response('offline', { status: 599 });
    script.apiCalls += 1;
    if (new Headers(init.headers).get('Authorization') !== `Bearer ${TOKEN}`) return reply(null, 401);
    if (url.startsWith(`${API}/accounts?`)) return reply([{ id: ACCOUNT, name: 'Organiser' }]);
    if (url === `${SCRIPT}/settings`) return reply({ compatibility_date: '2024-09-02', compatibility_flags: ['nodejs_compat'], bindings: script.bindings });
    if (url === `${SCRIPT}/deployments` && method === 'GET') return reply({ deployments: [{ versions: script.versions }] });
    if (url === SCRIPT && method === 'PUT') {
      script.uploads += 1;
      if (uploadStatus) return reply(null, uploadStatus);
      const metadata = JSON.parse(await init.body.get('metadata').text());
      assert.equal(await init.body.get('worker.mjs').text(), newBundle.text);
      assert.equal(metadata.migrations, undefined);
      const sent = new Map(metadata.bindings.map((binding) => [binding.name, binding]));
      script.bindings = [
        ...script.bindings.filter((binding) => !sent.has(binding.name) && metadata.keep_bindings.includes(binding.type)),
        ...sent.values(),
      ];
      script.versions = [{ version_id: 'version-new', percentage: 100 }];
      // Cloudflare starts the new code cold: same bindings and storage, new settings, no memory of the old one.
      for (const binding of sent.values()) env[binding.name] = binding.text;
      running = newBundle;
      instances = new Map();
      return reply({});
    }
    return reply(null, 404);
  };

  const call = (path, { method = 'GET', token = '', body } = {}) => {
    const headers = new Headers({ Origin: APP_ORIGIN });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    if (body !== undefined) headers.set('Content-Type', 'application/json');
    return running.module.default.fetch(new Request(`${WORKER_ORIGIN}${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    }), env, { waitUntil() {} }).then(async (response) => ({ status: response.status, body: await response.json() }));
  };
  const nonce = async (address, adminAction) => {
    const made = await call('/auth/nonce', { method: 'POST', body: { address, sessionSlug: SLUG, sessionId: SESSION_ID, ...(adminAction ? { adminAction: true } : {}) } });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    return made.body.nonce;
  };
  // Signs in as the web client does.
  const login = async (wallet) => {
    const message = `${new URL(APP_ORIGIN).host} wants you to sign in with your Ethereum account:\n${wallet.address}\n\nSign in to Context Engine.\n\nURI: ${APP_ORIGIN}\nVersion: 1\nChain ID: 1\nNonce: ${await nonce(wallet.address)}\nIssued At: ${new Date(Date.now() - 10_000).toISOString()}\nExpiration Time: ${new Date(Date.now() + 3_600_000).toISOString()}\nResources:\n- ${WORKER_ORIGIN}\n- urn:context-engine:session:id:${SESSION_ID}`;
    const result = await call('/auth/login', { method: 'POST', body: { address: wallet.address, sessionSlug: SLUG, sessionId: SESSION_ID, message, signature: await wallet.signMessage(message) } });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body.token;
  };
  // A correctly signed admin request; `wallet` is whoever signs it.
  const asAdmin = async (action, body = {}, wallet = admin) => {
    const unsigned = { address: wallet.address, sessionSlug: SLUG, sessionId: SESSION_ID, ...body };
    const typedData = buildAdminActionTypedData({
      action, slug: SLUG, bodyHash: buildAdminActionBodyHash(unsigned), nonce: await nonce(wallet.address, true),
      audience: APP_ORIGIN, expiration: Math.floor(Date.now() / 1000) + 300,
    });
    const signature = await wallet.signTypedData(typedData.domain, ADMIN_ACTION_TYPES, typedData.message);
    return call(`/admin/${action}`, { method: 'POST', body: { ...unsigned, ...typedData.message, signature } });
  };
  const upload = async (token, resource, data) => {
    const stored = await call('/storage/upload', { method: 'POST', token, body: { data, contentType: 'application/json', resource } });
    assert.equal(stored.status, 200, JSON.stringify(stored.body));
    return stored.body.id;
  };
  // The whole session as a backup holds it: what each kind of record counts, and the digest of settings and groups.
  const backup = async () => {
    const records = {};
    const pages = [];
    for (let cursor = ''; ;) {
      const { status, body } = await asAdmin('export-session-backup', { cursor });
      assert.equal(status, 200, JSON.stringify(body));
      cursor = body.nextCursor;
      if (body.preparing) continue;
      pages.push(body);
      for (const entry of body.entries) if (entry.kind === 'record') records[entry.resource] = (records[entry.resource] || 0) + 1;
      if (!body.manifest.complete) continue;
      // The pages pass the site's check, which rebuilds every stored item and the settings from them.
      const summary = await siteCheck.checkBackup(pages, SLUG);
      assert.deepEqual(summary.records, records);
      return { records, counts: body.manifest.counts, digest: body.snapshotDigest, summary, pages };
    }
  };
  return { admin, resultsAdmin, config, env, script, call, login, asAdmin, upload, backup, running: () => running };
};

const session = { sessionId: SESSION_ID, sessionSlug: SLUG };
const fill = async (s, settings = {}) => {
  // The admin's first save creates the session, as on a fresh deployment.
  const created = await s.asAdmin('set-config', { config: { ...s.config, ...settings } });
  assert.equal(created.status, 200, JSON.stringify(created.body));
  const adminToken = await s.login(s.admin);
  for (const id of ['q-0', 'q-1']) await s.upload(adminToken, 'questions', { id, type: 'binary', prompt: `Statement ${id}`, ...session });
  const context = await s.upload(adminToken, 'docsContext', { title: 'Background', text: 'What the session is about.', ...session });
  const people = [];
  for (let index = 0; index < 3; index += 1) {
    const wallet = Wallet.createRandom();
    const token = await s.login(wallet);
    const answers = [];
    for (const questionID of ['q-0', 'q-1']) answers.push(await s.upload(token, 'responses', { questionID, answer: { value: index ? 'Agree' : 'Disagree', encrypted: false }, ...session }));
    people.push({ wallet, token, answers });
  }
  const group = await s.asAdmin('groups/create', { group: { groupId: 'table-1', label: 'Table 1', joinMode: 'open' } });
  assert.equal(group.status, 200, JSON.stringify(group.body));
  const joined = await s.call('/groups/join', { method: 'POST', token: people[0].token, body: { sessionId: SESSION_ID, groupId: 'table-1' } });
  assert.equal(joined.status, 200, JSON.stringify(joined.body));
  return { adminToken, context, people };
};
// What people and the admin read back, with the tokens they already hold. Every read must succeed.
const read = async (s, { adminToken, context, people }) => {
  const seen = {};
  for (const [name, path, token] of [
    ['config', `/session-config?slug=${SLUG}`],
    ['questions', '/storage/list?resource=questions&limit=100'],
    ['answers', '/storage/list?resource=responses&limit=100'],
    ['mine', '/storage/list?resource=responses&mine=true&limit=100', people[1].token],
    ['firstAnswer', `/storage/read?id=${people[0].answers[0]}`],
    ['context', `/storage/read?id=${context}`, adminToken],
    ['groups', `/groups/list?sessionId=${SESSION_ID}`, people[0].token],
    ['memberships', `/groups/my-memberships?sessionId=${SESSION_ID}`, people[0].token],
  ]) {
    const { status, body } = await s.call(path, { token });
    assert.equal(status, 200, `${name}: ${JSON.stringify(body)}`);
    seen[name] = body;
  }
  return seen;
};
const update = (s, more = {}, wallet) => s.asAdmin('update-worker', { cloudflareApiToken: TOKEN, bundleUrl: BUNDLE_URL, bundleManifestUrl: MANIFEST_URL, ...more }, wallet);

test('a Worker updates itself and the session reads the same through the new code', async () => {
  const s = deploy();
  const made = await fill(s);
  const before = { seen: await read(s, made), backup: await s.backup(), capabilities: (await s.call(`/capabilities?slug=${SLUG}`)).body };
  assert.equal(before.capabilities.release, '1.0.0');
  assert.equal(before.capabilities.features.includes('worker_self_update_v1'), true);
  assert.deepEqual(before.backup.records, { questions: 2, docsContext: 1, responses: 6 });
  assert.match(JSON.stringify(before.seen.memberships), /table-1/);
  assert.equal(before.seen.config.config.sessionName, 'Rehearsal session');
  assert.equal(before.seen.answers.items.length, 6);

  const ready = await update(s, { dryRun: true });
  assert.deepEqual([ready.status, ready.body.ready, s.script.uploads], [200, true, 0], JSON.stringify(ready.body));
  const result = await update(s, { fromBundleSha256: oldBundle.sha256 });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual({ updated: result.body.updated, fromBundle: result.body.fromBundle, bundle: result.body.bundle, previousVersionId: result.body.previousVersionId },
    { updated: true, fromBundle: oldBundle.sha256, bundle: newBundle.sha256, previousVersionId: 'version-old' });
  assert.doesNotMatch(JSON.stringify(result.body), new RegExp(TOKEN));
  assert.equal(s.running(), newBundle);

  // The new code, started cold, answers with its own release and every binding the old one had.
  const capabilities = (await s.call(`/capabilities?slug=${SLUG}`)).body;
  assert.deepEqual([capabilities.release, capabilities.bundle], ['1.0.1', newBundle.sha256]);
  assert.deepEqual(s.script.bindings.map((binding) => binding.name).sort(), [
    'ADMIN_TRUSTED_ORIGINS', 'BOOTSTRAP_ADMIN_ADDRESS', 'CE_BUNDLE_SHA256', 'CE_DEPLOYMENT_ID', 'CE_SESSION_COORDINATOR',
    'CE_STORAGE_ENVELOPE_KEK', 'CE_STORAGE_INDEX_KV', 'DEFAULT_SESSION_SLUG', 'GROUP_KV', 'TOKEN_HMAC_SECRET',
  ]);
  // Sign-ins made before the update still work, and so do the answers, context, groups and settings they read.
  assert.deepEqual(await read(s, made), before.seen);
  const after = await s.backup();
  assert.deepEqual(siteCheck.compareBackupSummaries(before.backup.summary, after.summary), []);
  assert.deepEqual({ records: after.records, counts: after.counts, digest: after.digest },
    { records: before.backup.records, counts: before.backup.counts, digest: before.backup.digest });
  // New sign-ins and new answers work, and the group still takes members.
  const late = Wallet.createRandom();
  const lateToken = await s.login(late);
  await s.upload(lateToken, 'responses', { questionID: 'q-0', answer: { value: 'Agree', encrypted: false }, ...session });
  assert.equal((await s.call('/groups/join', { method: 'POST', token: lateToken, body: { sessionId: SESSION_ID, groupId: 'table-1' } })).status, 200);
  const later = await s.backup();
  assert.equal(later.records.responses, 7);
  assert.equal(siteCheck.compareBackupSummaries(before.backup.summary, later.summary).some((line) => line.startsWith('responses: 6 before, 7 after')), true);
  // A second update to the same release is refused.
  const again = await update(s);
  assert.deepEqual([again.status, again.body.reason, s.script.uploads], [409, 'update_already_current', 1]);
});

// Stored chats, as the running Worker's coordinator keeps them when someone asks an agent to store one.
const storeChats = async (s, count, groupId) => {
  for (let n = 1; n <= count; n += 1) {
    const stored = await callSessionConfigCoordinator({
      env: s.env, slug: SLUG, path: 'session-agent-history/add', ...(groupId ? { groupId } : {}),
      entry: { day: '2026-12-14', answers: 'general', question: `${groupId || 'Session'} question ${n}`, answer: `Answer ${n}` },
    });
    assert.equal(stored.ok, true, JSON.stringify(stored.body));
  }
};

test('the site’s check counts the session’s and each group’s agent chats, before an update and after it', async () => {
  const s = deploy();
  const records = { audiences: [], history: true };
  await fill(s, { sessionAgent: records, groupAgents: { answers: 'detailed' } });
  for (const [action, group] of [
    ['groups/update', { groupId: 'table-1', agent: records }],
    ['groups/create', { groupId: 'table-2', label: 'Table 2', joinMode: 'open', agent: records }],
    // An agent no one has asked adds nothing to a backup.
    ['groups/create', { groupId: 'table-3', label: 'Table 3', joinMode: 'open', agent: records }],
  ]) {
    const saved = await s.asAdmin(action, { group });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
  }
  // More chats than one segment holds for the session and for one group, and a few for another.
  await storeChats(s, 260);
  await storeChats(s, 260, 'table-1');
  await storeChats(s, 2, 'table-2');

  const before = await s.backup();
  const segments = (pages) => pages.flatMap((page) => page.entries.filter((entry) => entry.kind === 'history'))
    .map(({ groupId = '', total, entries }) => [groupId, total, entries.length]);
  assert.deepEqual(segments(before.pages), [['', undefined, 256], ['', undefined, 4], ['table-1', 260, 256], ['table-1', 260, 4], ['table-2', 2, 2]]);
  assert.deepEqual([before.pages.at(-1).manifest.historyCount, before.pages.at(-1).manifest.groupHistories], [260, 2]);
  assert.equal(before.summary.chats, 522);

  // A backup that lost chats fails the check, whichever chats and however many of them.
  const without = (drop) => before.pages.map((page) => ({ ...page, entries: page.entries.filter((entry) => entry.kind !== 'history' || !drop(entry)) }));
  let seen = 0;
  for (const [what, drop] of [
    ['one of a group’s segments', (entry) => entry.groupId === 'table-1' && entry.entries.length === 4],
    ['every chat of one group', (entry) => entry.groupId === 'table-2'],
    ['every chat of every group', (entry) => entry.groupId],
    ['one of the session’s segments', (entry) => !entry.groupId && (seen += 1) === 1],
    ['every chat of the session', (entry) => !entry.groupId],
  ]) await assert.rejects(siteCheck.checkBackup(without(drop), SLUG), /counts/, what);
  // So does one whose chats were put with another group's, or with the session's.
  const relabelled = (groupId) => before.pages.map((page) => ({ ...page,
    entries: page.entries.map((entry) => (entry.groupId === 'table-2' ? { ...entry, groupId } : entry)) }));
  for (const groupId of ['table-1', undefined]) await assert.rejects(siteCheck.checkBackup(relabelled(groupId), SLUG), /counts/, String(groupId));

  const result = await update(s, { fromBundleSha256: oldBundle.sha256 });
  assert.deepEqual([result.status, result.body.updated], [200, true], JSON.stringify(result.body));
  const after = await s.backup();
  assert.deepEqual(siteCheck.compareBackupSummaries(before.summary, after.summary), []);
  assert.deepEqual(segments(after.pages), segments(before.pages));
  // A chat a group's agent stores afterwards shows in the comparison.
  await storeChats(s, 1, 'table-3');
  const later = await s.backup();
  assert.deepEqual(siteCheck.compareBackupSummaries(before.summary, later.summary), [
    'Agent chats: 522 before, 523 after',
    'Stored content changed.',
  ]);
  assert.equal(later.pages.at(-1).manifest.groupHistories, 3);
});

test('a failed upload, a wrong token and a visitor who is not the admin all leave the old Worker serving', async () => {
  const s = deploy({ uploadStatus: 500 });
  const made = await fill(s);
  const before = await read(s, made);
  const failed = await update(s);
  assert.deepEqual([failed.status, failed.body.reason, failed.body.oldWorkerRunning], [502, 'update_upload_failed', true], JSON.stringify(failed.body));
  const wrongToken = await update(s, { cloudflareApiToken: 'not-the-token' });
  assert.deepEqual([wrongToken.status, wrongToken.body.reason, s.script.uploads], [403, 'update_token_rejected', 1], JSON.stringify(wrongToken.body));
  // Only a full admin may update. A participant and a results admin sign the request correctly, with the right
  // token, and it never reaches Cloudflare; nor does one sent with a sign-in instead of a signature.
  const reached = s.script.apiCalls;
  for (const wallet of [made.people[0].wallet, s.resultsAdmin]) {
    const refused = await update(s, {}, wallet);
    assert.equal([401, 403].includes(refused.status), true, JSON.stringify(refused.body));
    assert.equal(refused.body.reason?.startsWith('update_') ?? false, false, JSON.stringify(refused.body));
  }
  const unsigned = await s.call('/admin/update-worker', { method: 'POST', token: made.people[0].token, body: { sessionSlug: SLUG, cloudflareApiToken: TOKEN, bundleUrl: BUNDLE_URL, bundleManifestUrl: MANIFEST_URL } });
  assert.equal(unsigned.status >= 400 && unsigned.status < 500, true, JSON.stringify(unsigned.body));
  assert.equal(s.script.apiCalls, reached);
  assert.equal(s.script.uploads, 1);
  assert.equal(s.running(), oldBundle);
  assert.equal((await s.call(`/capabilities?slug=${SLUG}`)).body.release, '1.0.0');
  assert.deepEqual(await read(s, made), before);
});
