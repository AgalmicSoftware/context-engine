'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = (relativePath) => fs.readFileSync(path.join(ROOT, relativePath), 'utf8');
const readIfPresent = (relativePath) => (
  fs.existsSync(path.join(ROOT, relativePath)) ? read(relativePath) : null
);

test('deployment docs distinguish source, deploy templates, and release bundles', () => {
  const boundaryDoc = read('deploy/README.md');
  const structureDoc = read('docs/repo-structure.md');

  assert.match(boundaryDoc, /workers\/sessionCorsWorker\//);
  assert.match(boundaryDoc, /deploy\/cloudflare\/session-worker\//);
  assert.match(boundaryDoc, /dist\/sessionCorsWorker\.bundle\.js/);
  assert.match(boundaryDoc, /GitHub Worker-bundle releases/);
  assert.match(structureDoc, /`deploy\/` holds reviewed, installable deployment packages/);
});

test('session Worker docs keep immutable publication separate from latest promotion', () => {
  const workerDoc = read('docs/session-cors-worker.md');

  assert.match(workerDoc, /publish-worker-bundles\.yml[^\n]*publishes verified bundle/);
  assert.match(workerDoc, /promote-worker-bundles\.yml[^\n]*re-verifies/);
  assert.doesNotMatch(workerDoc, /publish-worker-bundles\.yml[^\n]*(?:marks|marked)[^\n]*latest/i);
});

test('session creation docs align mode-specific deployment inputs', () => {
  const creationDoc = read('docs/session-creation-guide.md');

  assert.match(
    creationDoc,
    /\| Cloudflare API token[^\n]*deploy helper[^\n]*token-free alternative is the dashboard handoff/,
  );
  assert.match(creationDoc, /\| AI provider key[^\n]*every reachable `\/new` profile/);
  assert.match(creationDoc, /key for every provider used by the selected fast and\s+thinking\s+models,\s+and an OpenAI key while voice interviews are on/i);
  assert.doesNotMatch(creationDoc, /changes which single provider key is required/i);
});

test('canonical docs name both Hosted deployment paths', () => {
  const runModes = read('docs/run-modes.md');
  const architecture = read('ARCHITECTURE.md');
  const overview = read('docs/architecture-overview.md');
  const spec = read('spec.md');

  assert.doesNotMatch(read('README.md'), /needs only a Cloudflare deploy token/i);
  assert.match(runModes, /Cloudflare account, an AI-provider key \(OpenAI by default\), and\s+either a Cloudflare API token[\s\S]{0,80}or the token-free dashboard handoff/);
  assert.match(architecture, /Deploy helper[\s\S]{0,80}request-only Cloudflare API token/);
  assert.match(architecture, /Native Deploy to Cloudflare[\s\S]{0,80}token-free dashboard handoff/);
  assert.match(overview, /deploy helper with a request-only API token/);
  assert.match(overview, /native Deploy to Cloudflare template[\s\S]{0,100}token-free dashboard handoff/);
  assert.match(spec, /Session\s+Wizard's API-token[\s\S]{0,120}token-free path\s+uses the native Cloudflare dashboard handoff/);
});

test('profile docs link to the one profile description', () => {
  const home = 'run-modes.md#session-infrastructure-profiles';
  assert.match(read('docs/run-modes.md'), /^## Session Infrastructure Profiles$/m);
  for (const [relativePath, link] of [
    ['README.md', `docs/${home}`],
    ['ARCHITECTURE.md', `docs/${home}`],
    ['spec.md', `docs/${home}`],
    ['docs/scaling.md', home],
    ['docs/architecture-overview.md', home],
  ]) {
    assert.ok(read(relativePath).includes(`](${link})`), relativePath);
  }
});

test('profile docs use the current wizard labels', () => {
  const wizardPolicy = read('client/src/components/Sessions/setup/SetupPolicySections.tsx');
  const runModes = read('docs/run-modes.md');
  const workerDoc = read('docs/session-cors-worker.md');
  const e2eCadence = readIfPresent('docs/e2e-cadence.md');

  assert.match(wizardPolicy, /label=\{tr\('Runs on'\)\}/);
  assert.match(wizardPolicy, /\{ value: 'worker_canonical', label: tr\('Centralized'\) \}/);
  assert.match(wizardPolicy, /\{ value: 'evm_registry_canonical', label: tr\('Decentralized'\) \}/);
  assert.match(runModes, /Hosted & Fast[^#]{0,80}`Runs on` shows this as `Centralized`/);
  assert.match(runModes, /Trustless & Slower[^#]{0,80}`Runs on` shows this as `Decentralized`/);
  assert.match(workerDoc, /Hosted & Fast\*\* profile \(`Centralized` under\s+`Runs on`/);
  if (e2eCadence) {
    assert.match(e2eCadence, /Hosted & Fast profile \(`Centralized` under\s+\*\*Runs on\*\*/);
  }

  for (const [relativePath, source] of [
    ['README.md', read('README.md')],
    ['ARCHITECTURE.md', read('ARCHITECTURE.md')],
    ['docs/architecture-overview.md', read('docs/architecture-overview.md')],
    ['docs/scaling.md', read('docs/scaling.md')],
    ['docs/run-modes.md', runModes],
    ['docs/session-cors-worker.md', workerDoc],
    ['docs/session-creation-guide.md', read('docs/session-creation-guide.md')],
    ...(e2eCadence ? [['docs/e2e-cadence.md', e2eCadence]] : []),
  ]) {
    assert.doesNotMatch(
      source,
      /Centralized \(Cloudflare\)|Decentralized \(Arweave \+ EVM\)|Fast & Private \(Cloudflare\)|Trustless & Public \(Decentralized\)/,
      relativePath,
    );
    assert.doesNotMatch(source, /chooser (initially|opens)|path after selection/, relativePath);
  }
});

test('session Worker docs define group authority, counts, and id compatibility', () => {
  const workerDoc = read('docs/session-cors-worker.md');

  assert.match(workerDoc, /complete active membership set[\s\S]*Durable Object/);
  assert.match(workerDoc, /principal indexes[\s\S]*cannot prove that the set is empty/);
  assert.match(workerDoc, /503 with reason `worker_group_projection_unavailable`/);
  assert.match(workerDoc, /`crypto\.randomUUID\(\)`/);
  assert.match(workerDoc, /`0x` plus 40 hexadecimal\s+characters/);
  assert.match(workerDoc, /legacy\s+address-shaped IDs remain readable/);
  assert.match(workerDoc, /Join returns the coordinator's post-mutation\s+`memberCount`/);
  assert.match(workerDoc, /session-visible leave[\s\S]*restricted leave/);
});

test('route docs preserve legacy address-shaped Worker group links', () => {
  let checkedDocuments = 0;
  for (const relativePath of ['CHANGELOG.md', 'docs/MainSite.MAP.md', 'docs/e2e-testid-api.md']) {
    if (!fs.existsSync(path.join(ROOT, relativePath))) continue;
    checkedDocuments += 1;
    const routeDoc = read(relativePath);
    assert.match(routeDoc, /non-address[\s\S]{0,160}Worker[\s\S]{0,160}`\/group\/<groupId>/i, relativePath);
    assert.match(
      routeDoc,
      /address-shaped[\s\S]{0,160}Worker[\s\S]{0,160}`\/groups\?session(?:Slug|Name)=<slug>#group-<groupId>`/i,
      relativePath,
    );
  }
  if (fs.existsSync(path.join(ROOT, 'docs/MainSite.MAP.md'))) {
    const currentMap = read('docs/MainSite.MAP.md');
    assert.match(currentMap, /Legacy `sessionName` query links remain supported/);
    assert.match(currentMap, /`\/groups\?sessionSlug=<slug>#group-<groupId>`/);
  }
  assert.ok(checkedDocuments > 0, 'expected at least one public route document');
});

test('first-visit redirect configuration describes root-only eligibility', () => {
  const appConfig = read('client/src/variables/appConfig.ts');
  const flagContract = appConfig.match(
    /\/\/[^\n]*\nexport const CE_FIRST_VISIT_ROOT_REDIRECT_ENABLED = readPublicBoolEnv\(/,
  )?.[0] || '';

  assert.match(flagContract, /initial normalized root document load/);
  assert.doesNotMatch(flagContract, /cached-session|session document/i);
});

test('chain-neutral deployment docs keep deployment separate from supported-chain policy', () => {
  const foundryDoc = read('foundry/script/README.md');
  const packageJson = JSON.parse(read('package.json'));

  assert.equal(packageJson.scripts['deploy:evm'], 'node scripts/deploy-evm.mjs');
  assert.match(foundryDoc, /npm run deploy:evm/);
  assert.match(foundryDoc, /does not update the client contract\s+manifest or make the target chain supported/i);
});

test('architecture docs inventory Session Worker agents and encrypted-envelope export boundaries', () => {
  const overview = read('docs/architecture-overview.md');
  const spec = read('spec.md');

  for (const [relativePath, source] of [
    ['docs/architecture-overview.md', overview],
    ['spec.md', spec],
  ]) {
    assert.match(source, /workers\/sessionCorsWorker\/agent\//, relativePath);
    assert.match(source, /workers\/shared\//, relativePath);
    assert.match(source, /\/storage\/export-envelopes/, relativePath);
  }

  assert.match(spec, /\/api\/agent\/\*/);
  assert.match(spec, /Bot webhook, command, and Mini App routes are retired/);
  assert.match(spec, /\/telegram\/agent\/api\/\*/);
  assert.match(spec, /ce-agent-access\/SKILL\.md/);
  assert.match(spec, /\/admin\/abuse-summary/);
  assert.match(overview, /AgentHttp -.->\|policy-enabled direct submit\| Contracts/);
  assert.match(overview, /Surveys contract[\s\S]{0,120}remain canonical/);
});

test('public agent docs define fresh single-Worker storage and deployment', () => {
  const agentReadme = read('workers/sessionCorsWorker/agent/README.md');
  assert.match(agentReadme, /AGENT_MANAGED_ROOT_SECRET/);
  assert.match(agentReadme, /Hosted & Fast uses canonical Cloudflare payload storage/);
  assert.match(agentReadme, /Trustless & Slower/);
  assert.match(agentReadme, /SessionWriteCoordinator/);
  assert.match(agentReadme, /ce-agent:/);
});

test('architecture docs distinguish Base support policy from active manifest state', () => {
  const overview = read('docs/architecture-overview.md');
  const architecture = read('ARCHITECTURE.md');
  const agentGuide = readIfPresent('AGENTS.md');

  for (const [relativePath, source] of [
    ['docs/architecture-overview.md', overview],
    ['ARCHITECTURE.md', architecture],
    ...(agentGuide ? [['AGENTS.md', agentGuide]] : []),
  ]) {
    assert.match(source, /Base\s+Sepolia[\s\S]{0,180}best-effort/i, relativePath);
    assert.match(source, /Base\s+Sepolia[\s\S]{0,240}not\s+an\s+actively\s+supported/i, relativePath);
    assert.match(source, /canonical[^\n]*manifest|manifest[^\n]*canonical/i, relativePath);
  }

  assert.match(architecture, /## Contract Addresses[\s\S]*OP Sepolia \(11155420\)/);
  assert.match(architecture, /### Historical Base Sepolia Record/);
  assert.match(architecture, /maps each configured chain ID/);
  assert.doesNotMatch(architecture, /^\| Base Sepolia \(84532\) \|/m);
});

test('session publication docs keep Worker-canonical and chain-backed effects separate', () => {
  const architecture = read('ARCHITECTURE.md');
  const spec = read('spec.md');
  const wizardMap = readIfPresent('docs/SessionWizard.MAP.md');
  const publishFlow = wizardMap?.match(/### Publish flow[\s\S]*?```text([\s\S]*?)```/)?.[1] || '';
  const publishFlowLines = publishFlow.split('\n');
  const registryRefreshLine = publishFlowLines.find((line) => line.includes('registry refresh')) || '';
  const hostedSettlementLine = publishFlowLines.find((line) => line.includes('Hosted & Fast success')) || '';

  assert.match(architecture, /No Arweave upload, registry write, RPC call, gas payment, or EVM transaction/);
  assert.match(spec, /Hosted & Fast publishes canonical Worker config without EVM\/Arweave/);
  assert.match(spec, /Worker-canonical Cloudflare storage[\s\S]{0,240}does not infer plaintext/);
  assert.doesNotMatch(spec, /Worker-canonical sessions use Worker authority:[\s\S]{0,160}default to plaintext/);
  if (wizardMap) {
    assert.match(wizardMap, /Hosted & Fast completes against canonical\s+Worker state without Arweave or EVM/);
    assert.match(wizardMap, /when the profile requires EVM registration/);
    assert.match(registryRefreshLine, /chain-backed success/);
    assert.match(hostedSettlementLine, /without the registry publish adapter/);
    assert.match(wizardMap, /Feeds profile-selected Worker config persistence or Arweave metadata\/EVM registration/);
    assert.match(wizardMap, /default Hosted profile, which compiles to Cloudflare/);
    assert.match(wizardMap, /pending on-chain SBT metadata\/deploy\/finalize, independent of the session authority profile/);
    assert.match(wizardMap, /deferred draft held in tab memory[\s\S]{0,120}does not survive reload/);
  }
});

test('active agent docs preserve HTTP access and distinguish historical review evidence', () => {
  const contract = readIfPresent('docs/agent-native-contract.md');
  const workerDoc = read('docs/session-cors-worker.md');
  const architecture = read('ARCHITECTURE.md');
  const readme = read('README.md');
  const research = readIfPresent('docs/session-interview-research.md');

  // The log-in dialog's agent token control is hidden for now, so the README doesn't offer it.
  assert.doesNotMatch(readme, /Agent token login in the browser/);
  assert.doesNotMatch(readme, /Optional Telegram bot and Mini App adapters/);
  assert.match(architecture, /OnePageSessionAgentShell\.tsx/);
  assert.match(architecture, /agentSessionBackend\.ts/);
  assert.doesNotMatch(architecture, /telegramAgentData\.ts|telegramSessionBackend\.ts/);
  assert.doesNotMatch(workerDoc, /stale legacy flags/);
  assert.match(workerDoc, /historical `telegram`|Historical explicit\s+`telegram`/);
  assert.doesNotMatch(read('workers/sessionCorsWorker/agent/README.md'), /\bBridge\b/);
  assert.doesNotMatch(workerDoc, /Telegram-first|Telegram remains independently optional/);
  if (contract) {
    assert.match(contract, /Session Worker now owns the canonical authenticated/);
    assert.match(contract, /humanApproved[\s\S]{0,200}not verified evidence of\s+human review/);
    assert.match(contract, /Historical verified review labels/);
    assert.match(contract, /separate explicit operational request/);
    assert.match(contract, /not an exactly-once\s+execution guarantee/);
    assert.doesNotMatch(contract, /telegramAgentOnlyMode\.mjs|implements the bot-first Telegram flow/);
  }
  if (research) {
    assert.match(research, /agentOnlyMode\.mjs/);
    assert.match(research, /Current HTTP routes cannot create those review records/);
  }
});
