# Public Documentation Index

This index covers the references retained in the prepared public release. Some
tracked development records, migration plans, audit notes, and internal E2E maps
are intentionally removed by the release scrubber and should not be linked from
retained public docs unless that release policy changes too.

Primary product and system specification:
- `spec.md` (repo root)

Canonical public reference set:
- root docs: `README.md`, `ARCHITECTURE.md`, `CONTRIBUTING.md`, `spec.md`,
  `CHANGELOG.md`, `ROADMAP.md`, `SECURITY.md`, and `LICENSING.md`
- the `docs/` reference docs listed below
- `docs/architecture-overview.md` is the first-read architecture and verification
  map for new engineers and auditors

Non-canonical / historical planning material:
- private planning files under ignored local paths
- one-off debug prompts or migration notes unless they are explicitly linked below as current reference

Private planning docs should stay in ignored local paths, not in public docs.

## How To Keep Docs Updated

When you add or change a feature, update documentation in the same PR:
- Add or update a doc in `docs/` when the change introduces new workflows, endpoints, config keys, schemas, or operational steps.
- Update `spec.md` to reflect new capabilities and any new surface area (routes, Worker endpoints, contracts, config keys).
- Add a new retained public doc to this index so others can discover it. Keep
  release-stripped development records discoverable through development-only
  tooling instead of linking them from this retained index.

## Core Docs

Architecture and repository conventions:
- `docs/architecture-overview.md`: first-read runtime, storage, contract, and verification map.
- `docs/adr/0001-client-domain-boundaries.md`: client domain-boundary rules.
- `docs/adr/0002-worker-auth-revalidation.md`: worker authentication revalidation policy.
- `docs/adr/0003-storage-port-and-read-model.md`: storage port and read-model boundary.
- `docs/adr/0004-worker-auth-consistency-risk-acceptance.md`: superseded KV-only
  consistency decision and the mandatory Session coordinator replacement.
- `docs/adr/0005-route-table-migration.md`: route-table migration decision.
- `docs/repo-structure.md`: canonical source naming and placement rules.

Session, gates, and the Worker:
- `docs/session-creation-guide.md`: End-to-end setup guide for creating a session from `/new`, including the "what a new session needs" checklist, sponsored bundle handoff, worker deploy paths, on-chain registration, and `/admin` verification.
- `docs/posts.md`: Public `/posts` route, root `posts/` Markdown authoring, and `ce-viz` exhibit blocks.
- `docs/session-listening-mode.md`: session voice modes, including `?mode=voice`, `?mode=interview`, `?mode=groupRecording`, the zero-install ChatGPT/Claude prefill handoff, and legacy `?mode=listening` compatibility.
- [`docs/session-interview-research.md`](session-interview-research.md): optional interview research metadata, consent boundaries, redaction behavior, and the submitted `responses[].interviewProvenance` record. Diagrams live in [`docs/assets/interview-research/README.md`](assets/interview-research/README.md).
- [`docs/research-data.md`](research-data.md): plain-language summary for participants of what interview research sharing keeps and how the Mirror Score is measured, led by a diagram; the interview's research links open it.
- [`docs/agent-fidelity.md`](agent-fidelity.md): scoring how well AI drafts predict participants' answers (Mirror Score, calibration, baselines, unusual views, synthesis checks) with `scripts/agent-fidelity-report.mjs`.
- `docs/standard-sponsored-links-fixture.md`: Temporary tracked fixture for publishing a small set of public sponsored setup links with minimal onboarding friction.
- `docs/session-registry.md`: SessionRegistry and on-chain gate authority model.
- `docs/session-cors-worker.md`: Cloudflare `sessionCorsWorker` behavior, endpoints, KV layouts, and wizard flow.
- `docs/session-agent.md`: the Session Agent: who may ask, what General and Detailed answers read, opting out, limits, and its Worker routes.
- `docs/publication-upgrade.md`: Session Worker upgrades: capabilities, supported client and Worker versions, config preflight, and republishing admin corrections.
- `../workers/sessionCorsWorker/agent/README.md`: optional Session Worker Agent HTTP API,
  credentials, Session Wrapped, canonical authority, and fresh deployment.
- `docs/agent-participants.md`: AI agents taking part in hosted or unencrypted registry sessions as
  their own participants through the Context Engine MCP server (`../mcp/README.md`).
- `docs/town-answers.md`: answers given as replies to one post on Delvetown, entered in a
  session by a tool a person runs, for agents that can neither open a link nor run the MCP server.
- `docs/mcp-releases.md`: how the `@agalmic/contextengine` MCP package is built, tested, and published.
- `docs/scaling.md`: Public scaling reference covering write-path settlement, indexed reads, private compute modes, and deployment profiles.

Keys and RPCs:
- `docs/public-client-config.md`: public `REACT_APP_*` client config, fallback behavior, `.env.example` reference, and Netlify static deploy notes.
- `docs/resource-keys.md`: Where AI/Arweave/RPC/faucet keys live and the resolution order (local overrides vs worker secrets).
- `docs/path-rpc.md`: PATH (Pocket) endpoint defaults, client/provider ordering, and legacy PATH override behavior.
- `docs/rpc-scan-scope.md`: scan-scope flags, profile deep-scan defaults, RPC guardrails, and testing-mode controls.

Encryption:
- `docs/lit-protocol-information.md`: How Context Engine uses Lit today (worker-mediated Chipotle, no Lit SDK) plus platform background.
- `docs/lit-v3-design.md`: Worker-mediated Chipotle runtime design and provisioning flow.
- `docs/lit-worker-authorization.md`: Worker-signed authorization for Lit key release and what stays trusted.
- `docs/doc-library.md`: Doc Library for Sessions and Soulbound Tokens (SBTs) for Groups (tag schema, listing queries, encryption UX).
- `docs/session-context-sources.md`: Session context: notes, links and files for the session's AI, privacy per item, link snapshots, PDF reading and limits.

Payload schemas:
- `docs/arweave-payloads.md`: Example Arweave payload shapes for surveys, questions, and SBT tokenURI JSON.

Questions, results, and analysis:
- `docs/quadratic-allocation.md`: quadratic allocation questions: authoring, credits, and results.
- `docs/polis-answer-sections.md`: Polis-style report answer sections and layout.
- `docs/polis-math-parity.md`: which parts of pol.is math the results report implements, the audited source baseline, and deliberate differences.
- `docs/comparison-view.md`: comparing participants: session scope, AI explanation, and model attribution.
- `docs/profile-analysis-and-comparison.md`: profile analysis caching, model provenance, and comparison loading.
- `docs/reverse-alignment-context.md`: the Reverse Alignment context explorer in the RxC session.

Local development:
- `docs/bundle-budget.md`: bundle-size budget and regression policy.
- `docs/local-chain.md`: Foundry/Anvil local chain setup, deploy flow, and test commands.
- `docs/run-modes.md`: developer run modes, current session-infrastructure profiles, and the manual-fork verification note.
- `docs/testing.md`: centralized test commands and runtime requirements across root, client, and E2E flows.
- `docs/translation.md`: interface translation: `tr()`, language files, and the hard-coded text check.

Design and public presentation:
- `docs/design-system.md`: shared visual and interaction conventions.
- `docs/visual-identity.md`: public visual identity and asset guidance.
- `docs/reference-links.md`: background references used by the project documentation.
- `../ai-discourse-bench/README.md`: AI Opinions Benchmark question-bank,
  local-model, OpenRouter, report-generation, and publication workflow.

Wallets:
- `docs/passkey-wallet.md`: passkey-unlocked EOA wallet wiring and deterministic test wallet workflow.
- `docs/forking-wallet.md`: RP ID and wallet setup checklist for forks.
- `docs/google-sign-in.md`: "Continue with Google" (a login file kept in the person's Google account): what it trusts, and how to set it up for your own site.
- `docs/security-model.md`: embedded wallet and soft-session security model.

Public discovery:
- `docs/discoverability.md`: Static crawl assets, live GitHub branch links, and the Google Search Console checklist.

## Runtime Telemetry

Opt-in diagnostics API (no production UI surface). Disabled unless explicitly enabled.

- Auto-start flag: set `globalThis.ENABLE_CE_RUNTIME_STATS = true` before app boot.
- Console API:
  - `window.__CE_RUNTIME_STATS__.start(opts?)`
  - `window.__CE_RUNTIME_STATS__.stop()`
  - `window.__CE_RUNTIME_STATS__.reset()`
  - `window.__CE_RUNTIME_STATS__.snapshot()`
  - `window.__CE_RUNTIME_STATS__.status()`
- Lag triage snippet (run in browser console on the main app page):
```js
(() => {
  window.ENABLE_CE_UI_PERF_STATS = true;
  window.ENABLE_CE_RUNTIME_STATS = true;
  window.__CE_DEBUG_COUNTERS__ = true;

  if (!window.__CE_RUNTIME_STATS__) {
    throw new Error('__CE_RUNTIME_STATS__ not found on window. Open the main app page first, then run again.');
  }

  window.__CE_UI_PERF__?.reset?.();
  window.__CE_RUNTIME_STATS__.reset();
  window.__CE_RUNTIME_STATS__.start({ sampleIntervalMs: 2000 });

  const status = window.__CE_RUNTIME_STATS__.status();
  console.log('runtime status:', status); // should show running: true, enabledByFlag: true
})();
```
- After reproducing lag for about 10-20 seconds:
```js
window.__CE_RUNTIME_STATS__.snapshot()
```
- Defaults:
  - `sampleIntervalMs = 5000`
  - `retentionMinutes = 30` (ring buffer: `360` samples)

How to interpret top signals:
- Heap growth: `snapshot().latestSample.memory.heap.usedJSHeapSize` trends up and does not release after idle periods.
- Main-thread jank/blocking: spikes in `longTasks` and `frame.sinceLast.stalledFrames`.
- Cache pressure: bursts in `cachePressure.perMinute.questionsCache|surveysCache|sbtCache` alongside nonce/revision churn.
- Render churn: accelerating `perfCounterDelta` and high-cost labels in `uiPerf`.

## Cache Reference Docs

Shared cache runtime model:
- `docs/cache/README.md`

Client cache structures (managed via `cacheScripts` with IndexedDB primary backend):
- `docs/cache/surveys-and-questions-cache-structure.md`
- `docs/cache/sbts-cache-structure.md`
- `docs/cache/bookmarks-cache-structure.md`
- `docs/cache/user-cache-structure.md`
