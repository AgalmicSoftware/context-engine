import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { PACKAGE, REPOSITORY, TARBALL, RECEIPT, collectInputs, inspectPackage,
  integrity, publicationDecision, selectPackageAttempt, stagePackage, validateRun, verifyArtifact } from './mcp-release-artifacts.mjs';
import { previewPublication, publishVerified, readRegistry } from './publish-mcp.mjs';
import { setMcpVersion } from './set-mcp-version.mjs';

const SHA = 'a'.repeat(40);
const manifest = { name: PACKAGE, version: '0.1.2', publishConfig: { access: 'public', registry: 'https://registry.npmjs.org/' },
  repository: { url: `https://github.com/${REPOSITORY}` }, bin: { contextengine: 'dist/contextengine.mjs' } };
const goodRun = (head = SHA) => ({ name: 'CI', path: '.github/workflows/ci.yml', event: 'push', status: 'completed',
  conclusion: 'success', head_branch: 'main', head_sha: head, id: 123, run_attempt: 2,
  repository: { full_name: REPOSITORY }, head_repository: { full_name: REPOSITORY } });
const registry = { name: PACKAGE, 'dist-tags': { latest: '0.1.0' }, versions: {} };
const receipt = { version: '0.1.2', integrity: 'sha512-fixture' };
const published = { ...registry, 'dist-tags': { latest: '0.1.2' }, versions: {
  '0.1.2': { dist: { integrity: receipt.integrity, attestations: { url: 'https://registry.npmjs.org/attestations/fixture' } } },
} };

// A clock that moves only when the publisher waits, and fails a poll that never stops.
const fakeClock = () => {
  let time = 0;
  const clock = { waits: 0, now: () => time, wait: async (ms) => {
    assert.ok(++clock.waits <= 100, 'the registry poll must be bounded');
    time += ms;
  } };
  return clock;
};

function archive(extra = [], patch = {}) {
  const entries = [
    ['package/LICENSE', 'Fixture license'], ['package/README.md', 'Fixture readme'],
    ['package/dist/THIRD_PARTY_LICENSES.txt', 'Fixture dependency licenses'],
    ['package/dist/contextengine.mjs', '#!/usr/bin/env node\nconsole.log("fixture");'],
    ['package/package.json', JSON.stringify({ ...manifest, ...patch })], ...extra,
  ];
  const blocks = [];
  for (const [name, text, type = '0'] of entries) {
    const body = Buffer.from(text), header = Buffer.alloc(512);
    header.write(name, 0, 100); header.write('0000644\0', 100); header.write('0000000\0', 108);
    header.write('0000000\0', 116); header.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
    header.write('00000000000\0', 136); header.fill(32, 148, 156); header.write(type, 156);
    header.write('ustar\0', 257); header.write('00', 263);
    header.write(`${header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(header, body, Buffer.alloc((512 - body.length % 512) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

test('only successful canonical push CI on the current public main can publish', () => {
  assert.equal(validateRun(goodRun(), SHA).runAttempt, '2');
  for (const patch of [
    { event: 'pull_request' }, { conclusion: 'failure' }, { status: 'in_progress' },
    { head_branch: 'release-staging' }, { head_branch: 'master' }, { name: 'Other CI' },
    { path: '.github/workflows/other.yml' }, { head_repository: { full_name: 'fixture/fork' } },
    { repository: { full_name: 'fixture/fork' } }, { id: '1/../../' }, { run_attempt: 0 },
  ]) assert.throws(() => validateRun({ ...goodRun(), ...patch }, SHA));
  assert.throws(() => validateRun(goodRun(), 'b'.repeat(40)), /stale/);
});

test('package inspection allows only the five regular package files and supported metadata', () => {
  assert.equal(inspectPackage(archive()).manifest.version, '0.1.2');
  for (const extra of [
    [['package/../secret', 'x']], [['package/README.md', 'duplicate']],
    [['package/link', '', '2']], [['package/.env', 'fixture']],
  ]) assert.throws(() => inspectPackage(archive(extra)));
  assert.throws(() => inspectPackage(archive([], { dependencies: { unexpected: '1' } })));
  assert.throws(() => inspectPackage(archive([], { version: '0.1.2-beta.1' })));
  const corrupt = Buffer.from(archive()); corrupt[15] ^= 1;
  assert.throws(() => inspectPackage(corrupt));
});

test('artifact verification binds tarball, version, complete local bundle inputs and CI attempt', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ce-mcp-artifact-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, value) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), value); };
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  write('mcp/package.json', JSON.stringify(manifest));
  write('mcp/package-lock.json', JSON.stringify({ name: PACKAGE, version: manifest.version, packages: { '': { version: manifest.version } } }));
  for (const path of ['mcp/README.md', 'mcp/LICENSE', 'package-lock.json', 'scripts/mcp-bundle.mjs',
    'mcp/bin/context-engine-mcp.mjs', 'shared/questions/types.mjs', 'client/src/contractsABI/example.json']) write(path, 'fixture');
  const inputs = { 'mcp/bin/context-engine-mcp.mjs': {}, 'shared/questions/types.mjs': {},
    'client/src/contractsABI/example.json': {}, 'mcp/node_modules/ethers/index.js': {} };
  write('dist/mcp.metafile.json', JSON.stringify({ inputs }));
  const hashes = collectInputs(root, { inputs });
  assert(hashes['shared/questions/types.mjs']); assert(hashes['client/src/contractsABI/example.json']);
  assert(!hashes['mcp/node_modules/ethers/index.js']);
  assert.throws(() => collectInputs(root, { inputs: { 'private/fixture.mjs': {} } }), /unsupported/);
  assert.throws(() => collectInputs(root, { inputs: { '../fixture.mjs': {} } }));
  git('init', '-q'); git('add', '.');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@localhost', 'commit', '-qm', 'fixture');
  const commit = git('rev-parse', 'HEAD');
  write('source.tgz', archive());
  const directory = join(root, 'output');
  const staged = stagePackage({ root, tarball: join(root, 'source.tgz'), output: directory, env: {
    GITHUB_SHA: commit, GITHUB_REPOSITORY: REPOSITORY, GITHUB_REF: 'refs/heads/main', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2',
  } });
  const verify = (run = goodRun(commit), packageAttempt = '2') => verifyArtifact({ root, directory, run, packageAttempt });
  assert.equal(verify().integrity, integrity(readFileSync(join(root, 'source.tgz'))));
  // A later attempt that re-ran only failed jobs publishes the package attempt 2 tested.
  assert.equal(verify({ ...goodRun(commit), run_attempt: 3 }).runAttempt, '2');
  assert.throws(() => verify(goodRun(commit), '1'), /runAttempt mismatch/);
  assert.throws(() => verify({ ...goodRun(commit), run_attempt: 1 }), /newer than the CI attempt/);
  assert.throws(() => verify({ ...goodRun(commit), id: 124 }), /runId mismatch/);
  assert.throws(() => verifyArtifact({ root, directory, run: goodRun(commit) }));
  write('shared/questions/types.mjs', 'changed');
  assert.throws(verify, /source input mismatch/); write('shared/questions/types.mjs', 'fixture');
  write(`output/${TARBALL}`, archive([], { version: '0.1.3' }));
  assert.throws(verify); write(`output/${TARBALL}`, archive());
  write(`output/${RECEIPT}`, JSON.stringify({ ...staged, integrity: 'wrong' }));
  assert.throws(verify, /integrity/); write(`output/${RECEIPT}`, JSON.stringify(staged));
  write('mcp/package-lock.json', JSON.stringify({ version: '0.1.3', packages: { '': { version: '0.1.3' } } }));
  assert.throws(verify);
});

test('publication takes the newest package this run uploaded, never a stale or foreign one', () => {
  const pkg = (attempt, patch = {}) => ({ name: `mcp-package-${SHA}-${attempt}`, expired: false,
    workflow_run: { id: 123, head_sha: SHA }, ...patch });
  const listing = (...artifacts) => ({ total_count: artifacts.length, artifacts });
  const select = (artifacts, runAttempt = '2') => selectPackageAttempt(listing(...artifacts), { sourceCommit: SHA, runAttempt });
  const other = { name: 'worker-bundles-x', expired: false, workflow_run: { id: 123, head_sha: SHA } };
  assert.equal(select([pkg(1), other]), '1', 'failed jobs re-run: attempt 1 built the package');
  assert.equal(select([pkg(1), pkg(2)]), '2', 'all jobs re-run: the newest package wins');
  assert.equal(select([pkg(2), pkg(1)]), '2', 'GitHub lists the newest artifact first');
  assert.equal(select([pkg(2)], '2'), '2');
  assert.throws(() => select([pkg(1), pkg(3)]), /newer than the CI attempt/);
  assert.throws(() => select([other]), /no tested MCP package/);
  assert.throws(() => select([pkg(1, { expired: true })]), /expired; re-run all CI jobs/);
  assert.throws(() => select([pkg(1, { workflow_run: { id: 123, head_sha: 'b'.repeat(40) } })]), /another commit/);
  assert.throws(() => select([pkg('2x')]));
  assert.throws(() => select([pkg(0)]));
  assert.throws(() => selectPackageAttempt({ total_count: 101, artifacts: [pkg(1)] }, { sourceCommit: SHA, runAttempt: '2' }), /incomplete/);
});

test('release decisions are idempotent and never overwrite a version or downgrade latest', () => {
  assert.equal(publicationDecision(receipt, registry), 'publish');
  assert.equal(publicationDecision(receipt, published), 'already-published');
  assert.throws(() => publicationDecision({ ...receipt, integrity: 'different' }, published), /bump the MCP version/);
  assert.throws(() => publicationDecision(receipt, { ...registry, 'dist-tags': { latest: '1.0.0' } }), /backward/);
  assert.throws(() => publicationDecision(receipt, {}));
});

test('registry network/auth/outage failures cannot become an absent-version decision', async () => {
  for (const status of [401, 403, 404, 429, 500, 503]) {
    await assert.rejects(readRegistry(async () => ({ status })), /registry unavailable/);
  }
  await assert.rejects(readRegistry(async () => { throw new Error('offline'); }), /offline/);
  await assert.rejects(readRegistry(async () => ({ status: 200, text: async () => 'broken JSON' })));
});

test('the pack smoke previews the decision, and an unread registry decides nothing', async () => {
  assert.equal(await previewPublication(receipt, async () => registry), 'publish');
  assert.equal(await previewPublication(receipt, async () => published), 'already-published');
  await assert.rejects(previewPublication({ ...receipt, integrity: 'different' }, async () => published), /bump the MCP version/);
  assert.equal(await previewPublication(receipt, async () => { throw new Error('offline'); }), 'unchecked (offline)');
  const smoke = readFileSync(new URL('./mcp-pack-smoke.mjs', import.meta.url), 'utf8');
  assert.match(smoke, /if \(process\.env\.MCP_RELEASE_OUTPUT\) \{[\s\S]*?await previewPublication\(receipt\)/);
});

test('dry runs and duplicate releases never invoke publication', async () => {
  for (const [data, dryRun, expected] of [[registry, true, 'dry-run:publish'], [published, false, 'already-published']]) {
    let calls = 0;
    assert.equal(await publishVerified({ receipt, getRegistry: async () => data, checkSource: () => {},
      dryRun, publish: () => { calls++; } }), expected);
    assert.equal(calls, 0);
  }
});

test('publication rechecks source, uses the supplied tarball and verifies the registry result', async () => {
  let reads = 0, checks = 0, actualTarball;
  assert.equal(await publishVerified({ receipt, tarball: '/fixture/tested.tgz',
    getRegistry: async () => reads++ < 2 ? registry : published,
    checkSource: () => { checks++; }, publish: (path) => { actualTarball = path; } }), 'published');
  assert.equal(checks, 2); assert.equal(actualTarball, '/fixture/tested.tgz');
  checks = 0;
  await assert.rejects(publishVerified({ receipt, getRegistry: async () => registry,
    checkSource: () => { if (++checks === 2) throw new Error('main advanced'); },
    publish: () => assert.fail('must not publish stale source') }), /main advanced/);
});

test('ambiguous publish response is reconciled without retrying the upload', async () => {
  let reads = 0, publishes = 0;
  assert.equal(await publishVerified({ receipt,
    getRegistry: async () => reads++ < 2 ? registry : published, checkSource: () => {},
    publish: () => { publishes++; throw new Error('connection closed'); } }), 'published:verified-after-error');
  assert.equal(publishes, 1);
  await assert.rejects(publishVerified({ receipt, getRegistry: async () => registry, checkSource: () => {},
    publish: () => { throw new Error('offline'); }, ...fakeClock() }), /not confirmed/);
  const noProvenance = structuredClone(published); delete noProvenance.versions['0.1.2'].dist.attestations;
  reads = 0;
  await assert.rejects(publishVerified({ receipt, getRegistry: async () => reads++ < 2 ? registry : noProvenance,
    checkSource: () => {}, publish: () => {}, ...fakeClock() }), /provenance/);
});

test('after publishing, the registry is read for up to ten minutes until it lists the version', async () => {
  // npm lists the version a few reads later, one read failing and one still showing the old latest.
  const oldLatest = { ...published, 'dist-tags': { latest: '0.1.0' } };
  const answers = [registry, registry, registry, new Error('registry unavailable (503)'), oldLatest, published];
  let reads = 0, publishes = 0;
  const listed = fakeClock();
  assert.equal(await publishVerified({ receipt, checkSource: () => {}, ...listed,
    getRegistry: async () => {
      const answer = answers[Math.min(reads++, answers.length - 1)];
      if (answer instanceof Error) throw answer;
      return answer;
    },
    publish: () => { publishes++; } }), 'published');
  assert.deepEqual({ publishes, waits: listed.waits }, { publishes: 1, waits: 3 });

  // npm once took four minutes to list a published version; that still counts.
  const slow = fakeClock();
  assert.equal(await publishVerified({ receipt, checkSource: () => {}, ...slow, publish: () => {},
    getRegistry: async () => slow.now() < 240_000 ? registry : published }), 'published');
  assert.equal(slow.now(), 240_000);

  // A version npm never lists is unconfirmed after ten minutes, and the upload isn't repeated.
  // The error says how to check by hand whether the publish went through.
  const never = fakeClock();
  publishes = 0;
  await assert.rejects(publishVerified({ receipt, checkSource: () => {}, ...never,
    getRegistry: async () => registry, publish: () => { publishes++; } }),
  (error) => /not confirmed within ten minutes/.test(error.message)
    && error.message.includes(`npm view ${PACKAGE}@0.1.2 dist.integrity`)
    && error.message.includes(receipt.integrity) && /while main is unchanged a rerun skips/.test(error.message));
  assert.deepEqual({ publishes, waits: never.waits, elapsed: never.now() }, { publishes: 1, waits: 60, elapsed: 600_000 });

  // A registry down for the whole window says so.
  reads = 0;
  await assert.rejects(publishVerified({ receipt, checkSource: () => {}, ...fakeClock(), publish: () => {},
    getRegistry: async () => { if (reads++ < 2) return registry; throw new Error('registry unavailable (503)'); } }),
  (error) => /not confirmed/.test(error.message) && /503/.test(error.cause?.message));

  // So does one that went down after listing the version without its provenance yet.
  const noProvenance = structuredClone(published); delete noProvenance.versions['0.1.2'].dist.attestations;
  reads = 0;
  await assert.rejects(publishVerified({ receipt, checkSource: () => {}, ...fakeClock(), publish: () => {},
    getRegistry: async () => {
      reads++;
      if (reads <= 2) return registry;
      if (reads === 3) return noProvenance;
      throw new Error('registry unavailable (503)');
    } }),
  (error) => /not confirmed/.test(error.message) && /503/.test(error.cause?.message));

  // Other contents under this version fail at once, without waiting for latest to move.
  const other = structuredClone(oldLatest); other.versions['0.1.2'].dist.integrity = 'sha512-other';
  const mismatch = fakeClock();
  reads = 0;
  await assert.rejects(publishVerified({ receipt, checkSource: () => {}, ...mismatch, publish: () => {},
    getRegistry: async () => reads++ < 2 ? registry : other }), /integrity mismatch/);
  assert.equal(mismatch.waits, 0);
});

test('workflow publishes only the CI artifact, defaults to dry-run and serializes publication', () => {
  const workflow = readFileSync(new URL('../.github/workflows/publish-mcp.yml', import.meta.url), 'utf8');
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(workflow, /workflow_run:\s+branches: \[main\]/);
  assert.match(workflow, /cancel-in-progress: false/);
  // Room for the ten-minute registry wait after a publish that can take two.
  assert.ok(Number(workflow.match(/timeout-minutes: (\d+)/)[1]) >= 15, 'job timeout must cover the registry wait');
  assert.match(workflow, /if: vars.MCP_NPM_PUBLISH_ENABLED != 'true'/);
  assert.match(workflow, /if: vars.MCP_NPM_PUBLISH_ENABLED == 'true'/);
  assert.match(workflow, /id-token: write/);
  assert.doesNotMatch(workflow, /contents: write|npm (?:ci|install|pack)|secrets\.|cache:/);
  assert.match(workflow, /run-id: \$\{\{ steps.run.outputs.runId \}\}/);
  assert.match(workflow, /mcp-package-\$\{\{ steps.run.outputs.sourceCommit \}\}-\$\{\{ steps.run.outputs.packageAttempt \}\}/);
  assert.equal(workflow.match(/MCP_PACKAGE_ATTEMPT: \$\{\{ steps.run.outputs.packageAttempt \}\}/g)?.length, 2);
  assert.match(ci, /MCP_RELEASE_OUTPUT: \$\{\{ runner.temp \}\}\/mcp-release/);
  assert.match(ci, /mcp-package-\$\{\{ github.sha \}\}-\$\{\{ github.run_attempt \}\}/);
});

test('one command sets the MCP version everywhere it is stated, and nowhere else', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'ce-mcp-version-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (name, text) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  const read = (name) => readFileSync(join(root, name), 'utf8');
  write('mcp/package.json', JSON.stringify({ name: PACKAGE, version: '0.9.3' }, null, 2));
  // A dependency that happens to share the number keeps it.
  write('mcp/package-lock.json', JSON.stringify({ name: PACKAGE, version: '0.9.3',
    packages: { '': { version: '0.9.3' }, 'node_modules/other': { version: '0.9.3' } } }, null, 2));
  write('mcp/README.md', '## Upgrading to 0.9.3\n\nNotes.\n\n## Upgrading to 0.9.0\n');
  write('CHANGELOG.md', '## [Unreleased]\n\n### MCP 0.9.3 — ships by an npm publish\n\n### MCP 0.9.2\n');
  // A two-digit last part, as when the MCP takes the application's version.
  assert.deepEqual(setMcpVersion(root, '0.9.35'), ['mcp/package.json', 'mcp/package-lock.json', 'mcp/README.md', 'CHANGELOG.md']);
  assert.equal(JSON.parse(read('mcp/package.json')).version, '0.9.35');
  const lock = JSON.parse(read('mcp/package-lock.json'));
  assert.deepEqual([lock.version, lock.packages[''].version, lock.packages['node_modules/other'].version], ['0.9.35', '0.9.35', '0.9.3']);
  assert.equal(read('mcp/README.md'), '## Upgrading to 0.9.35\n\nNotes.\n\n## Upgrading to 0.9.0\n');
  assert.equal(read('CHANGELOG.md'), '## [Unreleased]\n\n### MCP 0.9.35 — ships by an npm publish\n\n### MCP 0.9.2\n');
  // Run again, it changes nothing; a version that is not a stable one is refused.
  assert.deepEqual(setMcpVersion(root, '0.9.35'), []);
  assert.throws(() => setMcpVersion(root, '0.9.36-beta.1'), /stable version/);
});
