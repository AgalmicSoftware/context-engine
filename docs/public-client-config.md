# Public Client Config

`client/src/variables/appConfig.ts` is the public config reader.
Deployment URLs, feature toggles, and environment-specific client defaults can
be overridden with `REACT_APP_*` variables, while deployment endpoint ownership
stays centralized in `client/src/variables/publicDeploymentConfig.ts`.

## Source of Truth

- Canonical example file: `client/.env.example`
- Deployment endpoint owner: `client/src/variables/publicDeploymentConfig.ts`
- Runtime reader/re-export surface: `client/src/variables/appConfig.ts`
- Shared env parsing helpers: `client/src/variables/publicEnv.ts`

## Deployment Theme

`REACT_APP_CE_DEFAULT_THEME` selects a bundled theme for a custom frontend.
Supported values currently come from `client/src/scss/themes/registry.json`:
`civic` (Minimal, the default white theme), `context-engine` (dark), and `classic-95`.
The stable `civic` ID preserves existing saved selections. Unknown values fall back to
Minimal; this setting cannot load a URL, remote stylesheet, or custom
CSS. It is embedded into the document for the pre-paint bootstrap, so changing
it requires a rebuild/redeploy.

`REACT_APP_CE_THEME_SELECTOR_ENABLED` defaults to `true`, exposing the bundled
app-theme selector in Settings. Set it to `false` only when a deployment
intentionally hides user theme selection. The selected ID is stored locally
and restored before first paint. Session color schemes are a separate
`appearance.colorSchemeId` metadata contract and never select an app theme.

## Session Wrapped Capability Record

Agent Session Wrapped discovery is session-scoped public config, not a
browser environment secret. A Session Worker whose agent capabilities verify
may publish exactly this versioned record in the canonical session config:

```json
{
  "agentSessionWrapped": {
    "version": 1,
    "enabled": true,
    "origin": "https://<session-worker>.<workers-subdomain>.workers.dev",
    "protocolVersion": "agent-session-wrapped-v1",
    "revision": "wrapped-<safe-revision>",
    "verifiedAt": "<ISO-8601 timestamp>"
  }
}
```

The client accepts an HTTPS origin with no credentials, path, query, or
fragment and safe bounded protocol/revision identifiers. The origin is the
Session Worker's own. The record contains no Cloudflare token, worker secret,
member credential, agent credential, or provider key.
`sessionModeProfile.surfaces.agentHttp` is the only enablement bit; it must
mirror `agentSessionWrapped.enabled`. `surfaces.telegram` and
`surfaces.miniApp` are retired compatibility fields; new client writes keep both
false. Deploy and redeploy code preserves the last verified record until the
replacement Worker has passed activation, health, protocol, pinned-authority,
and durable-config checks.

Agent-token web login and the agent session shell require hosted
(`worker_canonical`) authority with `surfaces.agentHttp: true`. An explicit
profile with HTTP access off stays off even if cached session metadata remains.
A config without a profile counts as hosted only when the Worker's session
metadata reports `worker_canonical` authority with Agent HTTP on.

## How to Configure

1. Copy the example file: `cp client/.env.example client/.env`
2. Edit `client/.env` - uncomment and change only the values you need to override. For general local browsing/authoring flows and production builds an empty `.env` file is valid; native Cloudflare deployment uses the pinned Worker release described below. The deploy-helper URL defaults to the project's helper; set it only to use your own.
3. Restart the dev server: `cd client && npm run dev` (client env values are bundled when the dev server or production build starts)
4. For production (Vercel, Netlify, Cloudflare Pages, etc.): set `REACT_APP_*` vars in your hosting platform's environment settings. Do not commit `client/.env` to git.

## Netlify Static Deploy

Use this flow when you want to ship the React frontend on a custom domain with
Netlify static hosting. The built app is a static bundle; it is not a Node
server.

### 1. Set frontend variables

Before building, review `client/.env.example`, `client/src/variables/publicDeploymentConfig.ts`,
and `client/src/variables/appConfig.ts`. Vite bakes `REACT_APP_*` values into
the browser bundle at build time, so changes require a rebuild/redeploy.
The entry point installs browser globals in `client/src/browserGlobals.ts`
before its theme and application configuration imports run. This makes the
first configuration read honor build overrides, including the release commit
and a self-hosted deploy-helper URL.

For a custom-domain self-host, the values to check first are:

- None are required solely because the app is hosted on Netlify.
- `NEXT_PUBLIC_RP_ID` / `REACT_APP_NEXT_PUBLIC_RP_ID` before enabling the
  embedded passkey EOA wallet in production. This is the passkey RP ID and
  should be an owned parent domain, not a preview host.
- `NEXT_PUBLIC_APP_ORIGIN` / `REACT_APP_NEXT_PUBLIC_APP_ORIGIN` and
  `NEXT_PUBLIC_ACCOUNT_ORIGIN` / `REACT_APP_NEXT_PUBLIC_ACCOUNT_ORIGIN` when
  the wallet app and account origin differ.
- `NEXT_PUBLIC_WALLET_KEY_MODE` / `REACT_APP_NEXT_PUBLIC_WALLET_KEY_MODE`
  defaults to `passkey-derived`, where the passkey PRF output derives the EOA
  private key directly.
- `NEXT_PUBLIC_WALLET_DERIVATION_NAMESPACE` /
  `REACT_APP_NEXT_PUBLIC_WALLET_DERIVATION_NAMESPACE` is part of the derived
  wallet address namespace. Changing it changes derived wallet addresses.
- `REACT_APP_CE_SHARED_WORKER_URL` when the deployment should use your own
  default/shared `sessionCorsWorker` instead of the demo fallback.
- `REACT_APP_CE_GOOGLE_CLIENT_ID` turns on "Continue with Google" for your
  site: the client ID of a Google OAuth client registered for the site's own
  address. It is public, and no client secret is used. Without it a site other
  than Context Engine's own shows no Google button. Set it to `off` to have
  no Google button on any address.
  [google-sign-in.md](google-sign-in.md) has the steps. Do not change it on a
  site people already use: the storage at Google belongs to the registration
  behind it, so under another project's ID returning people would get new,
  empty accounts.
- `REACT_APP_CE_CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT` selects the Worker
  release. The Netlify build sets it to its own `COMMIT_REF`; builds without it
  use the release pinned in `client/src/variables/workerReleasePin.json`. The
  native Cloudflare deploy card replays that public commit, and the Session
  Worker bundle and its manifest download from its immutable
  `worker-bundles-<sha>` release, so all of these move together. It must be the
  exact 40-character public commit of a published, verified release that contains
  the reviewed `deploy/cloudflare/session-worker/` package. Branch names, tags,
  abbreviated hashes, and non-GitHub sources fail closed: the native card and
  default bundle downloads are disabled rather than falling back to `latest`.
  On a Netlify preview or branch build that commit's bundle is never
  published, so the Admin page's **Update Worker** offers the pinned release
  there (the build reads Netlify's `CONTEXT`).
- `REACT_APP_CE_DEPLOY_HELPER_URL` when `/new` should deploy through your own
  deploy-helper, the Worker that receives the Cloudflare API token, instead of
  the project's.
- `REACT_APP_CE_WORKER_BUNDLE_URL` only when deploy flows should fetch the
  Worker bundle from a non-default URL.
- `REACT_APP_CE_WORKER_RELEASE_MANIFEST_URL` alongside any Worker bundle URL
  override. The manifest must come from the same immutable release and provides
  the expected SHA-256 for the Session Worker bundle. Explicit URLs
  bypass the release selection, so verify their release yourself.
- `REACT_APP_DEFAULT_CHAIN_ID`, session scan variables, and registry/session
  defaults only when your deployment intentionally targets a different chain,
  registry/session surface, or profile scan scope.

Most feature toggles, Arweave read policy toggles, terminology mode, and RPC
diagnostic flags can stay at the checked-in defaults. Any worker, chain, or
registry override must match the worker and on-chain registry that the hosted
frontend will actually use.

The public posts route is enabled by default:

- `REACT_APP_CE_ABOUT_POSTS_ENABLED=false` renders `/posts` as disabled for
  deployments that do not want the public posts surface. Posts remains a footer
  navigation destination and is not duplicated in the About hero.
- Authored posts live in the repository root `posts/` directory and are copied
  into the static build output as `/posts/*`. See [`docs/posts.md`](posts.md).

### 2. Build the static bundle

```bash
cd client
npm run build
```

The output directory is `client/build/`.

### 3. Publish to Netlify

The repository-root `netlify.toml` is the canonical connected-build contract.
Connect only the public `AgalmicSoftware/context-engine` repository, select
`main` as the production branch, and leave the dashboard's build overrides
blank. Netlify then runs the following contract from the repository:

```text
base: client
command: npm ci && REACT_APP_CE_CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT=$COMMIT_REF npm run build
publish: build
Node: 20
```

`COMMIT_REF` is supplied by Netlify for Git-backed builds. The client then
pairs everything with the exact public commit it was built from: the native
Cloudflare Deploy Button replays that commit, and the Session Worker bundle and
its manifest come from its immutable `worker-bundles-<sha>` release, never from
GitHub's moving `latest` release. CI publishes that release after the required
checks and `Publish Worker Bundles` complete; there is no fixed publication
delay. Until then, deploy-helper deploys fail closed; the native button works
at once. After `Publish
Worker Bundles` finishes, check the release with
`CE_RELEASE_COMMIT=<sha> npm run verify:release-assets` from the repository
root. Manual and local builds without `COMMIT_REF` use the release pinned in
`client/src/variables/workerReleasePin.json`.

Enable pull-request Deploy Previews so a candidate can be inspected before it
reaches `main`. Leave general branch deploys disabled unless a named release
workflow explicitly needs them. Never connect a private development branch or
grant Netlify access to private planning repositories.

Deploy Previews prove the static build and browser routes. Worker-backed flows
also require the exact preview origin in the relevant worker allowlist, so keep
full production verification on an approved custom domain rather than adding a
wildcard preview origin. Helper-based Worker deployments fail in Deploy
Previews: the PR commit has no immutable Worker release assets. Test those
deployments using a client built for an existing verified release.

For a manual fallback, drag `client/build/` into Netlify's deploy UI. Run
`npm run verify:release-assets` from the repository root before a manual build
so the uploaded client references a verified release (the pin, or the commit
you set in `REACT_APP_CE_CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT`). If a deploy
looks unstyled or low-contrast, rebuild from `client/` and upload the fresh
`client/build/` directory.

Because the app uses client-side routing, `client/public/_redirects` (copied
into the published bundle) and the root `netlify.toml` carry the same redirect
rules. Netlify applies `_redirects` first, so its rules answer in both Git and
manual deploys; keep the two files identical:

```text
/demo/dacc /about 301
/assets/img/context-engine-social-preview-square.png /context-engine-social-preview-square.png 301
/assets/* /404.html 404
/.well-known/* /404.html 404
/skill.md /agent-guide.md 200
/agents /skill.md 302
/agents.md /skill.md 302
/agent-guide /skill.md 302
/* /index.html 200
```

The connected-build equivalent is:

```toml
[[redirects]]
  from = "/demo/dacc"
  to = "/about"
  status = 301

[[redirects]]
  from = "/assets/img/context-engine-social-preview-square.png"
  to = "/context-engine-social-preview-square.png"
  status = 301

[[redirects]]
  from = "/assets/*"
  to = "/404.html"
  status = 404

[[redirects]]
  from = "/.well-known/*"
  to = "/404.html"
  status = 404

[[redirects]]
  from = "/skill.md"
  to = "/agent-guide.md"
  status = 200

[[redirects]]
  from = "/agents"
  to = "/skill.md"
  status = 302

[[redirects]]
  from = "/agents.md"
  to = "/skill.md"
  status = 302

[[redirects]]
  from = "/agent-guide"
  to = "/skill.md"
  status = 302

[[redirects]]
  from = "/*"
  to = "/index.html"
  status = 200
```

Keep specific legacy redirects above the SPA fallback rule in both files. The
`/assets/*` rule makes a missing hashed file return 404 (with
`client/public/404.html`) instead of the SPA HTML. It is not forced, so files
that exist are still served. `/.well-known/` addresses also return 404, and
`/skill.md`, the guide for AI agents, serves `client/public/agent-guide.md`; the
dev and preview servers follow that rewrite too. `/agents`, `/agents.md` and
`/agent-guide`, addresses an agent might guess, redirect to `/skill.md`; a
fetcher that runs no JavaScript would otherwise get the app's empty page.

For rollback, use Netlify's deploy history to republish the previous known-good
production deploy, then correct `main` normally. A frontend rollback does not
roll back workers, contracts, or externally stored session data.

When hosting the app under a subpath, set `PUBLIC_URL` to that mount path before
building, for example `PUBLIC_URL=/ce npm run build`. Internal session,
question/results, docs, and group routes strip that configured base before
matching app routes and reapply it when generating links, so deep links such as
`/ce/session/demo/questions`, `/ce/docs`, and `/ce/groups` stay inside the
mounted app. Legacy `/ce/contracts` deep links are rewritten to `/ce/docs`
without dropping their path suffix, query, or hash. The SPA fallback must also
be scoped to the same deployed base path by the hosting platform.
Relative mount paths are normalized directly; route lookups avoid repeatedly
parsing them as absolute URLs during question-list rendering.

Cache Vite's content-hashed files for a year and let everything else
revalidate. `client/public/_headers` sets no cache header itself; the production
build appends one exact-path rule to `client/build/_headers` for each hashed
file it emits under `/assets/`:

```text
/assets/AppShell-0123abcd.js
  Cache-Control: public, max-age=31536000, immutable
```

A wildcard `/assets/*` rule would also send that header with the 404 for a
missing file, and browsers would keep the 404 for a year, even after a rollback
or revert brings the file back. With per-file rules, a missing file gets
Netlify's default `Cache-Control: public, max-age=0, must-revalidate`, which
also covers `index.html` and other unhashed files; the `/*` rule sets no cache
header because overlapping rules could combine values. For manual drag-and-drop
deploys, upload the built `client/build/` directory so its generated `_headers`
goes with it. Keep unhashed files out of an `assets/` folder in
`client/public/`, so `/assets/` holds only hashed build output. After a
deploy, `curl -sI https://<site>/assets/missing.js` should return 404 without
`immutable` in `cache-control`.

The same `_headers` file enforces a Content Security Policy: `script-src 'self'`
(plus one SHA-256 hash for the sandboxed benchmark report script),
`worker-src 'self' blob:`, `frame-ancestors`, `object-src`, `base-uri`, and
`form-action`. A broader policy is sent as `Content-Security-Policy-Report-Only`.
That policy has no report endpoint, so its violations appear only in the browser
console. See [`security-model.md`](security-model.md#csp-and-third-party-script-note).

This cannot replace already-running JavaScript in an open tab. It makes the
browser re-check the app shell on the next navigation, reload, or new visit.

### 4. Attach the custom domain

In Netlify, add the domain under the site domain settings and complete the DNS
setup Netlify provides. Rebuild/redeploy after the final origin is known if any
`REACT_APP_*` values depend on that origin or point at origin-specific worker,
helper, registry, or API endpoints.

The domain does not need to be registered with Netlify or use Netlify DNS.
Keeping registration and DNS at an external registrar is supported; point only
the web records at the Netlify project and preserve unrelated MX, TXT, and
service records.

### 5. Update worker CORS

After the domain cutover, add the deployed origin to the session worker
`allowOrigins` list, for example `https://app.example`. Use the `/admin` CORS
allowlist editor or the worker admin routes documented in
[`docs/session-cors-worker.md`](session-cors-worker.md).

Smoke-test the deployed domain with:

- worker `/health`
- a basic AI request
- an Arweave upload/read path
- login/auth flows, including gated flows if the session uses SBT gates

Vercel, Cloudflare Pages, and GitHub Pages use the same static build output and
SPA fallback concept, but their redirect config syntax differs. The generated
caching rules in `_headers` target Netlify: Cloudflare Pages reads the same file
but caps it at 100 rules, fewer than the one rule per hashed file that the build
writes (about 240), so set up caching there separately.

## Notes

- `client/.env` is optional. If it is missing, the app still uses the checked-in
  defaults from `publicDeploymentConfig.ts` and `appConfig.ts`.
- Shared worker fallback defaults to `https://demo-worker-030226.agalmic.workers.dev` unless `REACT_APP_CE_SHARED_WORKER_URL` overrides it.
- The deploy-helper defaults to the project's `https://ce-deploy-helper.agalmic.workers.dev/` unless `REACT_APP_CE_DEPLOY_HELPER_URL` overrides it.
- Only `REACT_APP_*` and `NEXT_PUBLIC_*` keys are exposed to the browser in the
  Vite client compatibility env.
- `publicDeploymentConfig.ts` is the single owner of deployment endpoint
  fallbacks; `appConfig.ts` re-exports those values for the existing client API.
- Browser/runtime overrides still exist for some flags (`globalThis`,
  `localStorage`, URL params). The env values only set the boot defaults.

## Lit / Chipotle config boundary

- Do **not** add Lit API keys to `client/.env` or any `REACT_APP_*` variable.
- Chipotle auth stays server-side:
  - deployment/sponsor worker env: `LIT_USAGE_API_KEY` runs the Action (falling back to `LIT_ACCOUNT_API_KEY`); `LIT_ACCOUNT_API_KEY` provisions authorities (`lit-chipotle-provision` alone falls back to `LIT_USAGE_API_KEY`; without an account key, `lit-chipotle-bootstrap-session` creates a new Lit account)
  - per-session worker-secret overrides: `litAccountApiKey` (the field behind the visible "Lit API key" input), `litUsageApiKey`
- Session-scoped non-secret Chipotle identifiers are Worker config, not browser env vars:
  - `litApiBase`
  - `litGroupId`
  - `litPkpId`
  - `litActionCid`
  - `litAuthorizationVersion` and `litAuthorizationSigner`
- Those values are authored through the Session Wizard / Admin flows and persist in worker config as `litCredentials`, not in the public client bundle.
- `litApiBase`, `litGroupId`, `litPkpId`, and `litActionCid` are not cryptographic secrets, but CE still treats them as worker-side operational metadata by default:
  - exposing them can reveal app architecture and action identity
  - they also make abuse easier if a scoped usage key later leaks
- Do not rely on hiding those identifiers as the main security boundary. The real boundary is the Lit API key scope, the permitted group/PKP/action relationship, and the Lit Action code itself.
- If a deployment intentionally makes those identifiers public, treat that as an explicit tradeoff rather than an accident. Never expose `LIT_USAGE_API_KEY`, `LIT_ACCOUNT_API_KEY`, `litUsageApiKey`, `litAuthorizationPrivateKey`, wallet private keys, or paid RPC URLs that embed provider secrets.
- If a sponsored bundle intentionally carries `litAccountApiKey`, treat that as an explicit Lit authority transfer rather than an ordinary config convenience. The durable OSS-friendly version of that pattern is one disposable Lit key per bundle, not one long-lived deployment key copied into many bundles.
- Chipotle v2 metadata may store the non-secret policy fields and policy fingerprint needed to bind a wrapped CEK to an audience, but it must not store secret-bearing RPC URLs. Decrypt/check RPC selection is derived from worker-approved config, secrets, or defaults.
- New Lit authorities require a Worker-generated per-session signing secret in encrypted KV. Public runtime descriptors never transfer that secret. Old authorities require an explicit fresh PKP/group/usage-key cutover; see [Lit authorization and cutover](lit-worker-authorization.md). Old ciphertext is not automatically migrated.
- The manual `/new` Lit card asks only for one Lit API key, stored as the `litAccountApiKey` worker secret.
- `litActionCid` can be omitted during session setup.
  - If the wizard only has the visible Lit API key (`litAccountApiKey` internally), the worker can auto-bootstrap the default group, PKP, usage key, and CE action for that session, using the default Chipotle API base unless worker config/env overrides it.
  - If the wizard already has `litGroupId` and `litPkpId` from a Worker-authorized authority (current `litAuthorizationVersion` and this session's signer), the worker can still auto-provision the default CE Lit action into an existing account and write the returned CID back into worker config after deploy. Any other existing authority is refused until the fresh cutover above.

## RPC Defaults

- Canonical anonymous RPC defaults live in `shared/rpcDefaults.cjs`. The
  `client/src/variables/rpcDefaults.js` and `.ts` modules are thin CommonJS and
  Vite adapters; Node scripts and worker fallbacks consume the same shared
  manifest.
- Session-sponsored RPC is not an anonymous default. For Survey contract reads,
  browser-visible session `rpcUrl` / `rpcUrlsByChainId` values are used only
  when the on-chain `rpc` gate is open or the current wallet already has a
  verified restricted grant.
- Custom RPC URLs supplied as worker secrets stay worker-private and are not
  mirrored into public registry fields. Client reads use only explicit
  browser-visible session `rpcUrl` / `rpcUrlsByChainId` values.
- OP Sepolia anonymous browser reads use only the official
  `https://sepolia.optimism.io` endpoint. PublicNode, dRPC, and Tenderly are not
  anonymous fallbacks because their browser-facing endpoints have returned
  sustained `400`, `403`, or `429` responses under registry/SBT discovery load.
  Production deployments should configure a session-visible sponsored RPC or
  another authenticated provider instead of adding anonymous fanout.
- Ethers read providers serialize distinct reads per endpoint. After a network
  request returns `429` or an endpoint rejects browser access with `403`,
  queued reads fail locally and use normal provider
  fallback without issuing more requests to the cooling endpoint. Actual
  network `429` responses increase the endpoint-level exponential cooldown;
  locally generated cooldown errors do not extend it. Active-session SBT cache
  warming also fetches only the selected registry slug instead of enumerating
  every session.
- Optional paid testnet read RPCs are env/runtime-only and are not committed
  in source.
  - `REACT_APP_CE_BASE_SEPOLIA_PAID_RPC_URL_HTTP`
  - `REACT_APP_CE_BASE_SEPOLIA_PAID_RPC_URL_WSS`
  - `REACT_APP_CE_OP_SEPOLIA_PAID_RPC_URL_HTTP`
  - `REACT_APP_CE_OP_SEPOLIA_PAID_RPC_URL_WSS`
- The paid-RPC diagnostics toggles:
  `REACT_APP_CE_USE_INFURA_RPC=true` and
  `REACT_APP_CE_RPC_PROVIDER_MODE=infura_only` only inject a paid RPC for chains
  that have one of the paid URL overrides above (or the matching runtime globals)
  configured.
- Because these are `REACT_APP_*` values, they are exposed to the browser bundle.
  Keep them in uncommitted `client/.env` for local diagnostics, not in a shared
  production client config if you need a true secret boundary.

## Question pile navigation

`REACT_APP_CE_PILE_AUTO_ADVANCE_ENABLED=true` controls the deployment default for
advancing after an agree, unsure or disagree answer; every other card stays until
Next. It defaults to `true`; set it
in `client/.env` and restart the dev server or rebuild the deployed client.
Each session can override it with a top-level boolean in its session config:

```json
{ "pileAutoAdvanceEnabled": false }
```

An explicit session boolean takes precedence over the environment default.
Omitting the field inherits that default. This is session configuration; there
is no user Settings toggle, and the retired browser preference is ignored.
Manual navigation remains available and submission remains explicit. Radio arrow
keys change the answer within the current card. Auto-advance waits while the
comment editor is open, and a double-click or double-tap cannot answer the next
card before it is deliberately selected.

## Worker questions in Tools

The home Tools → Questions view verifies the selected Worker configuration before
hydrating its questions. Switching sessions retains the open tool and loads the
new session's data. The question selector omits an unknown zero while loading or
after a cache error; a completed empty read displays zero. Home verifies its own
configured Worker independently of explicit session links; a different Worker
opened earlier for the same slug does not become Home's verified authority.
Existing identity-pin conflicts still require resolution. Verified hybrid Worker
profiles retain their authorized on-chain SBT reads.

## Worker session AI defaults and sponsorship

Settings resolves directory selections through the session Worker's verified
configuration before checking `/resource-presence`. A confirmed AI key appears
as Sponsored; failed or malformed checks appear as Check unavailable and can be
retried by reopening Settings. Sponsorship describes key availability; the
Worker still enforces the session's access permissions on requests. Equivalent
parent renders do not restart the check. Opening Settings, changing the account
or effective session, or receiving a new verified Worker identity/revision
refreshes it. An unresolved active config does not hide General's sponsorship
from the other-session list.

On an explicit session route, Settings displays that session and preserves its
Worker discovery link. Elsewhere, its Session selector edits the shared global
selection. Long labels stay within the selector beside its link icon; on phones,
Appearance places its label above the controls to keep the theme name readable.

Text AI and transcription retain the selected Worker's configured model defaults.
Context's View AI prompt uses those same model defaults. Explicit browser-local
AI overrides still take precedence. Provider secrets stay on the Worker and are
not returned by these configuration or presence reads.

## Other Toggles

- `REACT_APP_TERMINOLOGY_MODE=plain`
  - Controls whether user-facing membership copy defaults to plain-language
    (`Group`, `Collect`, `Account`) or crypto-native (`SBT`, `Mint`, `Wallet`) terms.
  - Supported values: `plain` (default), `crypto`

- `REACT_APP_CE_DEMO_SESSION_SLUGS=demo-sh,demo-1,demo-3,demo-2,demo`
  - Sets the ordered list of session slugs that receive public demo-session affordances.
  - The About page's Demo button doesn't use this list: unless a list-scoped session is selected,
    it opens `rxc-ra-2`, the Reverse Alignment session, a session in `known-sessions.json`.
  - `demo`, `demo-1`, `demo-3`, and `demo-sh` reuse the bundled legacy Context
    Polis fixture. `demo-2` uses its own 40-question generated dataset.
  - `demo-sh` is the current first/default public demo and has a dedicated
    worker-canonical Session Worker. `demo-2` is a direct-route preview with an
    empty Worker URL and `temporary: true`; keep it behind `demo-sh` until its
    dedicated Worker, canonical question seed, and Worker-held AI key pass live
    voice and AI verification. Never store provider credentials in this public
    list or in `demo_sessions.json`.

- `REACT_APP_CE_ENABLE_METAMASK_CONNECTOR=false`
  - Selects the browser-wallet profile at build time. The default `false` profile is passkey-only: the login screen has no MetaMask button, and the emitted browser bundle excludes RainbowKit, WalletConnect, the MetaMask connector, and the MetaMask login asset.
  - Set `true` before `npm run build` only for deployments that intentionally offer MetaMask login. Because this is a build-time profile, changing it requires rebuilding the client.
  - After a default or explicitly disabled build, run `npm run verify:passkey-only-bundle` from `client/`. The verifier fails if the build profile is enabled or forbidden connector symbols/assets are present.

- `REACT_APP_CE_ENABLE_WALLETCONNECT_FALLBACK=false`
  - Controls RainbowKit's MetaMask fallback when MetaMask is not injected, but only when `REACT_APP_CE_ENABLE_METAMASK_CONNECTOR=true`.
  - Default `false` keeps an enabled MetaMask profile on the injected connector and avoids opening WalletConnect bridge sockets during normal startup.
  - Setting this to `true` cannot re-enable MetaMask in a passkey-only build.

## Arweave Read Policy Toggles

- `REACT_APP_CE_ARWEAVE_DIRECT_TO_AR_IO=true`
  - Controls whether browser Arweave payload reads stay on the configured AR.IO gateway for their retry budget.
  - Default `true` uses `REACT_APP_CE_ARWEAVE_AR_IO_URL` / `window.CE_ARWEAVE_AR_IO_URL` when provided, otherwise `https://ar-io.dev`.
  - Display-critical metadata reads for sessions, SBTs, surveys, and questions
    plus SBT image/link candidates also stay on AR.IO while this is enabled;
    their legacy gateway hints do not re-enable fanout. Use
    `REACT_APP_CE_ARWEAVE_AR_IO_URL` for a custom AR.IO base. Legacy gateways
    become candidates again only when direct mode is intentionally disabled,
    including the maintained explicit per-request opt-out.
  - Set `false` only when a deployment intentionally wants legacy fallback fanout through `https://arweave.net`, Irys, Permagate, and alternate raw/tx-data routes.

- `REACT_APP_CE_ARWEAVE_PREFLIGHT_SESSION_METADATA=false`
  - Controls GraphQL tx-existence precheck for session metadata reads.
  - Default `false` keeps session metadata gateway-first so fresh uploads can display before GraphQL indexing catches up.

- `REACT_APP_CE_ARWEAVE_PREFLIGHT_SBT_METADATA=false`
  - Controls GraphQL tx-existence precheck for SBT tokenURI metadata reads.
  - Default `false` keeps SBT metadata gateway-first for initial display parity with session metadata.

- `REACT_APP_CE_ARWEAVE_PREFLIGHT_RESPONSE_PAYLOADS=true`
  - Controls GraphQL tx-existence precheck for survey/question response payload reads.
  - Default `true` keeps the existing conservative response-payload behavior unless a deployment intentionally disables it.

## Profile Scan Fanout Toggles

- `REACT_APP_CE_SESSION_SCAN_SCOPE=all`
  - Controls the default session scan mode (`active|general|list|all`).
  - Fresh selections start at ALL; stored selections and explicit environment overrides take precedence. A new visitor's primary session for Tools and session links is `rxc-ra-2` (the first entry of the default list below) until they choose one; a remembered choice or a session named in the URL wins.

- `REACT_APP_CE_SESSION_SCAN_SLUGS=slug-a,slug-b`
  - Sets the default list-scope session slugs; the first is a new visitor's primary session.
  - The repo default is `rxc-ra-2` (the Reverse Alignment Salon); demo affordances stay on `REACT_APP_CE_DEMO_SESSION_SLUGS`.

- `REACT_APP_CE_USER_PROFILE_SCAN_ALL_SESSIONS=false`
  - Legacy broad override for per-user deep scans.
  - `true` widens SBT, survey, and question profile scans together outside `list` scope.

- `REACT_APP_CE_USER_PROFILE_SCAN_ALL_SESSIONS_SBTS=false`
  - Allows off-list SBT discovery in `UserPage` / compare deep scans when enabled.
  - Default `false` keeps list-scoped profile SBT scans on the selected session list only.

- `REACT_APP_CE_USER_PROFILE_SCAN_ALL_SESSIONS_SURVEYS=false`
  - Allows off-list survey activity discovery in `UserPage` / compare deep scans when enabled.

- `REACT_APP_CE_USER_PROFILE_SCAN_ALL_SESSIONS_QUESTIONS=false`
  - Allows off-list question activity discovery in `UserPage` / compare deep scans when enabled.
