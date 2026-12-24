# Cloudflare Worker: sessionCorsWorker

This Worker can be the canonical identity, content/config, auth, AI, and payload
storage authority for a `worker_canonical` session. It also provides AI proxy,
transcription, Arweave upload, fetch-helper, and testnet-faucet routes for
profiles that enable them. It provides APIs and does not serve the website.
Session secrets use a separate AES-GCM-encrypted, versioned Worker KV envelope;
public config never contains API keys, private keys, JWKs, bearer tokens,
credentials, RPC/faucet settings, or URL-embedded credentials.

Its storage routes are `POST /storage/upload`, `GET|POST /storage/read`, `POST /storage/read-batch`, `GET|POST /storage/list`, `POST /storage/answers`, the `POST /storage/draft-text/*` routes, and the authorization-gated `GET|POST /storage/export-envelopes`; see [Session Storage Routes](#session-storage-routes). `POST /arweave/upload` uploads directly to Arweave.

Research summary completion is calculated from each run's distinct accepted
answer and privacy-skip events. The first accepted batch fixes that run's
statement set in the durable journal. Subsequent runs, overlapping batches,
request replays, edits and later question additions cannot rewrite earlier
completion counts. Attempts remain traffic records and do not inflate coverage.

Interview question discovery keeps failed pointer and payload reads marked
incomplete. If no readable question remains, the public interview brief returns
503 with a Retry-After header, allowing clients to retry instead of treating the
session as empty. It leaves out the session's `BLOCKED_QUESTION_IDS`, as the
browser and MCP do, before hashing or prompting. A saved interview opening is
written again when that list changes. Agent question lists, answers, results and
Wrapped statements, and both Results analysis sources, leave those questions out
too. A published analysis keeps one hidden after it was generated, until it is
generated again. The raw `/storage/list` route still lists them.

## Agent HTTP client handoff

Each session has one continuous Wrapped space. There is no opening action,
weekly rotation, window ID or shared statement snapshot. Statement reads check
current per-question access and never write shared research data. Every answer
and vote supplies the returned `statement_version`; a question edit invalidates
that version and requires a fresh read. Saved research retains the exact
statement wording and answer schema it used. Later edits or selection changes
do not rewrite those records, and exports still filter current access.

New sessions serve scoped Agent HTTP and optional Session Wrapped in this same
Worker. Enable `sessionModeProfile.surfaces.agentHttp` and configure a fresh
`AGENT_MANAGED_ROOT_SECRET`. Public `/capabilities?slug=<slug>` advertises
`agent_http_v1` and current readiness; `/health` remains authenticated.

Browser exchange returns a distinct agent credential and participant JWT for
this one origin. Both live only in page memory. Their lifetime is capped by the
source credential, and source revocation/rotation also invalidates the JWT.
The client purges historical envelopes and does not follow retired Agent Bridge
URLs. Invites use the existing session coordinator's per-invite journal. Operator
actions use signed Session Worker admin requests. Ordinary browser/MCP access
remains available when Agent HTTP is disabled.

See [Agent HTTP setup, authority and routes](../workers/sessionCorsWorker/agent/README.md)
for current scopes, canonical storage, optional queues, AI funding and backups.
Existing deployments of the retired Agent Bridge are not migrated.

## OSS worker model

- The project hosts a worker for the `demo-sh` session with embedded deploy-helper capability disabled.
- New sessions created via `/new` are bring-your-own-worker: each session's full
  `sessionCorsWorker` runs in the creator's own Cloudflare Workers account.
  Both deploy paths need that account, and a real session needs its Workers
  Paid plan ([why](session-creation-guide.md#1-cloudflare-account)). A sponsored session runs in the sponsor's
  account instead, which makes the sponsor its Worker operator.
- [API token (default)](#default-wizard-flow-api-token-and-deploy-helper):
  **Create** deploys through the deploy helper.
- [Dashboard handoff](#dashboard-wizard-flow-no-api-token): the token-free path
  under Hosting and storage → More. It uses no deploy helper, Cloudflare API token,
  OAuth token, or local agent.
- A full shared multi-session worker product is planned but not yet shipped.

### Source, template, local-build, and release boundaries

These surfaces contain related bytes but serve different consumers. They are
not competing copies of the Worker:

| Surface                                      | Role                                                                                    | Git status              | Use or edit policy                                                                                                                                                   |
| -------------------------------------------- | --------------------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `workers/sessionCorsWorker/`                 | Canonical modular source and tests                                                      | Tracked                 | Make Session Worker implementation changes here.                                                                                                                     |
| `deploy/cloudflare/session-worker/`          | Self-contained native Deploy to Cloudflare template generated from the canonical source | Tracked                 | Cloudflare clones this Git subdirectory at an exact public commit. Maintain its README/config inputs, but do not hand-edit `worker.mjs` or `template-manifest.json`. |
| `dist/sessionCorsWorker.bundle.js`           | Repo-local bundle produced by `npm run worker:bundle`                                   | Generated and untracked | Use for local verification or a one-off manual upload fallback.                                                                                                      |
| GitHub Release `sessionCorsWorker.bundle.js` | Immutable, checksummed downloadable bundle                                              | Published release asset | Use for deploy-helper or manual dashboard deployment; it does not contain or replace the native Git template.                                                        |

The native deploy button requires a public Git repository or isolated
subdirectory, so the package under `deploy/` must exist in the repository. The
release bundle is intentionally a different distribution channel for flows
that accept a JavaScript upload or URL.

Public links:

- Canonical Session Worker source: `https://github.com/AgalmicSoftware/context-engine/tree/main/workers/sessionCorsWorker`
- Native Cloudflare template: `https://github.com/AgalmicSoftware/context-engine/tree/main/deploy/cloudflare/session-worker`
- Pinned release bundle: `https://github.com/AgalmicSoftware/context-engine/releases/download/worker-bundles-<commit>/sessionCorsWorker.bundle.js` (the selected build commit or `workerReleasePin.json`).
- Deploy-helper source: `https://github.com/AgalmicSoftware/context-engine/tree/main/workers/deploy-helper`

`workers/deploy-helper/` is an optional separate installer. Agent HTTP lives
in `workers/sessionCorsWorker/agent/` within the Session Worker.

- Canonical CI publishes each successful public-branch bundle set as an
  immutable, commit-addressed GitHub release; see [Release bundle](#release-bundle).

## Deployment modes

- Per-session worker: set `DEFAULT_SESSION_SLUG` to the session slug (single-tenant).
- Multi-tenant worker: leave `DEFAULT_SESSION_SLUG` empty; all requests must include `X-Session-Slug` (legacy `X-Group-Slug` still accepted) or a token claim.
- Note: the registry’s default session is stored under the literal `general` slug; the worker maps an empty slug to `general` for gate lookups.
- Logs: the deploy helper's upload and the checked-in `wrangler.jsonc` both set `observability` on for all requests, so the Worker's own lines, such as why its coordinator or a limit, receipt or sign-in object did not answer, can be read in the dashboard afterwards. Invocation logs, one per request with its URL, are off: an interview catalog link carries a sign-in ticket in its query string. A Worker deployed before this keeps whatever Cloudflare gave it; check it under the Worker's Observability tab.

## Runtime dependency boundary

The Worker source keeps runtime wiring explicit so route logic can be tested without Cloudflare bindings or live secrets:

- `worker.js` owns the static ABI/default/error bundle, resolves the runtime dependency record, and directly assembles the low-level and route runtimes.
- `workerRuntimeDepResolution.js` resolves imported helpers and worker-local primitives into one canonical dependency record.
- `workerLowLevelHelperBinding.js` assembles the low-level RPC, contract, hashing, and outbound-request helpers.
- `workerRouteRuntimeBinding.js` assembles named route groups: registry/login bootstrap, rate-limit/faucet support, anonymous registry access, auth/CORS/admin adapters, execution services, and the route shell.

The route-shell bundle is intentionally still a large boundary object because it is where authenticated, anonymous, admin, AI, Arweave, storage, fetch, and faucet routes meet. Keep behavior changes inside the smaller route/execution modules when possible, and update the binding tests when the boundary adds or removes a dependency.

## Dashboard wizard flow: no API token

This token-free path is under Hosting and storage → More in `/new`. Lit profiles
cannot use it. For the default **Hosted & Fast** profile (`Centralized` under
`Runs on`):

1. Context Engine shows the exact session slug, public passkey-derived admin
   address, and two independently generated Worker runtime secrets. Selecting
   Agents (HTTP API) adds a third, independent `AGENT_MANAGED_ROOT_SECRET`.
2. The deploy link opens Cloudflare with an immutable 40-character Git commit
   and the isolated `deploy/cloudflare/session-worker/` package. Cloudflare
   provisions the Worker, KV namespace, and Durable Object in the user's own
   account.
3. The user copies all displayed values into Cloudflare, including the
   runtime secrets in Cloudflare's encrypted secret fields, deploys, and
   returns the resulting `workers.dev` URL to the wizard.
4. **Verify Session Worker** checks that the browser origin is allowed, signs the
   initial session configuration write, reads the canonical config back to check
   its identity, and delivers the AI secrets. No Cloudflare credential crosses a
   Context Engine-operated origin.

An eligible decentralized profile can instead paste and attach an existing
compatible Session Worker without generating replacement setup values. The
wizard validates the exact slug, 16-byte session ID, admin, Worker origin,
selected runtime profile, RPC URL/map, and a non-empty browser allowlist that
contains the current UI origin before signing. Origins must be exact; `*` and
wildcard hosts are rejected because runtime CORS matching is exact. The wizard
then signs `POST /admin/set-config` and requires the coordinator-backed write to return
`{ "ok": true }` before delivering required secrets or recording readiness.
If KV has not exposed the accepted config yet, signed secret delivery retries
on the same bounded visibility horizon as canonical config readback. Changing
the connected admin or any public Worker config input—including the profile,
group-creation policy, limits, registry/chain values, AI assignments, required
secrets, session identity, or normalized browser allowlist—invalidates
readiness and requires another verification. A Custom RPC URL stored as a
Worker secret remains only in the encrypted secret write; public config keeps
the distinct browser-visible RPC fallback.
It does not call public `/session-config` for this path: that discovery route
remains Worker-canonical-only, while the EVM registry and Arweave remain
authoritative for the decentralized session. Browser CORS acceptance proves
reachability, not Worker-canonical discovery authority. Agent HTTP verifies
current same-origin capabilities after config acceptance.

The signed registry config keeps its session ID immutable once initialized.
When an unbound Worker authorizes first configuration from the registry, a
supplied ID must also match the registry tuple, and the requested config admin,
signer, and on-chain admin must be the same address; legacy config without an ID
may still initialize it once. A newly deployed Worker can instead bootstrap
before registration through its deployment-bound `BOOTSTRAP_ADMIN_ADDRESS`, so
the binding and exact signed config protect that pre-registration handoff.
Fresh Worker-canonical setup requests an explicit identity-bootstrap nonce. A
Worker may echo that requested nonzero 16-byte ID only while no session config
exists; after initialization, nonce identity is derived exclusively from the
persisted Worker-canonical config, and non-canonical configs reject bootstrap
identity nominations.

The initial and signed follow-up config writes use the selected capability
profile as an allowlist. Pure Worker-canonical sessions keep generic session
defaults (`defaultTags`, `defaultGroupTags`, `questionsGenPrompt`, and
`defaultFilterState`) and may set `sessionEndsAt` and `agentInstructions`, but
reject `blockLimits`, faucet/registry fields, and contract maps. A Worker profile that explicitly
uses on-chain SBT authorization may additionally persist its network and only
the `sbtFactory` contract; it does not inherit Surveys or Session Registry
controls. Registry-canonical deployments preserve their existing chain fields.

This is a manual dashboard handoff, not browser OAuth, an automatic callback,
or a one-click deployment. Keep the wizard tab open while completing the
Cloudflare steps.

The generated runtime secrets are `TOKEN_HMAC_SECRET` and
`CE_STORAGE_ENVELOPE_KEK`. They secure the deployed app runtime; they do not
grant Cloudflare account access. The Worker is deployed with
`DEPLOY_HELPER_ENABLED=0`.

## Default wizard flow: API token and deploy helper

This is the path `/new` shows first. For the default **Hosted & Fast** profile,
**Create** deploys through the deploy helper.

### API token setup and handling

The deploy helper uses a short-lived Cloudflare API token. Keep the following
constraints in mind before creating or pasting one:

- Cloudflare may preselect **All accounts**. Before creating the token, restrict
  **Account Resources** to the one account where this Worker will run.
- Context Engine infers the account during deployment only when the token can
  see exactly one account.
- The browser sends the token only for the current deployment attempt to the
  deploy helper. The default helper is the project's, at
  `https://ce-deploy-helper.agalmic.workers.dev/`. It uses the token to call
  Cloudflare. Its operator can see the token, the session secrets sent with it
  (such as AI keys), and the Worker secrets it generates. The token is not saved
  to the session draft or browser storage, and it is not installed in the
  deployed Session Worker.
- Set the earliest expiration Cloudflare permits that still covers setup and an
  immediate retry. Revoke the token as soon as deployment succeeds or you
  abandon the attempt from
  [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens).

The flow:

1. Fill in the Cloudflare API token and one key for the selected AI provider.
   - The "Create a token in Cloudflare" link opens a Cloudflare token template with the required
     `Workers Scripts: Edit` and `Workers KV Storage: Edit` permissions. The helper's workers.dev
     subdomain calls are also covered by `Workers Scripts: Edit`. Cloudflare only pre-fills the
     form: create the token, copy its generated value, and paste it into the **Cloudflare API
     token** field.
   - The Worker also gets a Workers AI binding (`AI`). A Worker with that
     binding has deployed with a token that had no Workers AI permission, but
     not yet with this two-permission token, so the first deploy proves it. If
     Cloudflare refuses, the deploy stops at the script upload and setup shows
     Cloudflare's first error message followed by "Bundle diagnostics: …"; for a
     missing permission Cloudflare usually says "Authentication error" (code
     10000). Then add the account permission `Workers AI: Read` to the token in
     [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) and
     deploy again.
   - CLI equivalent for agents/local setup: `npm run -s cloudflare:token-link -- --slug <session-slug>`
     Add `--include-r2-storage` only for an advanced deployment that manages an existing R2 bucket;
     the flag does not create the bucket.
   - The template auto-names the token as `contextEngine-corsSessionWorker-<session-slug>-MONDD-YYYY-HHMMAM` or `contextEngine-corsSessionWorker-<session-slug>-MONDD-YYYY-HHMMPM` (local time).
2. Select **Create session** and confirm with your passkey, or select **Deploy
   the Worker now** to deploy first. The default profile does not ask for an
   Arweave JWK, Lit key, user RPC URL/key, faucet key, wallet connector, funding,
   or gas. Those inputs appear only when an explicit Lit, decentralized, or other
   chain-backed profile requires them.
   - Deploy-helper requests use the GitHub release bundle URL automatically.
   - If the helper cannot fetch that release asset, Hosting and storage → More keeps the GitHub URL as the default path and reveals one-off retry overrides: paste a direct bundle URL or upload `dist/sessionCorsWorker.bundle.js`.
3. The deploy-helper uses the Workers API to fetch or create the account
   subdomain and derives a unique physical name from the requested display-name
   prefix. The first-party wizard supplies a stable `deploymentRequestId`, so
   its suffix is deterministic and a same-ID retry resumes or replays that same
   deployment. An explicit new request generation receives a new deterministic
   identity; only a legacy request without an ID receives a random suffix. The
   helper enables the workers.dev subdomain and returns
   `https://<physical-worker-name>.<subdomain>.workers.dev/`.
   - When the session URL is empty, the deploy-helper reports the resolved slug as `general`.
4. The deploy helper seeds the worker-canonical profile, passkey-derived admin
   address, authority policy, identity/content fields, storage profile, and
   worker URL in `session:{slug}:config`. It reads that KV record back and
   verifies the slug, worker URL, revision/session ID, authority mode, and
   worker-authority policy before reporting success.
   - Default worker `allowOrigins` initialization prepends the current browser origin, so first-run deploys on a custom host keep the creating UI origin authorized without requiring a manual CORS patch first.
   - **Enable embedded deploy-helper on this worker**, under Hosting and storage → More (default on), sets the worker's `DEPLOY_HELPER_ENABLED` binding at deploy time. Worker KV config cannot change it later.
5. The wizard persists its final sanitized, admin-signed config and verifies it
   again through public `GET /session-config` before surfacing the share URLs.
   The default publish does not upload Arweave metadata, register on-chain, or
   refresh a registry cache.
6. Post-deploy secret verification retries `/auth/nonce` +
   `/admin/set-secrets` with backoff.
   - The deploy helper returns `writesSessionConfig` / `writesSessionSecrets` flags; the wizard shows the non-fatal "helper already wrote secrets" note only when `writesSessionSecrets` is true or, if that flag is absent, when `sessionSecretsKey` starts with `session:`.
   - Chain-backed profiles continue to persist their normalized `blockLimits`
     (`start`, optional `end`); worker-canonical does not require a chain scan
     window.

Failed worker-canonical deployments are rollback-safe. The helper deletes a
script only when the current invocation uploaded it and its deployment-id
binding proves that the helper still owns that exact deployment. Resources
recovered from an earlier invocation, and all existing or ambiguous scripts,
are preserved. KV/script orphans are reported for operator cleanup rather than
deleted speculatively.

## Deploy Helper

- The deploy-helper (`workers/deploy-helper/worker.js`) is a separate trusted
  Cloudflare Worker. It is not the `sessionCorsWorker` itself; it proxies
  Cloudflare API calls, creates the target worker + KV namespace, and seeds the
  initial session config/secrets. Its operator can see the Cloudflare token and
  session secrets it receives and the Worker secrets it generates, so prefer
  self-hosting it on infrastructure you control.
- Self-hosted deploy-helper deployments should bundle from `workers/deploy-helper/worker.js` with Wrangler. The canonical source is the GitHub tree under `workers/deploy-helper/`.
- The checked-in deploy-helper source imports shared modules from `workers/shared/`. If you deploy outside Wrangler, bundle it first; do not paste raw `workers/deploy-helper/worker.js` into the Cloudflare dashboard as a standalone script.
- `workers/deploy-helper/README.md` is the quick public reference for bindings, env vars, trust boundaries, and endpoint behavior.
- A `sessionCorsWorker` the helper creates has embedded deploy-helper capability on by default; the Cloudflare template sets it off. Sponsored bootstrap deploys target the sponsoring `sessionCorsWorker`, and that worker runs the same Cloudflare deploy core locally. Grant-backed sponsored deploys require that embedded path and do not fall back to a standalone helper URL.
- New deployments bind `CE_SESSION_COORDINATOR` to the SQLite-backed
  `SessionWriteCoordinator` class. It reserves stable direct and sponsored
  deployments before any Cloudflare mutation and makes sponsored faucet
  transfers one-shot before the non-idempotent transfer begins. Concurrent
  conflicting payloads receive `409`; matching in-flight work receives retryable
  `503`; terminal safe receipts replay without repeating the side effect.
  Missing coordination fails closed for those deployment and faucet paths, and a
  worker without this binding must be redeployed before it can use them. The same
  per-session coordinator chooses the first wrapped
  worker-envelope session key and serializes signed `set-config`, `set-limits`,
  and Lit-descriptor mutations against one authoritative public config record.
  Missing coordination fails closed for those writes as well. Payload/index
  uploads remain intentionally at-least-once: a failed or ambiguous attempt may
  leave an invisible orphan or a readable duplicate, but the worker returns
  success only after its payload and index writes finish. The worker does not
  expose session-key rotation or deployment-key re-wrap actions.
- Operating modes:
  - CE-hosted: use the default `CLOUDFLARE_DEPLOY_HELPER_URL` (`https://ce-deploy-helper.agalmic.workers.dev/`) and let Context Engine operate the shared helper.
  - Self-hosted: deploy `workers/deploy-helper/worker.js` with your own Wrangler config (`wrangler.toml` or equivalent), bind `DEPLOY_HELPER_KV` and `CE_SESSION_COORDINATOR`, install the `ce-session-write-coordinator-v1` SQLite-class migration, set `ALLOWED_ORIGINS`, and set `ADMIN_SECRET` with Wrangler secrets. The checked-in example and direct CLI automation include both bindings and the migration.
  - No helper: leave the helper out entirely and deploy `sessionCorsWorker` manually with Wrangler/dashboard steps from the `Self-deploy` section below.
- Origin allowlist resolution order:
  - `DEPLOY_HELPER_KV["deploy-helper:origins"]`
  - `env.ALLOWED_ORIGINS`
  - fallback `http://localhost:3000`
- `ALLOWED_ORIGINS` accepts comma- or newline-delimited origins. Stored admin values are normalized to origins before they are written back to KV.
- The first-party wizard sends a stable `deploymentRequestId` and
  `configRevision`. The per-request Durable Object binds that ID to the derived
  Cloudflare account and immutable session/worker identity, while
  `DEPLOY_HELPER_KV` keeps the step journal used to resume a partially completed
  deployment. A terminal safe receipt survives KV journal expiry; a conflicting
  identity receives `409`. Raw Cloudflare/provider tokens, secrets, request
  bodies, and worker bundle bytes are not written to either coordinator state or
  the journal. KV journal records expire after seven days.
- Deploy-helper origin configuration:
  - CE-hosted mode should set `ALLOWED_ORIGINS` explicitly to the public app origins it serves. Current hosted list: `https://contextengine.sh,https://www.contextengine.sh`.
  - Self-hosted mode should replace that list with the origins for your own app/admin hosts. Leaving `ALLOWED_ORIGINS` unset is intentionally restrictive and only allows `http://localhost:3000` until you configure it.
  - `CE_CLOUDFLARE_API_BASE_URL` is optional and defaults to `https://api.cloudflare.com/client/v4`. Override it only for Cloudflare-compatible test or proxy endpoints.
  - `npm run deploy-helper:deploy` seeds the site's two origins (`https://contextengine.sh` and `https://www.contextengine.sh`) when no list is given, but unlike the `/new` browser flow it cannot discover your current custom app origin. If your UI runs on `https://your-app.example`, pass that origin explicitly with `--allowed-origins`.
  - Worker URLs returned from deploy flows are normalized to absolute `http(s)` base URLs before auth/admin calls run. Protocol-less hosts are prefixed (`https://` except local dev hosts), while relative paths are rejected.
- Admin origin management:
  - `GET /admin/origins` with `Authorization: Bearer <ADMIN_SECRET>` returns the current `{ origins, source }`.
  - `POST /admin/origins` with the same bearer token and JSON `{ "origins": ["https://example.com"] }` stores the normalized allowlist in `DEPLOY_HELPER_KV`.
  - Posting an empty `origins` array clears the KV override, so the helper falls back to `env.ALLOWED_ORIGINS` or the localhost default.

### Sponsored deploy release

A sponsoring Worker pins grant-backed deploys to the verified release recorded
on that Worker. It ignores the redeemer's uploaded bytes and bundle URLs. The
sponsor needs these two plain-text variables, where `<release>` is
`https://github.com/AgalmicSoftware/context-engine/releases/download/worker-bundles-<commit>`:

| Variable | Value |
| --- | --- |
| `WORKER_BUNDLE_URL` | `<release>/sessionCorsWorker.bundle.js` |
| `WORKER_BUNDLE_MANIFEST_URL` | `<release>/worker-release-manifest.json` |

The helper records this pair only after fetching and checking the bundle's
SHA-256 against its release manifest. Uploaded bundle text or a URL without a
manifest records no sponsor release. Each sponsored deploy rechecks the manifest
and uses that same verified release. A missing pin fails before consuming the
grant, and the Worker refuses to issue a deploy grant without it. Agent HTTP uses
the same Session Worker, so it needs no additional bundle pin or deployment. Its
fresh signing secret is preserved on setup retry, and capabilities are published
only after the saved configuration and bindings pass verification. Failed
verification leaves staged resources resumable.

This pinning is the sponsoring Worker's own code from 0.6.8. A sponsoring Worker
running older code still deploys the redeemer's bundle, so update it first. The
first-party wizard sends its configured release for such Workers and never an
uploaded file or manual bundle URL. An older Worker with no bundle to deploy
deploys nothing but keeps the grant reserved for that exact request, so the wizard
says to retry the same draft once the sponsor sets `WORKER_BUNDLE_URL`, or to ask
for a new grant if the sponsor updates its Worker code, which then returns `409`
for that grant.

The helper creates new Workers; it does not update old sponsoring Worker code.
To verify an existing release selection, run
`CE_RELEASE_COMMIT=<commit> npm run verify:release-assets`. Updating live code or
settings is a separate operator action.

## Sponsored bundle flow (`/sponsor` -> `/new?sponsored=<txId>` + separate key handoff)

- `/sponsor` is a dedicated paste-first UI for creating sponsored-session handoffs; it does not read back worker KV secrets.
- The page resolves the selected session and worker URL using the same admin-style session lookup + signed wallet auth flow used by `/admin`, then uploads an encrypted Arweave bundle through the current worker `/arweave/upload` path.
- Sponsored bundle plaintext supports:
  - `openaiKey`
  - `anthropicKey`
  - `openrouterKey`
  - `arweaveJwk`
  - `faucetPrivateKey`
  - `customRpcUrl`
  - `litApiBase`
  - `litGroupId`
  - `litPkpId`
  - `litActionCid`
  - `litAccountApiKey`
  - `litUsageApiKey`
  - `bootstrapWorkerUrl`
  - `deployGrantToken`
  - `faucetGrantToken`
  - `meta.label`, `meta.createdAt`, `meta.createdBy`, optional `meta.expiresAt`
  - `meta.sourceSessionSlug`, `meta.sourceWorkerUrl` (bootstrap funding/deploy provenance)
- Lit keys in a bundle:
  - `litAccountApiKey` is the per-bundle authority field. Redeeming a bundle hands over that account's full authority, so sponsors should paste the key of a disposable account, one per bundle. `/new` uses it during redemption to create a fresh group / PKP / usage key for the new session.
  - Scoped runtime bundles use `litUsageApiKey` plus `litApiBase` / `litGroupId` / `litPkpId` / `litActionCid`.
- The manual `/new` Lit card exposes only `litAccountApiKey` / `LIT_ACCOUNT_API_KEY`; scoped runtime identifiers stay worker-side and are derived during bootstrap or supplied through admin/sponsored-bundle paths.
- The raw Cloudflare API token entered on `/sponsor` is not written into the encrypted bundle payload. `/sponsor` exchanges it for a `deployGrantToken`, and the sponsoring worker keeps the raw token only inside the server-side sponsored grant record until redeem/expiry. The per-grant coordinator stores only the request digest, attempt state, and a credential-redacted safe result. A successful deploy replaces the credential-bearing KV grant record with a secret-free terminal receipt so a lost browser response can be replayed without deploying again.
- The uploaded Arweave envelope is:
  - `type: "contextengine-sponsored-bundle"`
  - `version: 1`
  - `cipher: "password-aes-gcm"`
  - `encryptedData: "<base64>"`
- The generated share URL contains only the opaque Arweave tx id in the query string. `/sponsor` displays the decryption key separately so the operator can deliver it through another channel; the key is never added to the URL.
- When the wizard opens with `sponsored`, it asks for the separately delivered key, downloads the envelope, validates `type` / `version` / `encryptedData`, decrypts client-side, rejects expired bundles, forces worker-secret mode back on, disables local secret persistence for that navigation, and auto-applies the supported sponsored fields.
- Decrypted bundles, decryption keys, and bootstrap funding grants are memory-only. Reloading the page therefore requires the key again.
- While a deploy-ready sponsored bundle is active, the page hides the Cloudflare token input, the Hosting and storage summary reads `sponsored Worker`, and **Create** deploys through the grant.
- Grant-backed sponsored deployments use the release pinned on the sponsoring Worker; ask the sponsor to update that release when different code is needed.
- A sponsored bundle is deploy-ready only when:
  - supported sponsored bundle is active,
  - worker secrets mode is still enabled,
  - a worker name has been generated from the current session name,
  - and grant-backed deploy fields are present (`deployGrantToken` plus `bootstrapWorkerUrl` / source worker URL),
  - and `getMissingWorkerSecretsForDeploy(...)` is empty for the current session config.
- Sponsored deploy grants keep only the Cloudflare API token plus the source worker bootstrap context on the sponsoring worker; the encrypted bundle itself carries only the resulting `deployGrantToken` and bootstrap worker URL. Grants do not snapshot account ID or a standalone helper URL.
- For grant-backed sponsored deploys, the browser posts to the sponsoring `sessionCorsWorker` `/sponsored/redeem-deploy` route, and that source worker must have embedded deploy enabled from its deploy-time `DEPLOY_HELPER_ENABLED` binding. `/sponsor` writes no standalone deploy-helper URL into the bundle or grant.
  - A grant lends the sponsor's Cloudflare token, not a code upload. The
    sponsoring Worker ignores the redeemer's `bundleText`, `bundleUrl`,
    `bundleSha256`, `bundleManifestUrl`, `deploymentKind` and agent capability
    bundle fields, and deploys only the release recorded on it. Without that
    release the route returns `400` before the grant is used. See
    [Sponsored deploy release](#sponsored-deploy-release), which also covers
    sponsoring Workers older than 0.6.8.
  - In that deploy-ready state, **Create** deploys the worker first. A
    worker-canonical profile then persists and verifies Worker KV config; a
    decentralized profile then uploads its metadata and registers on-chain.
- `POST /sponsored/redeem-faucet` accepts the one-time `faucetGrantToken` plus
  a recipient address, validates the grant and the source session's CORS
  policy, and reserves the transfer in `SessionWriteCoordinator` before calling
  the faucet. Same-payload retries replay the terminal safe receipt; conflicting
  payloads return `409`, and missing coordination fails closed before transfer.
  The route writes a secret-free `redeeming` reservation before it can broadcast
  the one-shot transfer. If the transfer or receipt is ambiguous, the grant
  remains pending and the action is not repeated; inspect the first attempt and
  issue a new grant instead of retrying the same bearer.

- The worker KV config keeps a mirrored `embeddedDeployHelperEnabled` boolean so the frontend can reopen the wizard with the current deploy-time toggle state, but runtime behavior still comes from the worker's `DEPLOY_HELPER_ENABLED` binding. Workers from the Cloudflare template run with `DEPLOY_HELPER_ENABLED` set to `"0"`; when setup values were generated for the session slug and admin it verifies, the wizard records the Worker with `embeddedDeployHelperEnabled: false`. It keeps a non-secret marker of that generation across reloads, and an attached Worker without generated setup values keeps the draft's setting.
  - Grant-backed sponsored deploys send this build's configured release, never a manual bundle URL or an uploaded file; a sponsoring Worker running 0.6.8 or later ignores it and deploys its own configured release.
  - `dist/sessionCorsWorker.bundle.js` is a generated local/manual fallback bundle for upload retries; the client build does not serve it.
  - Scoped Chipotle identifiers and `litUsageApiKey` flow through the worker-mediated Lit execution path.
- Login-stage auto-funding retries the faucet request against `meta.sourceSessionSlug` / `meta.sourceWorkerUrl` when the new sponsored session has not published its own worker yet, so the freshly connected wallet can still get publish gas from the originating sponsored session.
- After that first worker deploy, later worker config/secrets changes go through the signed `/admin/set-config` and `/admin/set-secrets` routes.
- `customRpcKey` is not supported in bundles and is ignored if present.

Temporary standard-link fixture: `client/public/standard-sponsored-links.json` can publish up to ten disposable sponsored setup URLs for short-lived demos. See [the fixture guide](standard-sponsored-links-fixture.md).

Deploy error visibility:

- If deploy-helper rejects the browser origin (`403 Origin not allowed`), the wizard shows an explicit message:
  - `Deploy-helper rejected browser origin <origin>... Add this origin to the deploy-helper allowlist...`
- If the browser request fails before a response (`Failed to fetch`), the wizard flags likely CORS/helper reachability issues and points to origin allowlist checks.

Worker URL source clarity:

- On Arweave-backed profiles, **Create** names the upload Worker and whether its URL is:
  - a default worker URL,
  - a custom URL verified by a successful deploy in the current run,
  - a custom URL not verified in this run, or one changed after deploy.
- Metadata upload is blocked for custom mode until deploy verification matches the configured custom worker URL.

Worker-canonical discovery:

- The published session and admin links include one `worker=<encoded HTTPS origin>`
  query parameter. This value locates the worker; it is never an authorization
  credential.
- Production parsing rejects non-HTTPS origins, URL credentials, path/query/hash
  additions inside the origin, duplicate parameters, localhost/private-network
  targets, and redirects. Local HTTP is accepted only by the explicit dev/test
  policy.
- A fresh browser requests `GET <worker-origin>/session-config` with the
  matching `X-Session-Slug`. The route exists only for persisted `worker_canonical`
  profiles, applies the session CORS allowlist, and returns `Cache-Control:
no-store` plus `Vary: Origin, X-Session-Slug` on success and failures.
- A decentralized setup may use the same Worker runtime after a signed admin
  config write, but it never uses this route for discovery or verification.
- The public response contains the canonical identity/content, authority,
  storage, model, CORS, and limits fields needed to hydrate the app. Recursive
  redaction removes provider keys/credentials, authorization headers, RPC and
  faucet fields, Lit credentials, JWKs, secrets, tokens, passwords, private
  keys, and URLs containing credentials.
- The client validates the returned slug, session ID, worker URL, authority
  mode, and absence of secret-like fields. It then pins exactly
  `(worker origin, slug, session ID)` in the hardened
  `session:0:<sessionIdHex>` worker-config cache. Slug-keyed registry caches are
  not used. A conflicting re-pin requires an explicit trust-on-first-use
  confirmation, and a prior browser cache record is never authoritative without
  a successful current fetch.
- For `worker_canonical`, Worker KV is authoritative for identity, content,
  gates, and worker config. The client does not fall back to Arweave or
  SessionRegistry when an explicit worker discovery request fails.
- Once a worker-canonical route has successfully verified that config, the
  client keeps the slug on the worker-native discovery path and skips EVM
  block-window scans. Chainless worker-canonical profiles also skip automatic
  testnet faucet funding.
- Worker-canonical `sessionEndsAt` is an optional ISO timestamp. At or after
  that instant participant AI, transcription, fetch, upload, Group create, and
  Group join routes return `410` with `code: "session_ended"`. Group discovery,
  storage reads/lists, result reads, authentication, and signed admin routes
  remain available. This is a Worker lifecycle boundary, not an EVM block
  limit.
- For a validated explicit-Lit worker profile, the profile's
  `evm.registryChainId` is authoritative for the route network and the effective
  session config passed to response-gate and auto-mint consumers. A stale
  top-level `networkChainId` cannot override the chain used for Lit operations.

Default worker URL:

- `CLOUDFLARE_CORS_WORKER_URL` is the shared fallback Worker URL. It is used only
  for the general/default session; other slugs do not fall back to it.
- Registry-canonical sessions keep a registry `corsWorkerUrl` mirror.
  Worker-canonical sessions do not write or refresh it.
- Browser replicas are caches only; they never grant authority or override a
  fresh Worker KV/registry source. Shared client session-config readers apply
  that freshness guard before overlaying a replica. A replica with no timestamp
  counts only while the registry mirror is blank.
- `client/src/utilities/session/sessionWorkerAvailability.ts` gives the UI a sync answer to "is a usable worker-backed config available?" and "what configured worker URL is usable?", and can return the shared default/general fallback URL. `SBTsList.tsx` and `AdminPage.tsx` use it.
- `client/src/utilities/session/sessionWorkerUrlCompatibility.ts` owns the worker URL alias list (`workerUrl`, `sessionWorkerUrl`) that the parsers, config cache, `corsProxy.ts`, and metadata stripping share.
- `client/src/utilities/worker/workerSessionResolution.ts` owns the active-session slug, alias-resolution, and registry/demo session-config lookup used by `workerAuth.ts` and `corsProxy.ts`.
- Browser transcription uploads try anonymous access first, using the session's
  AI key or an explicitly supplied request key when the route policy allows it.
  If anonymous access is denied, signed-in users authenticate with the Worker
  and retry under the session's AI gate permissions. An existing session token
  is reused; otherwise the wallet or passkey may request a sign-in signature.
  Open-session anonymous transcription still requires no sign-in. Signed-out
  users in gated sessions receive the original denial without a wallet-connect
  prompt, and signed-in users without AI access remain denied.
- When the on-chain registry is active, demo session fixtures are opt-in. Security-sensitive callers — Arweave uploads (`arweaveClient.js`), AI requests (`aiClient.ts`), transcription (`useWhisper.ts`), faucet (`contractHelpers.ts`), image fetch (`imageFetchClient.ts`), session-config resolution (`contractScripts.impl.ts`, `resourceKeys.ts`, `aiSettings.ts`), and the canonical resolver (`canonicalSessionContext.ts`) — and worker login and `corsProxy.ts` need explicit `allowDemoFallback: true`. `getSessionConfigBySlugOrDefault` returns `null` for unknown non-general slugs. `demoSessions.general` is not an implicit worker authority for the default session; the shared fallback is used instead.
- The deploy-helper URL reads from `CLOUDFLARE_DEPLOY_HELPER_URL`; by default it points at `https://ce-deploy-helper.agalmic.workers.dev/`. Self-hosted
  and operator-managed setups should override that to their own
  `https://<deploy-helper-name>.<account-subdomain>.workers.dev/` endpoint.

Notes:

- The deploy-helper flow needs no Cloudflare dashboard steps beyond creating the
  token.
- On direct `/new`, send the Cloudflare token only to the trusted deploy-helper
  request. Never send it to the deployed session worker or include it in
  canonical config. A sponsored deploy grant instead keeps the sponsor's token on
  the sponsoring Worker until redeem or expiry.

Admin test panel:

- The Session Admin page includes a Worker Tests panel to hit `/health`, run a basic AI call,
  and record a short AudioInput transcription. It also offers an Arweave upload
  test when the profile uses Arweave, and a faucet test on on-chain registry sessions.
  Arweave and faucet test results include clickable tx links for quick verification.
  Arweave links use the preferred AR.IO gateway (`CE_ARWEAVE_AR_IO_URL` when set, otherwise `https://ar-io.dev`) while `CE_ARWEAVE_DIRECT_TO_AR_IO` is enabled, which is the default. In this mode, read retries stay on AR.IO and do not fan out to legacy gateways. Set `CE_ARWEAVE_DIRECT_TO_AR_IO=false` only when a deployment intentionally wants fallback reads through `ARWEAVE_GATEWAY_URL`, `https://arweave.net`, Irys, Permagate, and alternate raw/tx-data routes. Runtime overrides: `window.CE_ARWEAVE_GATEWAY_URL`, `window.CE_ARWEAVE_DIRECT_TO_AR_IO`, `window.CE_ARWEAVE_AR_IO_URL`.
  Run these while signed in as a user who holds the sponsored SBT to confirm gating + secrets are wired correctly.
- If tests fail with a browser network error like `Load failed` / `Failed to fetch`, the worker is often
  rejecting the browser origin via `allowOrigins` (CORS allowlist).
  - Local dev frequently runs at `http://localhost:3001` (and E2E may use `http://127.0.0.1:3000`).
  - Use the `/admin` CORS allowlist editor to inspect and edit the full list directly. `Add recommended origins` appends the current browser origin plus the site's two origins, and `Save allowlist` persists the exact list you entered.
  - Trusted admin origins (the site's two `.sh` origins, or the deployment's
    `ADMIN_TRUSTED_ORIGINS`, plus the local dev servers on ports 3000, 3001 and
    7391 when the Worker sets `CE_ALLOW_LOCAL_ORIGINS=true`) can reach `/admin/*` even when the session's current allowlist is wrong, so admins can repair a blocked allowlist without manual KV edits first.
- Static custom-domain frontend deploys must add the final browser origin (for
  example `https://app.example`) to the same `allowOrigins` list after DNS
  cutover. See the Netlify/static hosting checklist in
  [`docs/public-client-config.md#netlify-static-deploy`](public-client-config.md#netlify-static-deploy).
- When AI/Arweave/Faucet tests hit `Session config not found.`, the panel attempts
  a signed `/admin/set-config` using the selected session metadata, then retries the test once.
  This recovery also covers login-stage 404s (`Worker login failed (404)`) so fresh workers can be
  bootstrapped from the selected session without manual KV edits.
- If selected metadata omits `registryAddress`/`rpcUrl`, the admin payload backfills those from
  chain defaults (`chains.ts`) before calling `/admin/set-config`.
- On-chain saves on the settings page (`/session/<slug>/settings`) reuse the same signed
  `/admin/set-config` path after a successful Arweave + SessionRegistry metadata update, so
  worker-relevant config such as `blockLimits`, faucet thresholds, registry/rpc/contracts context
  and the edited fields (with all of `ai` when it changed) stay aligned with the new metadata. A
  failed sync is reported on its own; the on-chain update stands.
- `/health` follows the same recovery path: admin tests attempt `/admin/set-config` on
  `Session config not found.` and retry once.
- The faucet test sends a micro transfer (0.0000001) to a fresh random address; it does not fund the connected wallet.
- The SBT gate negative tests expect a 403 on login when you connect a wallet without the sponsored SBT.
- Admin-generated Results views split viewer reads from admin controls.
  `GET /results-analysis/artifact?sessionSlug=<slug>&includeSnapshot=true`
  returns the latest successful generated artifact plus a safe frozen submitted
  snapshot only when the session profile has `results.visibility` of `"public_full_if_storage_public"` or `"session_member_full"`, `aggregateResultsEnabled: true`, and the
  caller passes the existing Cloudflare read gates for all three resources:
  `generatedArtifacts`, `questions`, and `responses`. This prevents a broader
  generated-artifact gate from exposing raw snapshot source rows. The viewer
  response includes a safe `jobState` such as `succeeded`/`idle`, the canonical
  `sessionId`, artifact metadata, and the snapshot when requested. It must not
  include active reservations, request ledgers, failure internals, wallet
  mappings, or admin-only status. Failed or active generation continues to show
  the last successful artifact.
  `GET /admin/results-analysis/status?sessionSlug=<slug>&includeDraft=true`
  requires a cached Worker JWT and then runs server-side `validateAdmin` before
  returning normalized `settings`, `capability`, and private admin job state for
  Generate/Refresh controls. Clients must treat malformed or mismatched 200
  responses as unavailable. While the public Results view is open, the browser checks active
  builds every five seconds. Idle checks start at 15 seconds and back off to
  30, 60 and 120 seconds with up to 10% jitter. Unchanged checks, including a
  session with no build yet, omit the snapshot. The browser pauses while the
  document is hidden and checks immediately on return or refocus. A transient
  error or active build leaves the last good artifact visible.
- Analysis input version 2 keeps the stored artifact format. After eligibility
  checks, the Worker and browser select up to 80 questions. Above that limit
  each pick reaches the most additional people, with ties broken by response
  count and then question ID. Each selected question gets up to two
  responses first. The sampler then prioritizes people still missing from
  the sample before filling remaining places in rounds. The sample holds
  at most 420 responses. Each question carries
  its prompt once, up to 1,200 characters. The counts describe the sample
  (`participants`, `responses`, `questionsWithEvidence`) and eligible totals
  (`totalParticipants`, `totalResponses`, `totalQuestions`). Use the full
  counts for frequencies. A browser's filters and the Worker's access rules
  can yield different eligible sets.
- A missing stored response stops analysis with HTTP 503 so an earlier edit
  cannot stand in for it. A failed job status read also reports an error.
  The viewer keeps the last successful report while it retries. The Worker
  cancels outstanding provider requests when their time budget expires.
  If the answers alone would put the draft over 4,608,000 characters,
  generation stops before the first model call. The Worker checks the
  finished draft again before saving it.
- Debate atlases are built apart from the generated Results views.
  `POST /admin/debate-atlas/build` (signed admin action `debate-atlas/build`)
  accepts any session admin (the creator, the co-admins in `adminAddresses`,
  or an admin hat wearer), as other admin actions do, and also
  `resultsAdminAddresses` (each list at most 20, editable in Session Settings
  without signing anyone out); results admins get no other admin action. It reads only the responses the Worker stores, through
  the same sanitizer as the Results views. One planning call groups the
  answered questions into at most 5 branches and 12 topics, then one call per
  topic and one per branch of several topics, at most 6 at once and within 4
  minutes, writes a summary under 280 characters, its positions and a two-axis
  compass placing the positions and up to 40 participants. Each position counts
  its holders, and each topic and branch stores `answered`, how many
  participants' answers its call read, as the whole they are part of. A branch
  of one topic shares that topic's compass. Branch calls start after every
  topic call, so a build short of time loses a branch's compass before a topic.
  Last, one call per question listed under a topic stores that question's
  `analysis`: a summary, the categories its responses fall into, each with a
  label, an optional one-sentence summary and `participantCount` (one person
  may sit in several), most held first, and `answered`; it is kept only with a
  summary. A question summary can start once its parent topic has
  a usable map. Failed topics trigger no question summaries. The four-minute
  build deadline can leave a question without an `analysis`. How many questions there can be is set by the AI sample's
  limit of 80 questions and the plan's 12 topics. Topic and branch calls read
  the AI sample, at most 420 responses across all questions; a question's call
  reads every response to that question the build may read (the same
  sanitizer, each answer cut as in the sample), so `answered` matches Results
  unless a setting below cuts it short. The build's `questionSummaries` counts
  the questions it shows (`listed`), those with an `analysis` (`summarised`)
  and those whose call had no time or ran out of it (`outOfTime`); the rest
  failed or kept nothing. Builds from before these calls have neither field.
  The session setting `atlasQuestionSummaries` sets these calls
  (shared/atlasQuestionSummaries.mjs); each key is optional and a key left out
  keeps its default: `callSeconds` (60; 20 to 120), `answers` read per
  question (200; 1 to 1000), `answerChars`, their text in characters (60000;
  1000 to 200000), `summaryChars` (400; 100 to 1000), `categories` (5; 0 to
  10, 0 for none), `labelChars` (80; 20 to 120) and `categorySummaryChars`
  (200; 0 to 400, 0 for none). An admin saves it with a signed `set-config`,
  for example `{"atlasQuestionSummaries": {"callSeconds": 90}}`; the object is
  saved whole, a value out of bounds or an unknown key is refused with 400,
  and `null` puts every key back to its default. Changing it signs no one out.
  It is not in the public config; builders see the settings a build would use
  as `nextBuild.questionSummaries`. A stored value out of bounds is read as its
  default. An older Worker leaves the setting stored and unread; on a
  Worker-canonical session it refuses a save that sends it, and on other
  sessions it saves it unchecked.
  A question's call reads its answers in order until `answerChars` is spent,
  cutting the answer that reaches it.
  Each sampled response reaches its topic's call and its branch's, and each
  response its question's call. The AI sees
  synthetic participant IDs only; the Worker maps them back to addresses
  afterwards and drops any citation of a participant who did not answer that
  topic or branch. The coordinator lets one build run at a time per session and
  keeps the newest 8, each stamped with its time, builder, model and response
  counts.
  `GET /debate-atlas?sessionSlug=<slug>&id=` returns the build list and the
  newest build (or the one named by `id`) to viewers under the artifact rule
  above, and to signed-in builders on any session, with `canBuild`. Builders
  also get `nextBuild`: the model a build would call and its prompt templates
  (`plan`, `map` and `question`), with the session's data as placeholders,
  which the site shows while a build runs. The public config sets
  `debateAtlas: true` so the site knows the Worker builds atlases, and
  `debateAtlasQuestionAnalysis: true` so it knows new builds may give
  questions an `analysis`. A build is kept as built: a question hidden
  afterwards keeps its prompt and `analysis` there until the next build.
- Risk matrices are built the same way, apart from the generated Results views'
  Risk Matrix. `POST /admin/risk-matrix/build` (signed admin action
  `risk-matrix/build`) accepts the same builders and reads the same stored
  responses. One call names up to 8 areas the responses discuss, each with up to
  4 subareas, and writes up to 20 notes on where two subareas meet, across
  areas or inside one: what one means for the other, as an opportunity or a
  risk with an intensity from 1 to 10. The Worker keeps a note only when it
  joins two different subareas the reply named and cites a participant who answered a question it cites. Each
  note stores its cell (`Area.Subarea.Area.Subarea`, so names lose dots and
  underscores), how many cited participants hold it and the questions it rests
  on, by their stored ids (the prompt calls them `q1`, `q2`…), and the matrix
  keeps only areas a note joins. The session context reaches
  the prompt as untrusted data, as in every AI prompt. The coordinator keeps a
  risk matrix's lease and its newest 8 builds apart from atlases. `GET
  /risk-matrix?sessionSlug=<slug>&id=` reads them under the atlas rule, with
  `canBuild` and, for builders, `nextBuild`, and the public config sets
  `riskMatrix: true`.
- An atlas, a risk matrix or a manual AI Views run from stored responses runs
  as a job in the session's coordinator, not in the request that pressed for
  it, so a page that drops, reloads or closes loses nothing. One job of each
  kind runs at a time; a press while one runs joins it and pays for nothing
  more. An atlas or risk matrix press whose body has `follow: true`, as the
  site sends, waits at most 3 seconds: a build that ends by then answers with
  its result, and one still running answers `202` with `jobState: "running"`
  and `job` (`jobId`, `startedAtMs`), which the site follows by reading
  builds. Without `follow`, as from an older site, the press waits while the
  page is connected (5 minutes for a build, 9 for AI Views) and answers with
  the result. After that the atlas and risk matrix answer `409` with the
  running build's `reason` and `active`, and AI Views answers `202`, as for a
  build someone else started; the page's own checks, or a reload on any
  device, find the result when it lands. Reads of builds give builders `job`,
  the kind's latest job: `jobId`, `state` (`running` or `done`),
  `startedAtMs` and, once done, `finishedAtMs`, `ok` and its `buildId` or
  `error`, so a followed build that fails says why. A build that fails says
  why and frees the next press at once. A running job writes a
  heartbeat every 15 seconds. If the heartbeat goes a minute stale (the
  coordinator restarted), the next alarm, read of builds, AI Views status or
  press runs the job again; a job cut off twice ends with "The build stopped
  before it finished. Press again to start a new one." A job the alarm runs
  again holds that alarm until it ends, so automatic AI Views and the other
  alarm work wait up to a build's length behind it. AI Views from a
  snapshot the browser supplies still runs in the request, since those rows
  are not stored.
- Manual generation uses signed admin action
  `POST /admin/results-analysis/generate` with action
  `results-analysis/generate`. Worker-canonical Cloudflare sessions can request
  `{ "source": { "kind": "worker-canonical" } }`; non-canonical
  registry/Arweave profiles may use `{ "source": { "kind":
"admin-snapshot", "snapshot": ... } }` only when the browser has a
  same-session, unlocked submitted-response snapshot. The Worker sanitizes the
  snapshot and rejects encrypted or locked rows. Browser snapshots retain rating
  bounds and labels, selection limits, quadratic budgets, and structured answer
  arrays (including neutral zeros). A successful run immediately
  replaces the latest visible artifact for authorized viewers; Generate and
  Refresh remain admin-only actions.
- Manual and automatic Worker-canonical runs read the same way. For each question
  and each participant's answer, the Worker picks the current version first, then
  leaves it out if it is encrypted or readable by fewer people than the session's
  whole audience. An older public version never stands in for a newer restricted
  one. Queued answers carry their own access rule for this check. Restricted answers
  are read to learn their question, so they count toward the scan limit.
- Automatic generated-results work is durable background work only for
  Worker-canonical Cloudflare storage. The Worker counts authoritative submitted
  distinct participants since the last successful run, defaults to threshold
  `10`, and queues SessionWriteCoordinator alarm work. When the queue and
  storage both contain the same response ID, the stored copy takes
  precedence and counts once toward the scan limits. The Worker does not rely on
  browser snapshots, does not use `waitUntil` for provider work, and does not
  run for registry/Arweave profiles. A temporary failure (`408`, `425`, `429`,
  `500`, `502`, `503`, or `504`, including a provider timeout) keeps the job queued and retries it
  after 1, 5, and then 30 minutes; status shows `retryAttempt` and
  `nextAttemptAtMs`, and new submissions join the waiting job without resetting
  its count. A provider's `Retry-After` (seconds or HTTP date) extends the scheduled
  delay when longer, capped at 30 minutes; the budget remains three retries.
  Invalid JSON and output validation failures pause immediately without an automatic retry.
  Any other failure, or a temporary one after those retries
  (`retriesExhausted`), pauses automatic generation and keeps the last good
  artifact. The admin Results view states “Automatic retries have stopped”
  with the failure reason beside the **Retry Session Agent update** action. `automatic`-only sessions allow an explicit admin manual retry as
  recovery; otherwise repeated submissions do not thrash provider calls. Storage
  capacity and read failures before provider admission also persist
  `lastFailure` under the same rules. An ineligible-input `422` does not persist
  a failure; later responses can make the next automatic run eligible. The pause
  check happens before scanning storage, so another submission does not repeat
  a failing history scan. Each retry reloads the session's authoritative config,
  so a disabled AI scope or changed policy stops it.
- AI Views keeps its views and every answer they cover (written answers up to
  4,000 characters and comments up to 2,000) in the session's coordinator
  object, up to about 4.6 million characters. At 53 questions each that is
  about 480 people giving short answers (a short comment on one in ten), about
  260 with a few written answers, or about 120 with ten long written answers
  (1,500 characters) and long comments on half the answers; if every answer
  and comment were as long as allowed, about 700 answers. A larger build fails with `413` and says how
  large it was; the last AI Views stays. Hidden questions are left out of AI
  Views, so hiding long written-answer questions it does not need brings a
  build under the limit. Each Worker instance shares one read of the stored
  views among the people opening them and may reuse it for up to a second; a
  new build shows at once through the instance that made it.
- Generated-results AI calls inherit the session's existing AI provider/model
  routing, especially the analysis/thinking assignment. They do not hardcode a
  separate provider or model. Inputs are submitted responses only. Results
  shows no view of its own for the build; the Session Agent reads it.
- Research CSV exports quote all cells and prefix formula-like text with an apostrophe, matching browser exports. Plain numeric strings remain numeric-looking values; JSONL preserves original text exactly.
- Agent groups JSON and images share the minimum-size group projection. The JSON participant count includes only kept groups, and images draw only their listed aliases; unmatched participants are omitted.
- Generated Breakdown `groups` obey `anonymizedGroupsEnabled` and `minGroupSize`.
  The Worker counts distinct cited participants from the permitted input, applies
  the policy before saving, and reapplies current settings to previously stored
  artifacts on public/admin reads and cached replies. Claims, Circles/atlas,
  Risk Matrix entries, session-wide summaries, and raw snapshots are unaffected
  by the group threshold; their existing visibility/access rules still apply.
  Legacy configurations without a group policy retain their previous behavior.
  Older artifacts with truncated membership citations may need regeneration to
  show a group above the former 16-citation limit.
- Generated-analysis input validates readable answers to the current question
  types (binary, rating, multiple choice, quadratic, freeform) against the full
  question before counting them: rating bounds, exact choice options and
  selection limits, and signed quadratic allocations within the question
  budget, which reach the model with option labels. This applies to canonical
  input and admin snapshots alike; admin snapshots keep answers to older types,
  such as polls, as text. Invalid answers are excluded even when accompanied by
  a comment; genuinely unanswered comment-only rows remain supported. A valid
  quadratic allocation with every vote at 0, which clearing a quadratic answer
  leaves, is unanswered, as the site reads it: the allocation counts for
  nothing and reaches no model, so its row is left out unless it has a
  comment, and then counts as a comment-only response. Atlas and risk matrix
  builds and the Session Agent's member answers read the same rows. This does
  not change opaque storage admission or the historical admin-snapshot format.
- Normalized analysis snapshots keep multiple-choice answers as arrays of exact
  option labels, including single-select answers. Breakdown counts those selections
  directly; only model prose joins labels. Regenerate previously built snapshots
  from their source responses; joined choice strings are not parsed into selections.
  The live Results controller and Breakdown adapter trim labels and picks without collapsing internal whitespace, keeping
  double spaces and non-breaking spaces consistent with the Report's counts.
- Every generated argument-map claim requires nonempty `participantIds` and
  `questionIds`. Whenever a generated record cites both arrays, every cited
  participant must have an included response to a cited question, and every
  cited question must have an included response from a cited participant.
  Validation uses the AI-visible input, including its sampling limits. An
  aggregate can cite different responses; a grounded single-participant dissent
  remains valid. These checks establish traceability, not semantic agreement
  between the generated wording and its evidence. Invalid sections are withheld;
  an artifact with no valid requested section fails generation.
- Worker-canonical analysis scans share a synchronous safety budget: 800 storage
  operations, 10,000 metadata/hidden-marker/committed-response rows, 8 MiB of
  metadata, 32 MiB of stored payload bytes (8 MiB when an upload checks its
  answers), and 8 MiB of the answers a build keeps. A build keeps each answer
  without its research material (`interviewProvenance`), which no build uses,
  and reads answers in slices of at most 500 or about 4 MiB, so it never holds
  all their stored bytes at once (questions are read in one batch). The error names whichever limit was reached. KV metadata and payloads are
  read in bulk gets of up to 100 keys, each one operation, so about 80 people
  answering 30 questions, with some answers changed, read whole in under 100
  operations. R2 has no bulk read, so with R2 bound each payload is one
  operation. R2 reads, KV reads, and supplied committed responses count against
  the same budget. Exceeding a budget returns `503` before AI generation or
  publication and preserves the last good artifact; the Worker never publishes
  an apparently complete truncated snapshot. Missing, invalid, or unreadable
  listed metadata also returns `503`, rather than silently selecting an older
  answer, and so does a failed payload read. Automatic threshold evaluation and
  provider generation reuse the same complete snapshot and its single scan
  budget. These application limits leave room for authentication and JSON
  processing; they are not a claim about a universal platform request ceiling.
  Past the row limit the error says so in plain words ("AI builds read at most
  10,000 stored question and answer versions at once…"), and the Session Agent's
  Detailed answers say which limit left members' answers out; `GET /admin/diagnostics` returns the
  count as `storedVersions`.
  An answer stored with one question and this session's id (not a survey
  bundle, and readable by the Worker) lists that question, the session id and
  its time in its KV list entry. A build lists answer keys 1,000 at a time and
  leaves unread every stamped answer that the same person later replaced with
  a stamped answer to the same question; those count against a separate limit
  of 50,000 listed answers, not the 10,000 rows. They still take part, unread,
  in choosing each person's latest answer, so a build comes out as if every
  version were read. If one would be chosen (its newer answer did not read as
  stamped), the build reads every version instead. Answers stored before
  0.9.10 carry no stamp and are all read, as before. At 50 people, 40 questions
  and 600 changed answers, one build fell from 82 KV calls to 51.
  Larger histories require a future bounded background snapshot/current-version
  index. This guard covers Worker storage history, not the separate existing
  admin-snapshot contract.
- Only each participant's latest readable row per question is analysed,
  ordered by Worker time and then storage id, as the client orders them. A
  newer answer that is locked field by field, cleared, or invalid therefore
  withdraws an older public one, and superseded rows are not counted as
  excluded or locked. Rows whose whole payload is encrypted, or that were
  stored for a different audience than the session's current one, are set
  aside before this step: they do not withdraw an older public answer, and
  each counts as excluded (whole-payload encrypted rows also as locked) even
  when a newer row replaced it. Current clients never write either kind into a
  public session. Canonical questions are keyed by the id the upload route
  checked for ownership.
- Only encryption flags and envelopes lock an answer or comment. Public text
  such as "Locked", "Redacted", or "***" is analysed like any other answer; a
  `*` or `[encrypted]` mask without its encryption flag reads as no answer. An
  answer or comment flagged `encrypted: true` but blank and without an
  envelope, as clients up to 0.6.7 uploaded a cleared locked field, reads as
  cleared: it is not counted as locked, does not fail an admin snapshot, and
  as the latest row still withdraws an older public answer.
- Importance and conviction follow the client's stored-rating rule: unrated
  values are omitted rather than published as `0`, and interview ratings saved
  on the old 0-100 scale are read on the 0-10 scale.
- The Worker source snapshot keeps the full submitted-response counts distinct
  from the bounded AI input counts. The AI input keeps rating endpoint metadata
  (`scale.min`/`max` and endpoint labels) and quadratic `voiceCredits`, then
  applies a deterministic cap that samples across questions and participants
  instead of taking the first sorted rows. Public response envelopes may contain
  empty encryption placeholders such as `encryptedPortion: ""`; those
  placeholders are not treated as locked. Explicit locked flags or non-empty
  encrypted envelope fields are still excluded from generated-results input.

### Local mocked generated-results browser smoke

Use the generated-results smoke to verify the real session results UI without
live AI, provider keys, Worker secrets, or a deployed session. The script mocks
Worker responses, including the viewer artifact, admin status, and refresh
request, and writes screenshots to its configured local screenshot directory.
Run it against an isolated Vite instance on port 3100:

```bash
# terminal 1
cd client
PUBLIC_URL=/ ./node_modules/.bin/vite --host 127.0.0.1 --port 3100

# terminal 2, from the repo root
BASE_URL=http://127.0.0.1:3100 node scripts/session-generated-results-real-ui-smoke.js
```

The fixture uses synthetic submitted questions/responses and synthetic
generated artifacts. Results shows no AI Views tab; the build feeds the Session
Agent, and an admin starts it with **Update Session Agent**. The smoke checks that no such tab appears, and exercises real
OnePageSession refresh success, provider timeout, admin-auth `403` offering the
check again, and an anonymous viewer without admin controls.

## Session Storage Routes

Authenticated clients can use the worker as the session storage boundary:

- `POST /storage/context`: session admins. Anyone else signed in may `remove` what they added and, while
  `contextAdditionPolicy` isn't `admin_only` and the session hasn't ended, `add-link` without `replaces`
  (`403 context_admin_required` or `410 session_ended` otherwise, before any fetch; Workers that allow it advertise
  `participant_context_links_v1`). Their link also needs the token's `fetch` scope, as `fetch_url` does, and counts
  against `limits.perWalletPerDay` as a fetch as well as a storage request (`403 context_link_fetch_denied` when the
  token lacks the scope; any other refusal, such as a failed authorization check or `429` over the limit, is
  `fetch_url`'s own). Every `add-link` passes the upload's access check before the Worker fetches the page.
  `{ action: "add-link", url, title?, adminsOnly?, groupIds?, replaces?, adder?, adderName? }`
  fetches the page under the public-artifact link policy and stores it as a context link record with its text
  snapshot and fetch date (`replaces` refreshes an existing one: the same `url`, else `400`, keeping its title,
  privacy (everyone, admins or groups) and adder, and an agent's mark; `adder: "agent"` and an optional
  `adderName` store an agent's self-declared mark, as the `CE-AdderKind` and `CE-AdderName` tags a context file
  may carry, `400 context_adder_invalid` for any other value). `groupIds` (1 to 20) locks the link to those
  groups as a file's lock does, not with `adminsOnly` (`400 context_policy_unsupported`, before any fetch);
  Workers that take it advertise `context_link_groups_v1`, and the reply's `source` carries `adminsOnly` and
  `lockedGroupIds`. A `url` that is an `at://` link to a Bluesky (`app.bsky.feed.post`) or Delvetown
  (`town.delve.feed.post`) post, or that post's web page (`https://bsky.app/profile/<handle or DID>/post/<rkey>`,
  `https://delve.town/profile/<handle or DID>/post/<rkey>`), is read through that network's public API
  (`public.api.bsky.app` or `api.delve.town`, the only host fetched, every redirect included, under the same link
  policy, 2 MB and 100,000 characters) as someone signed out reads it: the post with its pictures' descriptions, a
  post it quotes, up to 20 posts above it and its direct replies. Posts labelled `!hide`, `!no-unauthenticated` or as
  adult content are left out, as are replies the thread's author hid (no reply is read where the thread's first
  post, which names them, is more than 20 posts up or above a deleted one); a thread over 2 MB is read as the post
  alone.
  The link is stored as the post's web page under its author's DID. A deleted post is `422 context_link_unreadable`
  and any other `at://` link `400 context_link_unsupported`. Workers that read them advertise
  `context_atproto_posts_v1`; an older one refuses `at://` links and reads a post's web page as a page;
  `{ action: "read-pdf", id }` sends a context PDF or image to the session's own Claude or OpenAI model and stores the
  returned text beside it with the same privacy; `{ action: "remove", id }` deletes a context source and that
  text. Where `contextCardsEnabled` is `true`, whoever added a PDF or image may send `read-pdf` for it once, while it has
  no reading, `contextAdditionPolicy` isn't `admin_only` and the session hasn't ended: it needs the token's `ai`
  scope (`403 context_read_ai_denied`) and counts as one AI call against `limits.aiPerWalletPerDay`, counted only
  once the session coordinator has begun the reading (`429` over the limit, which frees the file again); a refusal
  before that (`ai_disabled`, `context_pdf_provider_unsupported`, `context_pdf_key_missing`, `413`, `409`) costs
  nothing. A second reading, which the coordinator refuses once any reading of the file is stored, or anyone else's
  file, is `403 context_admin_required`. A file has one reading at a time: `read-pdf` returns `409` while another reading of it runs, and the
  session coordinator applies finished readings and removals one at a time, so a removed file stays removed and
  a reading never replaces a newer one. Uploads with a context role on `/storage/upload` must come from someone
  signed in (an admin, or anyone while `contextAdditionPolicy` isn't `admin_only`), be a PDF (20 MB), a PNG, JPEG or
  WebP image (5 MB, only where `contextCardsEnabled` is `true`; else `415 context_images_off`) or a text file (1 MB), carry no access rule other than admins-only or a lock to at most 20 of the session's groups, whose
  members may each read it, and be readable by the Worker. The session
  coordinator publishes each context item only while its uploader may still add it, so a link, PDF reading or upload
  that finishes after that admin was replaced, or after participants were limited, returns `409` and is not listed; a content-only settings edit
  meanwhile does not stop it. `{ action: "set-card", id, card: { summary, tags, names } | null }` writes or
  removes a source's card (admins for any source; anyone else for one they added, while `contextAdditionPolicy`
  isn't `admin_only` and the session hasn't ended; `400 context_card_invalid` for
  an empty card, `409 context_card_unsupported` for an item stored encrypted), and `{ action: "make-card", id }`
  has the session's AI write it (admins only; `409 context_card_no_text` for a PDF or image not yet read, `502` when the
  AI gives no usable card). Both are `409 context_cards_off` unless the session's `contextCardsEnabled` is `true`;
  while it is not, no card is made on an add, and `/storage/list` returns none. Workers that keep cards advertise
  `context_cards_v1`. See
  [Session context](session-context-sources.md).
- Saved links read as sources: the Worker reads each link an admin saved in the session's own context
  (`sessionContext.links`) as an `add-link` would, in the background (`waitUntil`) so no reply waits on it. It runs
  after a successful `set-config` that sends `sessionContext` or `sessionLinkReading`, and once each Session Agent
  answer is ready, which catches up sessions saved before this release; that answer went out without the pages and
  a later one has them. Starting after the answer keeps the page fetches off the answer's own connections. Only `sessionContext.links` are read: never a link someone added, an address in a
  participant's file or answer, a link inside HTML context, or anything named in a question. Each page goes through
  the add-link path itself (https only, the public-artifact link policy with every redirect checked again, 2 MB per
  page, the secret check, the upload's access check and a card where cards are on), stored as the session's first
  admin's link, open to everyone the session admits, so only an admin removes it. A link already held as an admin's
  link for everyone with the same address is not fetched again; a post held so, under its author's DID, whose saved
  link names the author by handle is read but not stored again. The session coordinator claims each link before
  it is read, so two questions at once read it once, and records how each read ended: a link read once is not read
  again while it stays saved (a source an admin removes stays removed, even if the `links` setting is lowered and
  raised again), a failed one waits `retryMinutes`, and a link a save takes out of the context is forgotten. A
  question that finds nothing due writes nothing. Nothing is read once the session has ended, on storage
  other than Cloudflare, or under Lit encryption. The admin-only setting `sessionLinkReading`
  (shared/sessionLinkReading.mjs), each key optional: `on` (default `true`), `links` (8, 0 to 8: how many of the
  saved links, in order), `fetchSeconds` (10, 3 to 20; the reads run after the reply, which Cloudflare allows 30
  seconds, less 10 for storing), `pageChars` (100,000, 1,000 to 100,000) and `retryMinutes` (60, 10 to 1,440). `null` puts every key
  back to its default; changing it signs no one out. Workers that read saved links advertise
  `session_link_reading_v1`; an older Worker refuses a save that sends `sessionLinkReading`, reads these sources
  as the ordinary context rows they are, and reads no new link itself.
- `POST /storage/upload`: accepts JSON or multipart payloads for CE payload resources (`docsContext`, `questions`, `surveys`, `responses`, `generatedArtifacts`, and `media`). `arweave` and `lit-arweave` delegate to the existing Arweave upload behavior and return both `arweaveTxId` and `storageRef`. `cloudflare` needs a session configured for Cloudflare storage: an unencrypted request for it on a session with no backend or plain `arweave` gets `400`, while a `lit-arweave` session or an encrypted payload uses Arweave instead. It writes blobs to R2 and authorization metadata/index rows to KV when R2 is available. An R2 deployment's index KV must have both `get` and `put`; otherwise upload returns `501` before any R2 write. For small JSON/demo deployments where R2 is not enabled, the worker can store opaque payload envelopes in KV-only Cloudflare storage. Both modes return an opaque 32-byte base64url Cloudflare `storageRef.id` that existing Surveys `bytes32` pointer fields can carry without changing the ABI.
  - Worker-canonical participant submissions preserve the verified session
    config through this call, so response uploads target the session's own
    Worker rather than the legacy shared Arweave proxy. After durable storage
    refs are returned, the client completes without an on-chain transaction.
  - In a Worker-canonical session, each `responses` answer is checked before
    anything is stored; other sessions keep their questions on chain or
    Arweave, so the Worker doesn't check their answers or apply the limits
    below. The Worker must be able to read the answers (`422`
    `response_unreadable`), except in a Lit session. Each answer's question
    must be one the session has stored, hidden ones included, or an agent's
    proposed `ceq_` question; otherwise `422` `response_question_unknown`. A
    readable value its question doesn't accept (an option it lacks, a rating
    off its scale or step) is `422` `response_answer_invalid`. Encrypted
    values, blank answers (a comment alone) and locked or encrypted questions
    aren't checked. A Worker isolate keeps the session's questions it read
    for 5 seconds, so a Submit's answers share one read. An answer naming a
    question it lacks reads them again before it's refused, and a question
    written through that isolate is seen at once. A question edited through
    another may be checked as it was for up to 5 seconds.
  - In those sessions, each signed-in person may store at most 20 versions of
    one question's answer, the latest included (`422`
    `response_limit_versions`), and at most five times as many answers as the
    session has questions, proposed ones included, in all (`422`
    `response_limit_rows`). A Lit session's answers the Worker can't read
    count only toward the second limit. A survey's bundle is checked against
    the same row limit but counted apart from its answers, so they aren't
    counted twice. Uploads still in flight count, so parallel requests can't
    pass a limit together, and a replayed request id isn't counted again.
    Only answers to the session's own questions are counted per question. The
    counts live in the session's coordinator and aren't in backups.
  - For `responses`, the Worker records the authenticated uploader as trusted
    responder metadata. The payload's own `responder` field is not authoritative.
    In Worker-canonical sessions whose results visibility is not
    `public_full_if_storage_public`, individual response reads also require
    that recorded author or a current session admin. A participant's ordinary
    `storage` route scope permits submission and own-response reload, not other
    participants' raw answers. Under `session_member_full` it permits reading
    every answer: any signed-in member holding the `storage` (or `arweave`)
    scope reads them all, and a signed-out visitor reads none. The payload gate
    and any per-answer access rules still apply on top. The public config sets
    `memberResults: true` so the site knows the Worker offers this visibility. Lists apply the same restriction to each row, and
    older rows lacking trusted author metadata remain unavailable to ordinary
    participants.
    Existing per-item access conditions still apply to every permitted reader.
    This is a read-time protection for existing and new rows; it does not
    rewrite stored data or revoke plaintext already downloaded. Aggregate-only
    visibility does not authorize raw reads to compute a client-side summary;
    a combined summary needs an authorized server-generated aggregate.
  - For `questions` and `surveys`, the Worker records the authenticated
    uploader as `uploader`, the payload id as `resourceId`, and upload-time
    `uploadAuthority` (`admin` or `author`) in index metadata. The Worker derives
    authority from its authenticated uploader and current role configuration;
    payload fields cannot supply it. A first-writer record is kept per session,
    resource, and id.
    After storing payload bytes, a short coordinator step checks the admitted
    actor, config revision, and authorization epoch before writing the index and
    initial owner record. A completed authority change during payload storage
    returns `409` without publishing that version. The external payload write
    does not hold the config queue. The failed attempt may leave an unlisted
    orphan; a KV-only orphan can still be read by its opaque ID under the current
    payload access rules, but cannot become a canonical version through listing.
    Obtain fresh authorization before retrying. See the
    [publication upgrade procedure](publication-upgrade.md) for older versions.
    A question, survey or answer that names another session (`sessionSlug`,
    `sessionName` or `sessionId`, in the record or in any answer of a batch) is
    refused with `400` and `reason: "record_names_another_session"`; one that
    names no session is taken as before. Readers already leave out such a
    record, so storing it would only hide it.
    Uploading an id that already exists returns `409` with
    `reason: "storage_resource_id_owned"` unless the uploader is that id's
    first author or a current session admin. In a session with random question
    IDs a question is also checked by its content ([Question IDs](#question-ids)). Because KV is eventually
    consistent, readers pick one canonical version per id using the newest
    upload recorded with admin authority, otherwise the earliest upload. Removing,
    rotating, or promoting an administrator does not change the precedence of
    uploads with recorded authority. Client hydration, the Worker interview
    catalog, and results analysis use the same admin/age rule. Equal-time ties
    compare storage IDs by code-unit order, independent of runtime locale:
    ascending for ordinary uploads and descending for admin corrections.
    Only the server-recorded
    `uploadAuthority: "admin"` stamp grants admin precedence. Rows without that
    stamp use ordinary deterministic author/age selection; current roles and
    legacy `uploaderIsAdmin` flags never infer publication authority. Reads do
    not migrate or delete stored rows. Client caches retain the explicit stamp
    and refresh older cached references that contain only derived admin flags.
    When a non-admin uploads a question or survey id
    that has no owner record, the session coordinator checks whether that id
    was stored before owner records existed. It scans the resource's index in steps
    of 200 rows, keeping its progress and the ids it finds, so the scan
    finishes however large the session is; a step reads at most about 400 KV
    keys and writes none. Each such id is admin-only: only a session admin can
    upload it again (`409`, `reason: "storage_resource_id_owned"`). An upload
    runs up to four steps; while a larger session is still being scanned, an
    upload of a new id returns `503` ("Existing questions and surveys are
    still being indexed; retry shortly."). If reading a stored payload fails,
    the step fails with `503` ("Recording the owners of existing questions
    and surveys failed; retry.") and the next upload repeats it from the same
    place, so a passing storage error never leaves an id open. Rows whose
    payload is gone, or that the Worker cannot read by design
    (client-encrypted, undecryptable, or not JSON), are skipped and counted
    in the coordinator's scan record. KV lists can lag recent writes by up to
    about a minute, so a row an older Worker stored just before the
    scan read that part of the index may be missed. New ids stay open to
    anyone.
  - JSON and multipart uploads share per-upload policy validation. Group IDs
    accept `groupIds`, `groups`, `groupId`, or `workerGroupId`, in that order
    of precedence, using the first nonempty list. Multipart `groupIds` and
    `groups` may be repeated fields or JSON-encoded arrays; for example,
    `groupIds=["reviewers","organizers"]` has the same meaning as the JSON
    array. IDs are normalized and deduplicated. Malformed JSON, objects,
    nested arrays, and non-string IDs return `400`; every supplied alias is
    validated even when another alias takes precedence. Only `groupIds` and
    `groups` may repeat in multipart policy fields; singular group aliases,
    access-condition documents, and upload-policy fields must occur at most
    once, so a second restriction cannot be silently discarded.
  - Per-upload `accessConditions` (or legacy `conditions`) must be an object
    or JSON-encoded object with a nonempty `conditions` array. `match` accepts
    `any` or `all` and defaults to `any` when omitted. Supported rule kinds
    are `worker_role`, `agent_grant_scope`, `worker_group`, and `sbt_onchain`;
    supplied rule fields must be valid for that kind. Legacy field aliases,
    the omitted-role admin default, and the session-chain fallback remain
    supported. An omitted, null, or blank optional condition field selects
    the existing session fallback. Malformed nonempty JSON, invalid operators,
    unsupported kinds, and incomplete rules return `400` before payload or
    index writes, rather than silently dropping a restriction. Existing
    stored-policy read compatibility is unchanged.
  - Explicit `uploadPolicy` (or `documentUploadPolicy` / `policy`) must name
    `group_allowlist` or `sbt_allowlist`, either as a legacy mode string or an
    object using `mode`, `kind`, or `type`. A malformed nonempty value or an
    object without a mode returns `400`, including invalid aliases hidden
    behind another supplied policy. Omitted, null, or blank optional policies
    retain the existing fallback behavior.
  - Request bodies are capped at 25 MiB by default at the route shell, before JSON, text, or multipart parsing. `CE_MAX_UPLOAD_BYTES` configures this cap, including `/storage/upload` and `/arweave/upload`. The Worker counts actual streamed bytes even when `Content-Length` is absent or understated, cancels oversized bodies, and returns `413` with the route CORS headers intact. Accepted request bytes remain unchanged for signature validation.
  - Questions, surveys, and responses are small JSON records that every
    reader downloads, so they also have tighter caps: 128 KiB per question,
    256 KiB per survey, and 2 MiB per response upload, with at most 96 KiB per
    answer as stored. A survey submission bundles its answers in a `responses`
    list, and each bundled answer has the same 96 KiB cap. Locking a field
    pads, base64-encodes and wraps it, so clients keep an answer's text plus
    its comment within 48 KiB (49,152 bytes, counting each as a JSON string in
    UTF-8); that stays under the cap even with answer, comment and ratings
    locked. Oversized uploads return
    `413`. Question options, when present, must be an array of strings; a
    non-string option returns `400`. Client readers ignore malformed legacy
    options. These records must be JSON objects with a basic shape, or the
    upload returns `400`: a question needs a string `id` (or `questionId` /
    `questionID`) of up to 128 `a-z`, `0-9`, `.`, `_`, `:`, or `-`
    characters and a string `type`, with a text `prompt` and a list of
    `options` when present; a survey needs a string `surveyID` (or `id`) and a
    string `title`, with `questionIDs` as a list of strings when present; each
    answer needs a `questionID`. Client-encrypted (`payloadEncrypted=true`)
    responses are only size-checked; questions and surveys must be plaintext
    JSON so the Worker can check their ids.
  - URL fetches and image fetches count actual response bytes up to 10 MiB before parsing or returning content. Oversized responses return `413`; image responses are buffered within this limit so they cannot return a partial success before detecting oversize.
  - HTML text extraction scans forward without repeatedly rescanning malformed
    unclosed tags. It removes script, style, head, nav and footer elements and
    collapses whitespace; an unclosed tag suffix remains text.
  - Serialized Cloudflare index metadata is capped at 64 KiB so every accepted
    record fits a backup entry, including its repeated payload-header metadata.
    Uploads accept at most 32 tags, with names up to 64 characters and values up
    to 1,024 characters; metadata and tag overflow return `413` before publication.
    Older oversized metadata still fails export with the affected storage ID.
  - KV-only payloads have a separate hard ceiling after base64/envelope JSON
    encoding: the serialized value must be at most 24 MiB, leaving 1 MiB below
    Cloudflare KV's 25 MiB value limit. Oversized encoded media/images and other
    payload resources fail with `413` before any payload or index row is written.
    Raising `CE_MAX_UPLOAD_BYTES` cannot raise this KV ceiling; use R2 for
    larger payloads.
- `GET|POST /storage/read`: reads a Cloudflare object by opaque `storageRef.id` after the configured Cloudflare payload access check. For R2 bytes, the matching KV index row is authoritative for per-item authorization metadata, and the session's `storageProfile.payloadAccessControl` must also pass; R2 custom metadata is only a locator and is never an access-policy fallback. The worker validates the row's id/resource and authorizes it before consuming object body methods. A missing index binding returns `501`, a cleanly absent row returns `404`, and an unreadable, malformed, or mismatched row returns `503` without returning payload bytes. Public-read sessions may be served anonymously only when both the session policy and any additional per-item restrictions allow it; gated sessions require authenticated route preflight. Successful reads return the payload bytes with `X-CE-Storage-Backend: cloudflare`, `X-CE-Payload-Access-Mode`, and no raw object keys.
  - Uploaders choose the stored content type, so every read also sends
    `X-Content-Type-Options: nosniff` and
    `Content-Security-Policy: sandbox; default-src 'none'`. Only JSON, plain
    text, raster images, audio, video, and PDF are served inline. Every other
    declared type, including HTML, SVG, and XML, keeps its declared
    `Content-Type` for fetch-based readers but adds
    `Content-Disposition: attachment`, so opening the URL downloads it instead
    of rendering it on the Worker origin. A malformed declared type is served
    as `application/octet-stream`.
- `POST /storage/read-batch` with `{ "ids": [...] }`: reads 1 to 100 distinct
  storage ids in one request (Workers advertising `storage_read_batch_v1`).
  Each id is read exactly as `/storage/read` reads it, with its own access
  check, so a batch never shows more than single reads would. The reply is
  `{ items }`, one per id in order, each `{ id, status, contentType, text }`
  or `{ id, status, error, reason? }`. Only text and JSON items come back
  (`415` otherwise). Where payloads live in KV (no R2 bound), the whole batch
  is fetched in one KV bulk get; if KV refuses it (over 25 MB), each item is
  fetched alone. Items are then checked five at a time; once the batch holds
  8 MiB of text the rest answer `413`, to be read one by one. The session's
  gate is asked once per request, not per item. The reply is
  `private, no-store` when any item is private.
- `POST /storage/answers` with `{ "cursor"?, "limit"?, "questionIds"? }`: one page of the
  session's answers with their stored records, for someone signed in whose
  own software works over them (Workers advertising `session_answers_pull`).
  It is on unless the session's config has `answersPull: false`, which
  answers `403` `answers_pull_off`; a config that says nothing, such as one
  stored before the setting existed, has it on. (The first Workers with the
  route had it off unless the config said `true`.) The site has no switch
  for it yet: an admin saves the session's settings from
  `/new?answersPull=off` (or `on`), and every other save leaves the stored
  choice as it is. This is the way a person's own AI works over a session
  at that person's cost: `/storage/answers` never uses the session's AI
  key, where `/ai` and the Session Agent's `/session-agent/ask` do. A page is `/storage/list` for `responses` joined to
  `/storage/read-batch`, each run for the reader exactly as those routes run,
  so results visibility, the session's gate, groups and each answer's own
  rule decide every row as they do there: where a session keeps each person's
  answers to them, a reader gets only their own. It never shows an answer the
  reader could not already list and read. On top of that, answers of people
  who turned the Session Agent's use of their answers off are left out of
  other people's pages, and answers that name no author are left out; the
  reply's `leftOut` counts both. `limit` is 1 to 500 (default 200). The reply
  is `{ items, cursor, listComplete, resumeCursor?, removedIds?, leftOut }`;
  each item is `{ id, participant, createdAt, status, text }`, `text` being
  the stored record, or `{ ..., status, error }` for one that could not be
  read. `cursor`, `resumeCursor` and `removedIds` mean what they mean in
  `/storage/list`, so in a session that keeps its answers in its coordinator
  a finished reader can later ask only for what was stored since. Rows come
  in the list's order: arrival order there, key order in a KV session. No
  model is asked and no key is used.
  The intended way to use it is by question: read the session's questions
  (`/storage/list?resource=questions`, or the MCP's `list_questions`), choose
  the ones that matter, and send their ids as `questionIds` (1 to 100). A
  page then holds only those questions' answers, under the same checks, the
  same opt-outs and the same 8 MiB bound, and `cursor` and `resumeCursor`
  work as before when sent back with the same `questionIds`. A session that
  keeps its answers in KV has no index by question, and one that keeps them
  in its coordinator has one only once it is built (see "Counts kept for
  large sessions"); without it the answer list is read in its own order and
  other questions' entries are passed over. Each entry names its answer's question
  (`metadata.questionId`, on single answers stored in the clear, which
  `/storage/list` now shows too), so other questions' records are never
  read; an entry that names none is read and matched on its record. One call
  lists on until it has `limit` rows or has made 5 list calls, so it passes
  over at most 5 times `limit` entries and may return few rows or none with
  a `cursor` to go on from. Pulling one question of a session therefore
  costs about one list call for each `limit` entries the session holds, in
  either answer format (one coordinator call or one KV list with its bulk
  gets), plus reads of the wanted records only. With the coordinator's index
  a page lists only the wanted questions' entries, one coordinator call a
  page, in the same order and with the same cursors; the first pull by
  question that has to pass over other entries starts the index's build.
  While an answer removed or rewritten since the last count is still to be
  counted again, a pull walks the list as before, so it is never out of date.
  Without `questionIds` one page costs one list, one read for
  each 100 answers and one read of the opt-outs, and counts as one request
  against the reader's daily limit. A page carries at most 8 MiB of record
  text; answers past that come back `413`, to be read on their own. Because
  the opt-outs are applied when a page is read, a reader that only ever asks
  from `resumeCursor` does not learn that someone has since opted out or back
  in; reading again from the start does. Someone who may already list a
  person's answers can tell from a page that the person opted out. The reply
  is `private, no-store`.
- `GET|POST /storage/list`: returns one bounded Cloudflare metadata/index page for a resource such as `docsContext`, with safe `storageRef` objects, tag metadata, and the configured payload access mode. Inputs are `resource`, opaque `cursor`, and `limit` (default `100`; at most `500` for `responses` and `100` otherwise, a larger value clamped rather than refused) as query parameters or POST JSON fields; query values take precedence. The response is `{ "items": [], "cursor": string|null, "listComplete": boolean }`. Index rows are read in bulk KV gets of up to 100 keys, five at once. Authorization filtering is applied independently to every row on every page, so a page may have no visible `items` while still returning a continuation cursor. A client can request the next bounded page with that cursor and must not treat an empty page as completion while the cursor is non-null. If KV marks a page incomplete without supplying its cursor, or a listed row cannot be read because KV is unavailable, the worker returns `503` instead of reporting false completion; cleanly missing or malformed individual rows are omitted. Response rows also include `metadata.responder`, derived from the authenticated upload principal. Worker-canonical clients use that field rather than the response JSON's self-claimed address. Question and survey rows include `metadata.uploader` and `metadata.resourceId` when they were recorded, and `metadata.uploadAuthority` for new uploads. `metadata.uploaderIsAdmin` is derived strictly from `uploadAuthority === "admin"`. Clients use the explicit upload authority stamp for precedence and ignore legacy flags and current public admin configuration. A version of an id that an admin hid is listed only as a marker, `{ "hidden": true, "metadata": { "resource", "resourceId", "hidden": true } }`, with no storage reference, so clients can drop a copy they cached earlier. Public-read sessions may list anonymously; gated sessions require authenticated route preflight.
  - Worker-canonical question and survey authoring writes payloads to this
    session's Cloudflare storage and does not register them in the Surveys
    contract. Fresh clients paginate the `questions` and `surveys` indexes,
    read each bounded item with the same exact Worker target, require the
    canonical slug and session ID inside the payload, and merge only matching
    rows into the `worker` cache partition. Authenticated storage policies use
    the active passkey context. List/read/auth failures fail closed without an
    EVM scan or registry fallback.
- `GET|POST /storage/export-envelopes`: returns ciphertext plus envelope metadata for encrypted Cloudflare payloads in the requested resource. Only a session admin can call it. It does not decrypt payload bytes and does not include session KEK material.
- `POST /storage/draft-text/put`, `/storage/draft-text/delete` and
  `/storage/draft-text/export` keep the AI's drafted text for config admins
  when `interviewMode.keepDraftTextForAdmins` is on (Workers advertising
  `draft_text_v1`). A signed-in person puts up to 200 drafts at once, one per
  session question, each field at most 8,000 characters; deletes their own by
  `questionIds` or with `all: true`, which needs only a sign-in, no storage
  scope, and works whatever the setting; and a config admin pages the export 250 rows at a time. See
  [AI draft text for admins](session-interview-research.md#ai-draft-text-for-admins).

Cloudflare storage bindings are optional until a session selects `storageProfile.backend = "cloudflare"` at creation time in `/new`; legacy doc-library configs with `docLibrary.provider = "cloudflare"` are also accepted by the worker for storage route compatibility. Backend mutation/migration is out of scope for now. This is payload storage for session context, docs, media, questions, surveys, responses, and generated artifacts; it is not user preference/profile storage. Tests use mocked R2/KV contracts; no Cloudflare credentials are needed for local verification. The worker accepts `CE_STORAGE_R2`/`STORAGE_R2`/`R2_BUCKET` for preferred blob storage and `CE_STORAGE_INDEX_KV`/`STORAGE_INDEX_KV`/`STORAGE_KV` for authoritative R2 per-item authorization metadata plus the KV-only payload fallback. R2-only payload objects are not readable through the worker, including legacy objects whose per-item conditions cannot be proven from R2 metadata; restore their matching index rows rather than weakening authorization. KV-only payload storage remains supported. The Deploy to Cloudflare template binds only `GROUP_KV` and sets `CE_STORAGE_IN_GROUP_KV=1`, which keeps payloads there. One-click deploys that receive a Cloudflare storage profile bind the created session KV namespace as both `GROUP_KV` and `CE_STORAGE_INDEX_KV`, then persist a sanitized `storageProfile` in `session:{slug}:config`. If the deploy request explicitly asks for R2 storage, it must provide an existing bucket name so the helper can bind it as `CE_STORAGE_R2`; otherwise the helper fails before provisioning partial Cloudflare resources. Cloudflare refs must not include account IDs, bucket names, raw object keys, worker tokens, long-lived URLs, or secrets.

`storageProfile.payloadAccessControl` is the worker enforcement contract. New configs use:

```json
{
  "gate": "none|sbt_gate|group_gate|role_gate",
  "encryption": "none|worker_envelope|lit"
}
```

The worker still read-normalizes legacy `payloadAccessControl.mode`, `cloudflare.payloadAccessMode`, and stored `payloadAccessMode` values forever:

- `public_read` -> `{ "gate": "none", "encryption": "none" }`
- `worker_sbt_gate` -> `{ "gate": "sbt_gate", "encryption": "none" }`
- `lit_encrypted` -> `{ "gate": "none", "encryption": "lit" }`

Those three strings are legacy read aliases, not current `/new` defaults or
write-time profile values. Deploy requests and signed config mutations must use
the exact canonical `gate` and `encryption` fields shown above. Explicit blanks,
aliases such as `public` / `public-read` / `plaintext`, unknown values, reserved
key providers, or malformed mode containers return `400` before account lookup,
Cloudflare mutation, coordinator persistence, or KV write. Omit an optional
field to select its documented default; do not send an empty value.

When `sessionModeProfile` is present, deployment must carry exactly one
object-valued storage source (`storageProfile`, or the legacy deploy-only
`storageBackend` object); persisted config uses the canonical `storageProfile`
name. The storage backend must agree with the profile (`lit-arweave` is
compatible only with an Arweave + Lit profile). For Cloudflare, the canonical
top-level payload gate, encryption mode, and effective `accessConditions`
document must exactly match the compiled profile policy. Missing storage,
simultaneous aliases, backend/policy divergence, condition aliases, and
partially explicit legacy mode shapes fail closed. Signed profile-only patches
may omit the unchanged storage object, but the complete merged record is
revalidated before KV persistence.

Where older clients still need one string, the worker and client derive the legacy `payloadAccessMode` from the v2 object.

Cloudflare uploads must pass the session's configured storage gate before any
payload policy is considered. Payload conditions and groups can further restrict
readers, but cannot replace or broaden that gate. Resource names are restricted
to `docsContext`, `questions`, `surveys`, `responses`, `generatedArtifacts`,
`media`, and `images`; list rows must match the exact resource namespace.

- A new session from `/new` starts with `session_member_full` results:
  `gate: "role_gate"` and `encryption: "none"`. Public results use
  `gate: "none"` and `encryption: "none"`. The `fast_cheap_cloudflare` preset,
  and a session that chooses other results visibility, use `gate: "role_gate"`,
  with `encryption: "worker_envelope"` or `encryption: "none"`. Pure Worker profiles
  remain passkey/Worker-owned and require `evm.registryChainId: null`.
- A current Worker/SBT hybrid expresses SBT authorization as an explicit
  `sbt_onchain` access condition and labels it **Advanced on-chain access**.
  `gate: "sbt_gate"` and the `worker_sbt_gate` alias remain runtime
  compatibility for older configs; direct `sbt_gate` is schema-only in the
  version-1 `/new` profile, and neither form is a current default. An SBT check
  is worker-enforced access control, not end-to-end encryption. The worker
  resolves the resource gate (`docsContext` -> `docUploads`,
  `questions`/`responses` -> `questionResponses`,
  `surveys`/`generatedArtifacts` -> `surveyResponses`) and checks the requester
  against the configured SBTs on the gate chain before upload, list, or read
  bytes are exposed. Worker-canonical same-network checks prefer the private
  `customRpcUrl` session secret; Cloudflare storage loads that secret lazily
  only when an SBT condition or policy is evaluated. Public/group/role reads do
  not read it, and an unavailable secret store fails closed only for the
  affected SBT check. Before a contract read, the Worker calls `eth_chainId` and
  rejects an endpoint that cannot prove the expected chain.
- `gate: "group_gate"` checks worker-native group membership before upload,
  list, or read bytes are exposed. It remains a lower-level runtime storage
  policy and is schema-only in the version-1 `/new` profile; Native Worker
  Groups themselves do not need this gate to replace Soulbound Tokens (SBTs) for Groups. The gate reads
  group IDs from `storageProfile.payloadAccessControl.groupId`/`groupIds`, or
  from payload metadata for per-payload group storage refs. Missing, deleted, or
  unreadable groups fail closed.
- `gate: "none"` keeps canonical payloads in Cloudflare but serves read/list requests without wallet auth. Uploads still require authenticated session worker requests unless the caller is already on an anonymous read/list route. Use this for public question prompts or public response summaries that should render identically across Arweave, Cloudflare, Agent HTTP, interview mode, and the CE client.
- `encryption: "lit"` keeps the existing Lit scaffold. Cloudflare stores only caller-supplied encrypted payload envelopes and Lit governs decrypt. The worker rejects plaintext Cloudflare uploads in this mode until the client/session path supplies `payloadEncrypted=true` with a Lit-encrypted envelope.
- `encryption: "worker_envelope"` encrypts payload bytes at rest inside the session worker trust domain, then releases keys only after worker-evaluated conditions pass. The operator and Cloudflare runtime can decrypt. This mode protects against storage-layer dumps of the supported R2/KV payload stores, backups, or bucket/index misconfiguration; it is not decentralized, not end-to-end, and not private from the session operator or Cloudflare runtime. Audience removal stops future key release, but cannot un-read plaintext already fetched.

Lit credentials are required only for `lit-arweave` storage or Cloudflare
`encryption: "lit"`. Cloudflare `encryption: "worker_envelope"` and
`encryption: "none"` hide the `/new` Lit key input. An explicit `sbt_onchain`
condition needs a positive chain ID and RPC, but does not need Lit. In `/new`,
`worker_envelope` is selectable only when `storage.backend` is `cloudflare`;
Arweave-backed encrypted artifacts remain Lit-managed.

The client projects only capabilities from a reachable validated profile. For a
pure Worker profile it suppresses wallet/MetaMask, network, RPC, faucet,
Arweave, Lit, registry, and SBT controls; does not execute Lit hooks, SBT
auto-mint, or SBT question filtering; accepts only Cloudflare Document Library
references; and omits the Polis blockchain row. A transition from a chain-backed
session clears or ignores stale auto-mint, filter, network, and Arweave/Lit
document state before another operation can consume it. Explicit Worker/SBT and
Worker/Lit hybrids restore only the chain-dependent controls their validated
profile requires, under an **Advanced on-chain access** label.

Worker response refreshes retain question readiness and reuse previously read,
immutable response references for the same verified Worker and session identity.
New response references are still discovered on each refresh. Verified clean
session links initialize the same caches as explicit `?worker=` links. Opening
another session section does not replay an already consumed interview launch or
prefill packet. Sessions with all generated AI views disabled show only the
standard Polis report and raw results.

### Answers kept in the session's coordinator

A session whose config has `answerStore: "coordinator-v1"` keeps its answers
(the `responses` resource) in its coordinator object's storage. A session
without the key keeps them in KV, read and written exactly as before; nothing
moves an existing session's answers, and a Worker with this feature serves both
kinds. Workers that take the key advertise `answer_store_coordinator_v1`; an
older Worker refuses a save that carries it.

**Choosing it.** `set-config` accepts the key only on a Worker-canonical
session that stores on Cloudflare, only with that value (`400` otherwise), and
only on the save that creates the session: the first save, over nothing or over
the config a deployment seeded, while no answer is stored. Any later save that
adds it answers `409` `answer_store_fixed`, "answerStore can only be set when
the session is created.", whether or not the session has answers: an upload
already under way would still be written to KV, where such a session never
reads. Once set it cannot be changed or removed (`409` `answer_store_fixed`); a
save that leaves the key out keeps it. For a new compatible Cloudflare session,
the site requests this store from plain `/new` on the first save. A previously
configured session keeps its original store. An explicit
`/new?answerStore=coordinator-v1` link still requires Worker support.
`GET /session-config` shows `answerStore` for a
session that has it. There is no deploy helper setting for it; the key belongs
to the session's config, not to the Worker.

**What is the same.** Uploads pass the same checks, receipts and limits and
return the same body. `/storage/list`, `/storage/read` and `/storage/read-batch`
apply the same visibility and access rules and return the same fields. AI
Views, the atlas, the risk matrix, the Session Agent, envelope export and
admin counts read the same answers. Questions, surveys, context and every other
resource stay in KV (and R2 where configured). An answer's payload goes to R2
when the session uses R2, as before; otherwise it is stored whole beside its
index entry.

An answer is stored as the text the upload sent, in either format. What an AI
participant's answer carries (its `participant` marker with platform, model
and `verification`) and what an answer sent from an agent's review link
carries (`interviewProvenance`: the agent's draft, what the person changed,
the source) are fields of that payload, so they are kept and returned
unchanged, and the Results page's split between agents' own answers and
drafts a person reviewed reads the same in both.

**What differs.**

- `/storage/list?resource=responses` returns answers in the order they were
  first stored. Its `cursor` is a position in that order. A list that reaches
  the end also returns `resumeCursor`; sent as `cursor` in a later request it
  returns only answers stored since, and `resumeCursor` again. `mine=true`
  resumes the same way and reads the person's own index rather than passing
  over everyone else's answers.
- A list may return `removedIds`: answers withdrawn since the position asked
  from (an upload attempt a retry superseded). No route deletes or hides
  another person's answer in either format.
- When the coordinator cannot take an answer the upload answers `503` with
  `reason: "answer_store_unavailable"`. As after any failed write, the same
  `requestId` stores it once the request's two-minute hold ends.
- `/storage/read`, and each item of `/storage/read-batch`, answer the same
  `503` when the coordinator cannot answer; `404` means the answer is not there.
- One stored row (a key and its value) is at most 8 MB in a SQLite-backed
  object. An answer that would not fit, measured at two bytes a character, is
  refused with `413`. The largest upload the Worker takes, a 2 MiB bundle
  stored as about 2.8 MB of text, fits.
- A `cursor` for an answer list is a whole number; anything else answers `400`
  `Invalid cursor.`
- A restore numbers answers in the order the archive lists them, so a
  `resumeCursor` taken before a restore must not be reused after it.

**Stored layout**, in the session's coordinator (`session-config:{slug}`):

- `answers-v1:s:{number}`: the answer's id, index metadata and list metadata,
  or `{ id, x: 1 }` for a withdrawn answer. `{number}` is twelve digits.
- `answers-v1:b:{id}`: the answer's number and, without R2, its stored payload.
- `answers-v1:p:{responder}:{number}`: the answer's id, under its author.

These are the coordinator's ordinary key-value rows, which Cloudflare stores in
the object's SQLite database, bills as rows read and written, and covers with
the object's point-in-time recovery. Every Worker made by the deploy helper or
the standalone package declares the coordinator as a SQLite class
(`new_sqlite_classes` under the migration tag
`ce-session-write-coordinator-v1`). The code uses only the key-value calls, so
a self-hosted Worker whose coordinator was declared with the older key-value
backend runs the same, billed by Cloudflare's key-value storage units and
without point-in-time recovery. No such session has `ce-storage:{slug}:responses:*`
or answer `ce-storage-payload:{slug}:*` keys in KV.

### Counts kept for large sessions

A results build (AI Views, the atlas, the risk matrix) and the Session Agent
read a session's answers whole, within the scan budget above. A session at or
under that budget is read exactly as before, in either answer format, and
nothing here is used. A session over it that keeps its answers in KV is
refused as before, with the same text.

A session over it that keeps its answers in its coordinator is read from a
tally instead: for each question, how many people's latest answers a build
would count, kept in the coordinator, plus a sample of those answers.

- **What it counts.** The same answers the whole read keeps, chosen by the
  same code: each person's latest answer to a question, left out when it is
  hidden, not readable by the session's published audience, encrypted for
  anyone but the Worker, for a blocked or unknown question, or stored for
  another session. The coordinator only adds up what that code decides.
- **When it is built.** Not on upload: an upload writes nothing more than it
  did unless a tally already exists and the upload replaces or removes a
  stored row, when it writes one small marker. The first view of a session
  over the budget starts the count and answers `503`
  `results_tally_preparing` ("…they are being counted first. Try again in a
  few minutes."); the coordinator's alarm then counts 500 answers a step, 20
  steps a run, until it has caught up, and later views count the few answers
  stored since. Two counts running at once cannot both apply a step: the
  later one is refused and reads again. A count that fails is tried again
  after 5 seconds, then twice as long each time, up to five minutes. A
  change to the questions, the blocked questions or the
  published results audience clears the counts and they are built again.
- **What a build gets.** `counts.responseCount` and the per-question totals
  are exact. The answers themselves are a sample: up to 200 of each
  question's counted answers (fewer when the session has more than 40
  questions; 8,000 in all), chosen by a fixed order of person and question
  that does not depend on when anyone answered. The build's stored `counts`
  carry `sampledResponses` (how many answers the sample holds) beside
  `responses` (all of them), and `aiResponses` is at most the sample, so the
  site's "sampled N of M" line shows it. With 200 answers a share is within
  about 7 points of the whole session's, 19 times in 20.
- **The Session Agent.** Aggregate counts are the tally's, less the answers
  of people who turned its use of their answers off and of answers with no
  author; written answers come from a sample of up to 50 a question. Both
  apply `minAnswers` and the opt-out as the whole read does. Envelope export
  never samples and is refused as before.
- **Where the refusal stays.** More than 20,000 people, more than 2,000
  opted-out people, one person with more than 5,000 stored versions, or a
  sample whose answers exceed the scan budget: the view answers as it does
  today.

Stored beside the answers: `tally-v1:meta`, `tally-v1:d:*` (counts and each
person's latest answers), `tally-v1:x:*` (markers for replaced or removed
rows) and `tally-v1:i:{question}\t{number}` (the index by question that
`/storage/answers` lists from). A session never read over the budget, and
never pulled by question, has none of them. They are not part of a backup; a
restored session builds them again when first needed.

### Worker Envelope Encryption

`worker_envelope` uses WebCrypto AES-256-GCM and the existing session config/index stores:

- Deployment KEK: read from the Worker secret `CE_STORAGE_ENVELOPE_KEK` through the `worker_secret` key provider. The plaintext KEK is never stored in KV or R2. Keep this secret stable for the lifetime of the encrypted session. Automatically provisioned Workers do not return this secret to the client. `CE_STORAGE_ENVELOPE_PREVIOUS_KEK` is a temporary break-glass unwrap fallback after a mistaken replacement, not a rotation mechanism: restore the original value as `CE_STORAGE_ENVELOPE_KEK`, verify reads, and then remove the fallback.
- Session-secret record: every Session Worker derives a domain-separated
  AES-256-GCM key from the deployment KEK and writes only `cipher`, `keyRef`,
  session-bound authenticated data, IV, and ciphertext to
  `session:<slug>:secrets`. Legacy plaintext records remain read-only compatible
  and migrate on the next signed secret mutation. Missing keys, wrong-session
  copies, tampering, and decrypt failure fail closed; writes never use the
  previous KEK.
- Session KEK: generated locally on the first envelope write for a session and wrapped by the deployment KEK before coordination. The per-session `SessionWriteCoordinator` adopts one wrapped candidate, keeps that wrapped record authoritative, and projects it to `session:{slug}:config` under `storageEnvelope.sessionKey`. Raw session keys and the deployment KEK never pass through coordinator state. A missing coordinator binding fails closed instead of falling back to a racing KV write.
- Payload DEK: generated per payload, used to encrypt the stored bytes, wrapped by the session KEK, and stored in payload metadata with the envelope algorithm, IVs, key id, and condition reference.

All R2 uploads require a readable/writable index KV binding. Worker-envelope
payloads additionally keep the wrapped payload DEK in that authoritative row,
so the general R2/index check returns `501` before key creation or any R2 write.

Reads authorize first, await one KV key-release audit event, then unwrap the DEK, decrypt the payload, and return `Cache-Control: private, no-store`. The worker uses `CE_STORAGE_AUDIT_KV` when present, otherwise the storage index KV aliases. D1 bindings are not envelope-audit stores. If no KV audit store is available or the audit write fails, key release fails closed before decryption.

Access conditions may be attached per payload or at session level:

```json
{
  "match": "any",
  "conditions": [
    { "kind": "worker_role", "role": "admin" },
    {
      "kind": "sbt_onchain",
      "chainId": 11155420,
      "contract": "0x...",
      "anyOrAll": "any"
    },
    { "kind": "agent_grant_scope", "scope": "storage" }
  ]
}
```

`match: "any"` releases when any condition passes; `match: "all"` requires every condition. Empty or missing conditions fall back to the configured gate. Unknown condition kinds fail closed. `worker_group` checks canonical worker group membership and deleted groups fail closed.

### Response field audiences

The answer/comment lock follows the session's encryption capability. An explicit
`sessionModeProfile.encryption.mode: "none"` hides locks for new answers unless a
Worker-canonical Cloudflare session explicitly opts into
`responseFieldEncryption: { "mode": "optional" }`. This opt-in leaves whole-payload
storage and Results visibility unchanged. Previously encrypted answers keep their usable lock, decrypt path and Only me editing even when new encryption is disabled.
That lock means the answer's own fields were encrypted for an audience. `worker_envelope` storage is different: the Worker decrypts those answers for anyone allowed to read, so switching a session to `public_full_if_storage_public` makes its earlier answers and their responder addresses publicly readable too.
Legacy sessions without a mode profile retain their existing self/Lit behavior.

- **Only me** uses the submitter's signature-derived wrapping key. Neither session
  admins nor the Worker receive a recipient key for this audience. Losing access
  to that signing identity also loses access to its private fields.
- **Me + admin** is available on Worker-canonical Cloudflare sessions with
  `worker_envelope` or optional field encryption enabled, and `responseFieldEncryption.version: 1` advertised
  by `/session-config`. The advertisement requires a deployed key route, a
  deployment KEK, and a KV audit binding. It is absent on older Workers.
- **Session members** additionally requires a private storage access policy.
  The Worker checks the current session gate/conditions on each key release;
  admins do not implicitly bypass that membership check. Public sessions omit
  this option. The submitter retains their independent self recipient.

Authenticated `POST /storage/response-field-key/wrap` and `/unwrap` use storage
(or legacy arweave) scope and rate limits. Their `worker-response-field-v1` recipient binds the
session ID/slug, submitter, audience, and field context into AES-GCM authenticated
data under the deployment KEK, with a separate domain from storage envelope keys.
Unwrap requires successful authorization and a durable key-release audit before
returning a key with `Cache-Control: private, no-store`. The browser resolves the
Worker from the active session config, never from a URL inside ciphertext.
An answer upload whose field carries a `worker-response-field-v1` recipient for
another account is refused (`403`, `response_field_owner_mismatch`): stored under
the uploader, a copied field would read as their answer.
Worker-recipient plaintext is not reused from the cryptography decrypt cache.
Session-audience field-key wraps and unwraps share the lazy private-RPC secret
lookup and chain attestation used by storage reads/lists. Secret-store failures
and failed membership checks still deny access; private RPC URLs are not added
to public session configuration. The generated report artifact route uses that
same private-RPC preparation when checking access to generated artifacts,
questions, and responses.

Browser response reuse checks each Lit recipient's access conditions (including
nested AND/OR combinations) and chain against the current encryption options.
A changed gate policy, even under the same gate ID, requires fresh encryption.
Still-locked answers and comments must first be decrypted; known rating values
are re-encrypted automatically. Unresolved policies are not reusable. Re-encryption
does not revoke access to ciphertext saved previously.

Changing an audience requires new field encryption; changing metadata cannot
change existing ciphertext recipients. Disabling new encryption does not remove
existing author/admin key access. Removing session membership blocks subsequent
Worker releases, but cannot revoke plaintext or keys a reader already obtained.
Cloudflare audiences trust the Worker operator; Only me keeps its key out of the
Worker. These are additional per-field protections, separate from encryption of
stored response payloads. The existing CE-CC self/Lit envelope format is unchanged;
CE-CC does not offer the browser's new Cloudflare audience controls.

Deploy both the client and session Worker for Cloudflare audience support, then
enable the session's encryption profile or optional field policy. Changing this setting alone cannot add
routes to an older Worker. Public full-results profiles still require public,
unencrypted storage.

### Linked community groups

`linkedWorkerGroups` is an array of `{ sessionSlug, sessionId, workerUrl, groupId }`
references to existing Worker-native groups. The Groups section bootstraps the
owning HTTPS Worker, validates its slug and pinned session ID, and displays the
original group's logo and membership controls in a compact card. Only the
referenced group appears, including when the participant belongs to other groups
in the owning session. In OnePageSession, opening a card expands its details
inside the Groups section without changing the URL or opening a tab. Back to
Groups restores the compact card and keyboard focus. Standalone group links
still open the dedicated detail page. Links include the owning `sessionSlug`
(`/group/<groupId>?sessionSlug=<slug>&worker=<origin>`), so another active session
does not change the group being opened. Legacy `sessionName` links remain valid.
Session-wide member visibility names that session and its slug in the detail view. The local collection's duplicate loading
and empty notices are omitted when linked groups are configured; loading errors remain
visible. Linked-session verification and group discovery use the same readable
“Loading groups…” notice. Full group details use a compact logo/header and place the membership
and copy-link actions in one row, wrapping on narrow screens. Admin addresses
are abbreviated profile links. Detail section headings share the same type size.
The MORE heading, frameless help icon, and tags share a row that wraps when needed.
Authentication and explicit joins
use the owning session; opening the page does not join the group. A reference
never creates a duplicate group or copies membership into the referring session.
Unavailable or mismatched sessions fail closed with a visible error.

### Backup and restore

Admin-signed `POST /admin/export-session-backup` exports version 1
`ce_session_backup` pages with `Cache-Control: no-store`. A session that keeps
its answers in its coordinator exports version 2 pages, the same but for
`manifest.answerStore: "coordinator-v1"`; they restore into the target's
coordinator, and a Worker without `answer_store_coordinator_v1` refuses them. A
restore refuses an archive whose version, `answerStore` and config disagree. Save every response in
order and pass `nextCursor` in the next signed request. A large group snapshot
first returns `preparing: true` with a continuation cursor; follow it without
adding those preparation replies to the archive. Group rows are read once and
cached in coordinator storage for the archive's seven-day lifetime. Expired
snapshot chunks are reclaimed in bounded batches on later backup requests.
Only the last archive page has
`manifest.complete: true`. The manifest binds the slug and immutable session ID,
records cumulative counts, and fingerprints the current and optional previous
KEK with HMAC-SHA256 over `ce-kek-fingerprint-v1`. It contains no recovery key.

Agent auxiliary state is excluded: credentials/slots, drafts, proposals,
Wrapped records/images, caches, pending submissions, invite admission material
and journals, and managed signing secrets. Canonical responses and groups retain
their normal coverage. Restore also rejects existing agent or invite state.
Reissue credentials and create fresh invites after restore. Session archives do
not recover managed account keys.

The first page includes config authority, wrapped session keys, encrypted
session secrets and Worker Group authority, catalog and membership records.
It also lists, in the clear, the addresses of everyone who turned the Session
Agent off, so a restore keeps them out; plaintext rows and group membership are
in the clear too, so keep an archive as private as the session's data.
Very large coordinator snapshots use a `chunked` descriptor and payload/chunk
entries with `target: "coordinator"`. Storage traversal includes every resource,
hidden rows, plaintext rows, payloads, owner records and hidden markers. Empty
documents are preserved in both KV and R2, including envelope-encrypted documents. Payload
headers carry size, SHA-256 and chunk count; 256 KiB chunks span bounded 4 MiB
pages. Export and import use an 800-operation budget, leaving headroom below
the 1,000 KV operations per request limit. Export reads each listed page of KV
values in bulk gets of up to 100 keys. A payload's size is read from its record
first, so payloads are read in groups no larger than the page has room for; a
payload whose record is missing or gives no size is read on its own. Without
R2, a payload is read once. With bulk reads, a 4,000-item session took about
1,100 KV operations in tests, against about 12,500 before, with the same
archive. Wrapped DEKs and stored metadata remain unchanged. Auth nonces, rate
counters, upload retry receipts and transient analysis jobs are not recovery
data and are excluded. Legacy plaintext session secrets must first be saved
through the encrypted secret workflow.

Each export pins the most recent 5,000 Session Agent chats, even when a
previous download has delayed pruning. Small histories stay in the
coordinator snapshot. Larger ones have a manifest `historyCount` and
separate `history` entries, with the newest batch first. Use a Worker with
support for these entries when restoring them. It checks the order and
total and saves each batch together with the restore position. Older
archives with inline history remain readable. New coordinator snapshots
are capped at 32 MiB, separate from the per-file upload setting. For older
snapshots the importer also honors a higher configured upload limit.

The export cursor tracks which indexed payloads have been written. Before
completing, the Worker checks their count and a combined digest of their IDs
against the exported records. An unrelated payload cannot make up for a missing
one. If a required payload is missing or a chunked payload changes on resume,
the export stops with HTTP 503 and `backup_session_changed`. Restart downloads
begun with an older cursor format. A change to the Worker bundle or recovery
key fingerprints between pages also requires a fresh export.

Pause session writes while downloading a backup. Config or group changes
between pages abort the export with HTTP 409 and `reason: backup_session_changed`.
Refused or obsolete cursors return `reason: backup_cursor_invalid`. The download
panel discards partial pages for either reason and offers only Restart. A storage-write revision detects uploads and
visibility changes during export, returning `complete: false` and
`backup_session_changed` with an instruction to export again. KV and R2 still
cannot provide a joint point-in-time snapshot. Keep the complete JSONL archive with the deployment's
recovery key; a fingerprint cannot decrypt it.

A write marks that revision before its first change and after its last, but
only when an export could see the mark. Each export page takes or renews a
10-minute export lease. The first page then waits 5 seconds before it reads
the revision it starts from. A write skips a mark only when a settings view
asked for at most 2 seconds earlier showed no lease. A skipped mark therefore
falls before the export's starting read, where it could not have changed the
outcome. If the lease lapses between pages, the next page restarts the export,
because writes in the gap skipped their marks.

Skipping saves both marks only while the write finds a settings view cached
(for up to 1 second); a slower write asks for a fresh view in place of each
mark. During an export, and until its lease lapses 10 minutes after the last
page, a write costs up to two views and two marks.

A finished backup holds every write that finished before the export began. A
write that changed anything after the export read its starting revision makes
the export restart, so a finished backup holds none of it, with three
exceptions. A write whose final mark fails is not refused, since it is already
done. An upload whose listing fails leaves its payload stored with no listing
row. And the timing: the 5-second wait exceeds the 2-second view age by
3 seconds, less the time a write computes between its view and its check
(Worker clocks stand still while code runs; about half a second for a 25 MB
payload), and assumes the coordinator's clock never steps back. Any of these
can leave part of one write in a finished backup; pausing writes avoids all
three.

Backup restore reads JSONL as a UTF-8 stream, validating the complete file before
signing and holding only one page while importing. Resuming reopens the selected
file and skips completed pages. Restore requires an empty target session: no
published config, records, payloads, visibility/ownership markers, groups or
session keys. It never merges an archive into a live session. Rows already
written by the same in-progress archive are identified by its durable journal
and may be replayed when resuming. Page receipts replay while their import is
in progress. Completion removes both coordinators' journals, descriptors,
progress, page receipts and temporary staged data in bounded, resumable batches,
keeping only a small completion record. The verified authority is first committed
durably, while the importing admin retains control through cleanup. Continue
sending the final unchanged page while `pageComplete: false`. The Worker returns
`complete: true` after cleanup. After a reload, **Check restore status** advances
a committed restore in batches. If **Resume restore** remains visible, select it
again to finish cleanup. You can also reselect the same archive. A later import
runs the empty-target check again, except that the original importing signer may
repeat the exact final page against its completion receipt for up to seven days.
This also lets that signer query restore status after the restored admin takes
over. The receipt stops authorizing recovery when the configuration revision or
authority epoch changes, and a missing projected config cannot establish a
completed restore. It grants no other admin permission.

Restore with admin-signed `POST /admin/import-session-backup`, passing each
saved response as `page` in its original order and the destination Worker origin as
`workerUrl`. The signature covers this destination, which must match the HTTP
request origin on every page. The restore records that origin and binds all
Worker URL fields in its published config to it; the archive URL is not trusted.
An existing target config must already name that origin (and restore still
requires an empty target). Ordinary config edits cannot change the Worker identity.
The target must hold the source
KEK as its current key or `CE_STORAGE_ENVELOPE_PREVIOUS_KEK`. The slug and session
ID must match. A fresh deployment may pass `adoptSessionId: true`; only its
trusted bootstrap admin can do this. After the last page verifies, bounded cleanup
finishes before a single transaction publishes config authority, writes the
completion record and releases the restore lock. Only then does the archive admin
take over. Config, key and group mutations are held while a restore is in progress, so the target cannot become a live session halfway through import.
On `/admin?sessionSlug=<slug>&worker=<origin>`, a missing canonical config shows
the restore panel so the bootstrap admin can restore before the session exists.
After restoration, retry session loading to open the restored Admin page.

Restore uses original payload IDs, verifies chunk sizes and SHA-256, writes to
R2 when bound (otherwise KV), and then publishes metadata. Identical writes from
this same archive are skipped; unexpected rows produce conflicts and are never
overwritten. The response reports cumulative `written`, `skipped`, and
`conflicts` counts and `complete`. Repeat an unchanged interrupted page to
resume, or repeat an acknowledged page to receive its saved receipt. A reply
with `pageComplete: false` requests the same page again to continue bounded
entry processing, chunk cleanup or group publication; advance only after the
page is acknowledged. The admin panel follows these continuations automatically. Only one
archive may be in progress for a session. Conflicted restores remain unfinished
with `complete: false`; abandon them before starting again. Temporary staging
expires after seven days; the next restore or status request removes expired
uncommitted imports in bounded cleanup batches. Assembled payload chunks are removed immediately.
Signed `POST /admin/session-backup-status` reports an unfinished restore and
advances one cleanup batch for a committed restore, without needing the archive
file again. Only the importing admin can continue a committed restore. Signed
`POST /admin/abandon-session-backup` with its `archiveId` removes every row that
restore wrote, including KV/R2 payloads, records, groups, keys and temporary
staging, using a write-ahead journal. Repeat until `complete: true`; the restore
lock is released only after cleanup leaves the target empty. The deployment bootstrap admin can perform these
actions on a fresh target. A committed restore cannot expire or be abandoned;
status reads or final-page retries finish it. Completed restores cannot be abandoned.
The target upload limit still applies, and payloads exceeding KV's encoded
value limit require an R2 binding. Restore does not migrate the session to a
different slug, rotate stored keys, or replace newer target policy.

Every backup page carries a KEK-derived HMAC. Import refuses unsigned or altered
pages before writing backup data. Keep the original downloaded JSONL intact;
editing participant, ownership or authority fields invalidates authentication.
Export continuation cursors use a separate KEK-derived HMAC over the session,
archive identity and full scan position. Altered or unsigned cursors are refused
before storage scanning; restart an export begun on an older Worker. If the
session changes during export, the admin panel discards its stale pages and
offers Restart download. Connection failures keep resumable pages.
Failed group requests and repeated joins do not invalidate an export. Confirmed
group changes advance its revision; interrupted group writes hold snapshots
until replay settles them.
Deployment-key holders are trusted operators and can create authenticated archives.

The `session_backup_v1` capability advertises the backup and restore actions.
Session admin settings show **Backup & restore** only when this capability is
present. Restore controls show the target Worker URL before signing. When a
missing-config recovery URL differs from a locally pinned Worker origin, the
client requires explicit trust approval before displaying those controls; it
does not replace the pin until a canonical bootstrap can be verified.
**Download backup** collects all pages into one `.jsonl` file; an
interrupted download can resume or save its completed pages as `.partial.jsonl`.
The restore control rejects partial files before signing requests. It reports
progress and conflicts and resumes an interrupted import at the unacknowledged
page. **Check restore status** offers **Abandon restore** when the Worker reports
an unfinished restore whose config has not been published. Nonce rate limits pause pagination for a minute before retrying. Backup
data remains in memory and the downloaded file; the panel does not save it in
browser storage. To recover into a fresh deployment, set its Worker URL in
admin settings, connect its bootstrap admin wallet, select the complete file,
and enable **Adopt the backup session ID on a fresh deployment**. On a new Worker,
selecting this option enables **Restore from backup** and keeps the original
session ID. A routine update keeps the session in place and needs no restore.

### Updating a Worker in place

A Session Worker can replace its own code with a newer release. Its bindings,
secrets, stored data and address stay as they are, so sign-ins, answers, groups,
settings, agent keys and invites keep working. A Worker that can do this
advertises `worker_self_update_v1` in `/capabilities`.

Admin-signed `POST /admin/update-worker` takes:

| Field | Meaning |
| --- | --- |
| `cloudflareApiToken` | A token for the Cloudflare account that hosts the Worker, allowed to edit Workers Scripts. Used for this request only; never stored, logged or echoed. |
| `bundleUrl`, `bundleManifestUrl` | The release's `sessionCorsWorker.bundle.js` and the `worker-release-manifest.json` beside it: assets of a `worker-bundles-<commit>` release of the project's public repository on GitHub. |
| `manifestSha256` (optional) | The manifest's SHA-256, when the site pins the release; any other manifest is refused. |
| `targetBundleSha256` (optional) | The bundle the caller expects the manifest to name. |
| `fromBundleSha256` (optional) | The bundle the caller saw running; the update is refused if the Worker has moved since. |
| `accountId` (optional) | The Cloudflare account; without it the token must be able to list its accounts and reach exactly one. Otherwise the refusal is `update_account_unresolved`, and the Admin dialog then asks for the ID. |
| `workerName` (optional) | The script name, needed only when the Worker is not on a `workers.dev` address. |
| `dryRun` (optional) | `true` makes every check below and stops before the upload. |

Before anything changes, the Worker checks that:

- both addresses are
  `https://github.com/<repository>/releases/download/worker-bundles-<commit>/<file>`,
  fetched from GitHub and its release asset hosts only, and the manifest's
  `source.repository` and `source.commit` are that repository and commit. The
  repository is this project's, `AgalmicSoftware/context-engine`, unless the
  Worker's own `WORKER_BUNDLE_URL` setting already names a release of another
  repository (a copy of the project that publishes its own releases). The
  request cannot name it;
- the token reads this script's settings, and the script's `CE_DEPLOYMENT_ID`
  (or, on a Worker without one, its `DEFAULT_SESSION_SLUG`) is this Worker's;
- the manifest names a bundle other than the one running, and the downloaded
  bundle has that SHA-256 and holds the `SessionWriteCoordinator` class;
- every binding has a type the upload keeps (`kv_namespace`,
  `durable_object_namespace`, `r2_bucket`, `secret_text`, `plain_text`, `ai`,
  `queue`);
- the script serves exactly one version, which becomes the way back.

The upload sends the new module with `keep_bindings` for those types, the live
compatibility date and flags (adding `global_fetch_strictly_public` when it is
missing), the live `observability`, `placement`, `limits`,
`logpush` and `tail_consumers`, and no `migrations`. It writes `CE_BUNDLE_SHA256`
and, on a Worker that already records them, `WORKER_BUNDLE_URL` and
`WORKER_BUNDLE_MANIFEST_URL`. It then reads the settings back: if any earlier
binding is missing, it redeploys the previous version.

A refusal carries a `reason`:

| `reason` | What happened |
| --- | --- |
| `update_token_missing`, `update_token_rejected`, `update_wrong_account`, `update_account_unresolved` | The token is absent, refused, or for an account that does not host this Worker. |
| `update_not_this_worker`, `update_worker_name_unknown`, `update_identity_missing` | The script the token reaches is not provably this Worker. |
| `update_release_missing`, `update_release_not_allowed`, `update_manifest_unread`, `update_manifest_mismatch`, `update_bundle_unread`, `update_bundle_mismatch` | The release is not named, is not one of the project's own releases, is not published yet, or does not match its hashes. |
| `update_already_current`, `update_worker_changed` | The Worker already runs that bundle, or no longer runs the one the caller saw. |
| `update_unkept_bindings`, `update_deployment_unclear`, `update_settings_unread` | The Worker has a binding the upload would drop, serves more than one version, or could not be read. |
| `update_upload_refused`, `update_upload_failed` | Cloudflare did not take the upload. The old Worker is still running. |
| `update_rolled_back` | The new version lacked a binding, so the previous version was put back. |
| `update_bindings_lost`, `update_unconfirmed` | The outcome needs a look in Cloudflare; the message names the version to restore. |

Only the last row's reasons can leave the Worker changed; after any other, the
old Worker is still running.

An update cannot add a Durable Object class or change the storage migration;
a release that needs either needs a new deployment and a restore.

In Admin, the **Worker version** card offers the release the site installs:
on the hosted site its own release, on other builds the pinned one. The dialog
lists the changes from `client/src/variables/workerReleaseNotes.json`, makes a
dry run with the token, exports a backup and checks every stored item in it
against its SHA-256 and the Worker's counts, and the settings, keys and groups
against the digest every page carries. Before uploading the new code, the client
reads back the local file and verifies its SHA-256 against the export. It waits
for `/capabilities` to report the new bundle, then exports again and compares the contents with
the backup. When a reply to the update is lost and a retry is answered
`update_already_current`, the earlier try went through and the dialog goes on
to that comparison. The card offers the update only to a Worker on its
`workers.dev` address, where the Worker can name its own script. **Go back** is offered to the pinned release only when every
release since has `canGoBack: true` in that file.

To update it yourself, open **Admin → Hosting → Worker version → Update Worker**.
Copy the Worker name. **Create edit token** fills in the token name in Cloudflare.
Choose **Start from scratch**. In the scope menu choose **Specified Workers**,
search for the copied name and select just that Worker. Check **Editor** and
select **7 days**. Use **Review token** to confirm the Worker and expiry, then
**Create token**. Paste the token in Admin. If asked, enter the hosting Cloudflare account ID.

Choose **Back up and update** while the session is quiet. In desktop Chrome or Edge,
choose a new file and press **Save**. The client verifies the saved backup and
continues automatically. If the browser downloads a file instead, select it
once for the same local check. Keep the backup private. It includes participant
answers. The client compares stored payload hashes, records, ownership and
hidden items before and after the update.

To have someone else do this, use **Share Cloudflare access** in the same panel.

- For the backup, enter their public Context Engine address and choose **Add full admin**
  once per session. Skip this if they’re already a full admin. They can read every answer,
  change settings and manage other admins until removed in **Admins**. Changing full admins
  signs participants out. Do this when the session is quiet.
- For deployment, give them an **Editor** token privately using **Create edit token**.
  Expiry ends the token’s permissions. Their session role continues separately.
  Keep the original setup token, AI keys and recovery key private.
- For deployment checks alone, choose **Create view-only token** and select
  **Metadata Read-Only**. This token cannot update a Worker or grant a session backup.

### Encrypted Envelope Archive

Admin-signed `POST /admin/export-storage-envelopes` returns an encrypted archival bundle for Cloudflare payloads. The response includes a manifest, ciphertext payload entries, per-payload envelope metadata, and wrapped session-key metadata. For `worker_envelope`, payload entries carry the wrapped DEK, IV, algorithm, key provider, and condition document reference. For Cloudflare `lit` payloads, the worker passes through the ciphertext as stored and does not attempt Lit decrypt.

The export manifest includes `exportScope: "encrypted_envelopes_only"`, `storageBackend`, `encryptedPayloadCount`, `partial`, `readErrors`, `wrappedKeysIncluded`, `keyProvider`, and `deploymentKekContinuityRequired`. That continuity flag is true when the archive actually contains worker-secret-wrapped material and false for pure-Lit or empty exports. It is a warning to preserve the original secret, not an available rewrap operation. A session admin can call `/storage/export-envelopes?resource=responses`; that route packages ciphertext and envelope metadata, omits session KEK material, and skips `/storage/read`.

Manifest version 1 includes `metadataFields: "identity_v1"`. Each entry's
`metadata` preserves `responder`, `uploader`, `uploadAuthority`, `resourceId`,
`hidden`, `groupIds`, and `payloadAccessControl.groupIds` unchanged when present.
These server-authored fields retain ownership, admin correction precedence,
visibility and group restrictions for future recovery tooling. Absent fields
remain absent; older exports without the marker may omit them.

Both export endpoints return one bounded page, with top-level `cursor` and
`listComplete`. Pass `cursor` back as a GET query parameter or POST body field
alongside the same `resource`; signed admin requests also accept the body field.
Cursors bind the session ID, slug, and resource, and malformed or mismatched
cursors return `400`. A page scans at most 100 metadata rows, retains at most
2 MiB of metadata, and emits at most 4 MiB of serialized payload entries. Manifest
`countScope: "page"` makes all counts local to that page. Follow every successful page's cursor and
retain every page to assemble the export; `partial` stays true while another page
or any skipped unreadable record remains. A terminal `listComplete: true` only
means traversal finished: check `partial` and errors before treating the archive
as complete. Concurrent storage changes remain subject to KV listing consistency.

A failed list or metadata read returns `503`, `ok: false`, and
`listComplete: false`, with the manifest marked partial. Already exported entries
remain in that response and its cursor stops before the unread row. Retain those
entries and retry the cursor with bounded backoff; stop and surface persistent
failures instead of treating an unchanged cursor as another successful page.

A single record that cannot fit these JSON-page limits returns `413`, its
`storageRef` when available, and a cursor held before that record. It is not
silently skipped. This includes otherwise valid uploads up to the upload limit;
those records require a streaming export from the backing storage. The JSON
export does not yet provide that streaming recovery path.

Export callers must keep each page and its returned cursor, then request the
next page through the same canonical HTTP route. Authorization is checked for
every page. Encrypted-envelope export is a Session Worker API; there is no bot
command or receipt ZIP delivery.

The encrypted-envelope export is non-mutating and covers encrypted rows only.
Its bounded pages still refuse individual oversized rows. For a complete,
chunked archive and an import route, use the separate **Backup and restore**
actions above. Both formats retain wrapped keys and require the original KEK.

### Recovery key custody

New helper deployments return a newly installed generated KEK once as
`recoveryKey`, with `recoveryKeyFingerprint` and `Cache-Control: no-store`.
Helper, coordinator and sponsored-grant receipts omit the raw key; replays
cannot recover that first display. Preserved bindings are never returned.
The wizard pauses with a masked key, reveal and text-file download controls,
then accepts either **I've saved it** or **Skip, I understand the risk**. Key
material stays in component memory, outside browser storage, drafts and logs.

Operators can enter exactly 64 hex characters in **Advanced: use my own recovery
key**, or generate a key locally. The helper accepts it as `storageEnvelopeKek`,
normalizes it to lowercase before deriving key material, and returns only its
fingerprint. Identity edits keep the in-memory supplied key; a cleared or invalid
field in this mode blocks deployment until corrected or generated-key mode is chosen. Manual Cloudflare setup uses the same input and displays the
fingerprint of the setup key. Regenerate setup values after changing this input.
Existing bindings are preserved during deployment recovery; a changed input does
not rotate them. Replayed replies report `keyPreserved: true` and the installed
key's fingerprint. Before installing a new key, the helper retains its fingerprint
in the deployment's private KV namespace; it never stores the key there. The
dialog asks the operator to keep the private copy matching that fingerprint.
Older deployments without a fingerprint record report preservation without
claiming that a changed supplied key was installed; use signed admin key export
to recover their fingerprint. Keys unlock encrypted data and saved service credentials; store
them privately with the backup. A key alone is not a data backup.

For an existing deployment or a lost first response, the signed admin action
`export-recovery-key` requires `confirm: 'export-recovery-key'` in its signed
payload. It returns `{ ok: true, recoveryKey, fingerprint }` with `no-store`.
Export is available only when `DEFAULT_SESSION_SLUG` pins this Worker to the
requested session; otherwise the deployment operator retains the key. The pin
uses the same slug normalization as routing: `general` normalizes to an empty
slug and therefore never enables recovery-key export on a shared deployment.
The config coordinator permits three exports per session per UTC day and
returns `429` / `recovery_key_export_limit` thereafter. When
`CE_STORAGE_AUDIT_KV` is bound, each export records its time and admin address,
never the key; an audit-write failure refuses to disclose it. Only the current
KEK is exported. Preserve a previous KEK separately while older ciphertext
still needs it. The `recovery_key_export` capability enables **Show recovery
key** in **Backup & restore**, with a confirmation before signing.
In-place key rotation is not supported yet.
If a recovery key leaks, replace the provider API keys saved in the session;
existing data stays readable to anyone holding both the key and a copy of the
stored data.

### Worker-Native Groups

Question Results → Filter → Groups offers separate include/exclude choices for
question creators and responders in Cloudflare sessions. Inclusion matches any
selected Group; exclusion wins. Selections also apply to PolisReport answers,
charts, participants and AI analysis, and to question-results exports. The native
`workerGroupFilter` URL/bookmark state carries the canonical session ID, slug,
Worker origin and Group IDs; it is separate from `sbtFilter`. Registry sessions
retain SBT filters, including in PolisReport, and declared Worker/SBT hybrids
retain their SBT controls.

Filters resolve the authenticated `/groups/members` directory through every page
before displaying a cohort. Signed-out, denied, incomplete and failed reads show
an actionable status and never silently fall back to unfiltered answers. Member
visibility still applies. Membership changes refresh the active filter; focus,
manual refresh and a one-minute refresh also pick up changes from other clients.
Passkey and EVM principals match response addresses; a selected Group containing
historical `telegram` or grant-based `agent` principals currently reports that
those identities cannot yet be matched. Older Workers without the member-directory endpoint need an update.
Clearing Group filters restores the unfiltered cohort while retaining other
selected filters.

Groups are canonical in `sessionCorsWorker`; the agent module's research
buckets are separate profile data, never grant worker access, and do not mirror
Worker group authority. A
Worker-native Group belongs to one exact identity tuple: the validated Worker
origin, normalized canonical slug, and canonical session ID. The client pins
the Worker origin. Worker-canonical nonce/login requests and responses bind the
slug and session ID, the login JWT carries that identity, every participant or
admin Group request supplies the session ID, and every successful Group
response echoes the canonical slug/session-ID pair. Missing, malformed, stale,
or mismatched identity fails closed; the client does not retry against a generic
Worker URL, a slug-only cache, SessionRegistry, SBT discovery, or a global
session scan.

In a `worker_canonical` web session, the expanded Groups section reads and joins
these records directly. The top-level `groupCreationPolicy` is either
`admin_only` or `participants`; missing legacy values fail closed to
`admin_only`. Under `participants`, creating still requires an authenticated
principal with the session's `groups` scope. The Worker ignores caller-selected
identifiers and access modes, generates participant-created IDs, and forces
those groups to open self-join with session visibility. The configured worker
admin retains the signed create, edit, delete, and membership controls under
either policy. The top-level `groupMemberCeiling` (a whole number from 1 to
10,000) is the most members any group may have: a group's own
`memberLimit` may not exceed it, and the coordinator caps every group at the
lower of the two, reading the ceiling from the session config it holds.
Lowering it below a group's current count refuses new joins and removes no one.
A session without the key sets no ceiling: a group then has no cap but a
`memberLimit` of its own (at most 10,000), and `0` takes a stored ceiling away.
A Worker that works this way sets `groupCeilingOptional: true` on every public
config read. An older Worker applies 1,000 to a session without the key and
refuses `0`, so to one of those the site sends 1,000 where a stored ceiling is
cleared. The site has no ceiling of its own: it shows a limit only where a
group or the session's config reports one.
Group discovery is independent: an unsigned `GET /groups/list`
is accepted when the validated session mode declares public stored results
over unencrypted, ungated Cloudflare storage, or when it carries a join link's
`joinGroup` naming a listed group. It returns only listed groups' metadata,
never memberships, member identities, member counts, or unlisted groups.

Each group is listed or unlisted (`listed`, "Show in the group list"). A
listed group shows in every group list the caller may see; an unlisted one
shows only to its members and admins, and in no signed-out discovery. An open
group created with this setting is always listed, since anyone may join it.
`memberVisibility` governs only who sees the member list, no longer whether the
group shows. A group stored without `listed`, open or not, reads as listed only
if its members were visible to the whole session, so groups hidden before stay
hidden until an admin lists them. Private, gated, and encrypted
modes otherwise keep discovery authenticated. This flow never opens the
legacy SBT deployment form and does not request a contract address, chain, RPC,
gas, or burn policy. A
Worker/SBT or Worker/Lit hybrid keeps **Native Worker Groups** as its participant
Group authority and labels the chain-dependent controls separately as
**Advanced on-chain access**. Registry-canonical sessions retain the existing
Soulbound Tokens (SBTs) for Groups experience. Agent-enabled sessions use the session-worker JWT
returned by client login to call `/groups/list`, `/groups/my-memberships`,
`/groups/members`, `/groups/join`, and `/groups/leave` directly. Session Wrapped exchanges that JWT in-process for a shorter member credential,
rechecking the current canonical membership and source token on use. The Admin
page uses the existing signed worker-admin request path for group and member
management. It labels these controls **Native Worker Groups** for Worker-owned
participant Groups. A default registry profile does not expose Worker group
CRUD; when Agent Session Wrapped or its `agentHttp` surface is enabled, Admin
instead labels the same Worker records **Worker/agent access groups** and states
that they are separate from registry Soulbound Tokens (SBTs) for Groups. These routes require the
explicit `groups` scope; successful registry-backed participant login grants
that scope after the default session gate passes, and session configuration may
still disable it explicitly. The legacy `arweave` compatibility scope applies
only to storage routes. Group membership is visible to the worker/operator by
design. This is the same trust domain as worker-enforced gates.

Joins, leaves, and membership reads for different people run side by side in
the session's group coordinator, one at a time per person, so a room joining one
group at once is not served in single file. Group creates, edits, deletes,
backups, and the recovery of a stranded group change still run alone, and no
session config change lands while a group change is committing. A join that
finds the coordinator busy answers `503` with
`Session config coordination is unavailable; retry.` and its `reason`; joining
again is a no-op that finishes an interrupted join, so the website and the MCP
send it again after a short wait. A busy or timed-out join may still have landed;
joining again then succeeds at once, even when the group is full.

Every busy answer with that sentence, from any route, also carries
`retryable: true`, so a client may send a request that is safe to repeat again.
The sentence also covers a coordinator reply that was lost after the work was
done, so only a request whose repeat does no harm should be sent again. `isRetryableBusy` and
`coordinatorRetryDelayMs` in `shared/sessionCoordinatorBusy.mjs` are the shared
rule; they also accept the sentence alone, as Workers before 0.9.10 send it. A
busy nonce request (`503`) is marked `retryable: true` too. A busy sign-in (`/auth/login`)
is marked `retryable: false`, since its nonce may already be spent: signing in
starts again from a new nonce instead.

The website also sends an answer upload that carries a `requestId` again, up to
three more times, when no reply reached it (the connection dropped, or a gateway
answered `502` or `504`). While the Worker answers `503` with
`reason: 'upload_in_progress'` (it is still storing an earlier send, or holds too
many uploads at once), the website keeps asking for about half a minute, then
says the answer is still saving and to press Submit again, which sends the same
`requestId`. A Worker with the `CE_SESSION_COORDINATOR`
binding, which every Worker deployed by the deploy helper or from the template
has, answers a repeat of the same upload with the copy it stored, never a second
row, so an answer it stored is not shown as failed because its reply was lost.

That receipt covers only a `resource: 'responses'` upload from a signed-in
uploader on a Worker with the binding, so the website resends after no reply
only uploads whose `resource` is `responses`. An older or custom Worker without
the binding may still store such a repeat as a second version of the answer; the
worst case is a duplicate, never a lost answer.

Member reads and roster pages use only canonical session-identity keys. Legacy
slug-only or case-folded membership rows are ignored and never migrated during
reads. Roster pagination does not write membership records or indexes, so a
removed member stays absent across page boundaries and retries.

The signed-in user's own `/u/<address>` profile reads
`/groups/my-memberships` and shows only that principal's joined Worker Groups.
A pure Worker profile replaces the on-chain SBT profile section with this
membership list; an explicit Worker/SBT hybrid shows both lists; a
registry-canonical profile remains SBT-only. The client does not infer or expose
another profile's Worker memberships from this self-scoped route.

That single-verifier model is identical for worker-canonical and
registry-canonical sessions: the latter's session-Worker login evaluates the
configured registry/on-chain gates before `/groups/my-memberships` can attest
the principal. A registry session may use Wrapped only with an already usable
or newly attached compatible Worker. A permanently locked workerless session
fails closed because it cannot attach a new `corsWorkerUrl`. After exchange,
Wrapped answer submission is HTTPS/KV and requires no agent-originated EVM
transaction. The member credential expires at the earlier of 24 hours or the
remaining Worker-JWT lifetime. Each request rechecks its source record and
current membership, so revocation does not wait for credential expiry.

Wrapped research batches are serialized by the session coordinator. The first
admission binds the request ID to its exact content, including the original
statement wording and schema. A retry with changed content returns `409`.
Concurrent batches preserve both answer summaries; a busy KV projection returns
retryable `503` with `retryAfterSeconds: 1`. Retry the same request after that
delay. The coordinator retains a partially projected batch across restarts and
completes it before admitting another batch for that principal and vote mode.
Exports include both currently readable question sources, irrespective of the
source selected for new answers. An unavailable source fails the export rather
than silently returning incomplete history. Archived proposals are no longer
readable and their stored research is excluded from these views.

Admin enable/disable uses signed Session Worker configuration and verifies
current same-origin `/capabilities`. Native and helper setup share this code.
Capability v1 retains `enabled`, `origin`, `protocolVersion`, `revision` and
`verifiedAt`; `sessionModeProfile.surfaces.agentHttp` remains the product switch.

Group records and membership rows are stored separately in KV and stamped with
the canonical session ID. A group record has a generated `groupId`, label,
optional description and HTTPS `imageUrl`, join mode, and member visibility; it
may also carry up to 20 unique tags, up to 10 public HTTPS `documentURLs`, a
per-group `memberLimit`, a UTC `joinEndsAt`, and up to 20 normalized EVM
`adminAddresses`; a group saved with a single `adminAddress` reads as a list of
one. A group-specific member limit is enforced inside the Durable
Object in addition to the deployment-wide safety cap. `joinEndsAt` closes
participant self-join, while signed admins retain explicit membership
management. Whoever creates a group is its admin unless the request names
others, and each admin runs the group (see **A group's own admins** below).
The record has no contract address. Image and document URLs are limited to 2,048 characters, must use
HTTPS, and cannot contain URL credentials. The client group creator offers the
same compact URL, clipboard-paste, upload, and preview controls as the SBT
creator. Pasted or selected image files are uploaded through the active session
storage backend before group creation. Public, unencrypted Cloudflare sessions
render their `/storage/read` image URLs anonymously; private Cloudflare sessions
fetch those same URLs with the existing session credential and render a local
blob URL, without putting credentials in group metadata or query parameters.
The worker uses
`CE_WORKER_GROUPS_KV` when present, otherwise `GROUP_KV`, then the storage index KV aliases. D1
and envelope-audit bindings are never group stores, so adding an unrelated
database cannot switch group authority away from existing KV state. Membership
rows are keyed by normalized principals and are not embedded in group objects.
Rows that lack or conflict with the live canonical session ID are not adopted.
When a create request does not supply an ID, the Worker uses server-side
`crypto.randomUUID()` when available and otherwise uses a secure generated
non-address fallback. A newly supplied ID shaped as `0x` plus 40 hexadecimal
characters is rejected at the create boundary before coordinator reservation or
KV writes. This is intentionally create-only compatibility: legacy
address-shaped IDs remain readable and continue to work for gates, joins,
updates, deletes, membership keys, and shared links. Non-address custom IDs
accepted by the existing Admin interface also remain supported; UUID is the
default, not a global format requirement.

Every externally reachable group or membership mutation is serialized by the
`CE_SESSION_COORDINATOR` object named from the exact normalized session slug and
canonical session ID. Its version-3 capacity metadata persists both values and
rejects an identity conflict. On first use, the object becomes ready only from
an explicit fresh-namespace bootstrap proof: automated deployment writes
`workerGroupsBootstrap.version = 2` into the new namespace's session config,
while the standalone Cloudflare template carries the exact operator assertion
`CE_WORKER_GROUPS_BOOTSTRAP=fresh-template-v2`. The config-backed proof also
requires the deployment helper's 64-character lowercase SHA-256 deployment ID
and exact config slug/session ID. Both bootstrap forms scan for pre-existing
slug-keyed Group rows before declaring the namespace fresh. The bootstrap field
is server-managed after initial provisioning: signed config updates may
preserve the identical value but cannot add, change, or remove it. An existing
namespace without that proof, with legacy rows, or with a conflicting identity
is durably marked `legacy_locked` and returns
`503 worker_group_capacity_reconciliation_required`; an eventually consistent
KV scan is never treated as proof that legacy data is empty.

Once ready, the Durable Object is the strongly consistent authority for active
groups, member identities, join mode, join deadline, and group/member capacity,
including each configured per-group member limit. KV is a
readable projection. The object reserves capacity before KV writes, keeps
conservative pending state after ambiguous writes, and changes member markers
from `active` to `removed` exactly once. Membership-gated storage and login
checks consult that durable state rather than KV, so stale KV reads cannot
temporarily restore a removed member or deleted group. Group-list reads overlay
the KV projection with an authoritative coordinator catalog, including current
visibility, join mode, and member count, so a stale pre-delete or
pre-restriction row is not disclosed. Deletion invalidates the group in the
coordinator, tombstones one group row, and removes the bounded group index; it
does not enumerate and rewrite up to 1,000 membership rows in one invocation.
Explicit member removal likewise prunes that principal's index. Missing,
unreachable, non-ready, or identity-conflicting coordination fails closed and
never falls back to direct KV mutation. Read routes require ready coordination
and return `503` when an indexed KV record is unavailable or malformed, or when
coordinator authorization fails mid-read, instead of presenting a false empty
or partial state.

`/groups/my-memberships` derives the complete active membership set from the
Durable Object. KV principal indexes may be repaired or used as lookup hints,
but they cannot prove that the set is empty, and stale positive index or member
rows cannot resurrect coordinator-removed membership. For every membership the
coordinator does report, the Worker requires the exact KV group and member
projection before returning readable metadata. If either required projection
is absent, it returns 503 with reason `worker_group_projection_unavailable`
rather than a false empty or partial result.

An admin-signed `groups/reconcile-empty` action can repair only the narrow case
where a matching coordinator was previously marked `legacy_locked`, the
server-managed fresh-deployment proof is now valid, and the exhaustive scan
finds no current or deleted Group rows. It rechecks the exact slug/session ID
inside the Durable Object transaction and is idempotent once ready. It cannot
adopt or erase existing data. Legacy or same-slug/recreated-session namespaces
that contain rows still need a separate authenticated, resumable migration with
old writers quiesced. Ambiguous KV writes intentionally retain conservative
coordinator reservations; they are not eligible for the empty-state repair.
Whole-group deletion cannot safely fan out through every member principal index
in one invocation, so stale per-principal index pointers remain fail-closed
through the coordinator until a bounded compaction or index-generation
migration reclaims them.

Implemented routes:

- Worker-canonical authenticated `GET` calls require
  `?sessionId=<canonical-id>`; participant `POST` and signed Admin calls require
  the same `sessionId` in their JSON body. Successful responses include
  `sessionSlug` and `sessionId`. A mismatch returns `409` before principal
  resolution, coordinator access, or KV mutation.
- `POST /admin/groups/create`: admin-signed create. Alongside label,
  description, and image, records accept `tags` (maximum 20),
  `documentURLs` (maximum 10 public HTTPS URLs), `memberLimit` (1 to the session's `groupMemberCeiling`, or to 10,000 where it sets none),
  future `joinEndsAt`, `adminAddresses` (or, from an older site, one
  `adminAddress`; with neither, the signer), and `removalAuth` (below). `joinMode` is
  `open`, `one_use`, `group_password` or `admin_add` (see **How people join**
  below); anything else is refused 400 `invalid_join_mode`.
- `POST /admin/groups/update`: admin-signed update for group metadata,
  membership limit/deadline, join mode, member visibility, and `removalAuth`. A
  limit cannot be reduced below the current authoritative member count. Admin
  fields are ignored here; the two routes below change a group's admins.
- `POST /admin/groups/admins/add` / `POST /admin/groups/admins/remove`
  `{ groupId, admin }`: adds or removes one admin and returns the group. Adding
  one already there, or removing one who isn't, changes nothing. A group keeps at
  least one admin (409 `worker_group_last_admin`) and at most 20 (409
  `too_many_group_admins`); an invalid address is 400
  `invalid_group_admin_address`.
- `POST /admin/groups/invites/add` `{ groupId, hashes, expiresAt? }`: adds
  1 to 500 one-use codes to a `one_use` group as their SHA-256 hashes (64 hex);
  the code itself never reaches the Worker. A batch with a hash already stored
  is refused whole, 409 `worker_group_invite_exists`. Returns
  `{ groupId, added, counts }`.
- `POST /admin/groups/invites/list` `{ groupId, cursor?, limit? }`: up to 250
  codes a page, in hash order, each as
  `{ hash, state, createdAt, expiresAt?, usedAt? }` with `state` `unused`,
  `used` or `revoked`, plus `cursor` while more remain and `counts`.
- `POST /admin/groups/invites/revoke` `{ groupId, hashes }` or
  `{ groupId, allUnused: true }`: revokes unused codes; a used code stays used.
  Returns `{ groupId, revoked, counts }`.
- `POST /admin/groups/password/set` `{ groupId, signer }`: sets a
  `group_password` group's password as the address of the key the app derives
  from it. A new signer voids the old password at once; members stay. Returns
  `{ groupId, passwordSet: true, signerSetAt }`. The signer is never returned.
- The code routes answer 409 `worker_group_join_mode_mismatch` unless the group
  is `one_use`, and `password/set` unless it is `group_password`. Admin group
  lists add `passwordSet` and, for `one_use` groups,
  `invites: { unused, used, revoked }`.
- `POST /admin/groups/delete`: admin-signed tombstone. Deletion revokes future `group_gate` and `worker_group` condition checks.
- `POST /admin/groups/add-member` / `POST /admin/groups/remove-member`: admin-signed membership mutation. Remove answers 403 `worker_group_removal_denied` when the group's `removalAuth` is `member_only` or `neither`. The verified authority proof is carried to the session config coordinator, which rechecks it and holds its serialization queue while the separate group coordinator commits. Stale proofs return 409 before any group write. Participant create/join/leave use the same check because their JWT admission depends on the session authorization epoch. Already committed group intents recover within the group coordinator without repeating admission or copying session authority into that object.
- `POST /admin/groups/reconcile-empty`: admin-signed, idempotent repair for a
  matching `legacy_locked` coordinator only when the server-managed bootstrap
  proof and an exhaustive zero-row scan both succeed.
- `POST /admin/groups/list` and `POST /admin/groups/list-members`: admin-signed
  group/member views. Member rows are cursor-paginated at no more than 250 per
  request; the response returns `nextCursor`, and Admin exposes an explicitly
  signed **Load more** action rather than exceeding the Worker KV operation
  budget.
- `GET /groups/list`: anonymous discovery is allowed when the validated
  Worker-canonical profile declares `public_full_if_storage_public` over
  unencrypted Cloudflare storage with `gate: "none"` and no access conditions.
  On any other session it is allowed only with one `joinGroup=<groupId>` naming
  a listed group, as a join link does; the response is then the listed groups,
  less each group's admins. A link to an unlisted or unknown group gets
  the same 403 `worker_group_discovery_not_public` as any other request. It
  returns only redacted, listed group metadata. The request must
  include the exact session slug header and canonical session ID. With a Worker
  credential, `GET` remains the authenticated member route and additionally
  returns the listed groups plus the caller's own unlisted ones. Authenticated participant and
  Admin lists include the coordinator's current `memberCount` only after the
  caller passes that group's visibility check; unsigned discovery never
  includes it. Authenticated `POST` remains supported. `groupCreationPolicy`
  does not affect discovery.
- `GET|POST /groups/my-memberships`: authenticated self view. A principal can
  always see its own memberships. The complete set comes from the Durable
  Object, while KV supplies the required readable projection. Each row includes
  the active `memberCount` for that group without exposing the other principals.
- `GET|POST /groups/members`: authenticated, cursor-paginated member identity
  view. `memberVisibility: "session"` allows any authenticated session
  principal; `"members"` requires an active membership in that Group; and
  `"admin_only"` remains available only through the signed Admin member-list
  route. The response includes the authoritative count and redacted principals
  but never KV keys or mutation-actor fields. A page of at most 250 members is
  one KV list: each member's record carries what the list shows as KV
  metadata, and a record stored before that is read on its own. The response
  also has `version`, which changes whenever someone joins, leaves or is
  removed, and is left out for two minutes after such a change, while the
  listed records may trail it. A reader that holds the whole list sends that as `known` with its
  first page; when it still matches, and the reader may still see the list,
  the reply is `unchanged: true` with no members. The site's Results filter
  keeps each list it has read and refreshes it this way.
- `POST /groups/create`: authenticated participant create, available only when
  `groupCreationPolicy: "participants"`. The Worker generates the group ID and
  forces `joinMode: "open"` plus `memberVisibility: "session"`. It accepts the
  safe metadata and limit/deadline fields above and `removalAuth`. The
  authenticated principal is always an admin, with any other `adminAddresses`
  the request names, up to 20 in all.
- `POST /groups/join` `{ sessionId, groupId, secret?, proof? }`: authenticated
  self-join, as **How people join** below describes, before `joinEndsAt` and
  while the group's `memberLimit` and the session's `groupMemberCeiling` have
  room. Join returns the coordinator's post-mutation
  `memberCount` with the joined group so the client can reconcile that card
  without reloading the collection.
- `POST /groups/leave`: authenticated self-removal from a current membership,
  when the group's `removalAuth` is `both` or `member_only`; otherwise 403
  `worker_group_leave_denied`. Leaving a group you aren't in, or one that
  doesn't exist, answers 404 `worker_group_member_not_found` either way.
  The Worker derives the principal from the bearer credential and ignores any
  caller-supplied principal, so a participant cannot remove another member. A
  session-visible leave returns the retained group and post-mutation count;
  restricted leave for `members` or `admin_only` visibility omits both group
  metadata and count once the caller is no longer permitted to see them.

**How people join.** A group's id never admits anyone; its `joinMode` does.
`open` admits any signed-in session principal. `one_use` admits whoever brings
an unused, unexpired code (`secret`, 32 hex characters in any case), and spends
it in the same Durable Object transaction that takes the seat, so two people
holding one code can never both get in; a join that then fails gives the code
back. `group_password` admits whoever brings `proof`, an EIP-191 signature of
`ContextEngine.WorkerGroup.Join:1\nsession:<sessionId>\ngroup:<groupId>\naddress:<address>`,
where `<address>` is the joiner's own lowercase address, by the key the app
derives from the password (see `shared/workerGroupJoin.mjs`). The Worker
compares its signer with the stored one and never sees the password. A `group_password` group with no password set
admits no one. Changing a group's `joinMode` voids its password and revokes its
unused codes, so switching back needs a new password or new codes. `admin_add` admits no one by joining. A member joining again
succeeds without a code being checked or spent. Codes and proofs are never
stored, logged or returned, and never enter a pending intent or KV.

Every join refused before a valid code or password gets the same answer, 403
`worker_group_join_refused`: an unknown group, an unlisted or non-open group
without a valid code or password, a wrong, spent, revoked or expired code, a
signature for another session, group or address, and `admin_add`. Only after a valid code or password, or on an `open` group, does a join
learn that the group is full (409 `worker_group_member_cap_exceeded`) or
closed (403 `worker_group_join_ended`); either way the code stays unused.
Wrong codes and passwords are not counted or limited: a right code or password
always gets in, however many wrong tries came before it from anyone, so no one
can shut a group by guessing. The secret's strength is the protection. A code
is 128 random bits. A guesser with many throwaway accounts is held back only by
how fast the session's group coordinator answers joins, at most about 1,000 a
second, and every try is a billed request. At that rate a generated
three-word password (2,048³, about 8.6 billion) takes about 50 days on average,
while a short or common hand-typed password can fall within hours. Codes travel in session backups with their groups, so a spent
code stays spent after a restore, and a code revoked while a join that spent it
is still settling comes back revoked if that join fails. Backups also carry a
password group's signer, from which the password could be guessed offline, so
keep them as private as the session's keys. Every public config
read sets `groupJoinChoices: true`; older Workers lack it and refuse these modes.

**A group's own admins.** Each of a group's admins may sign that group's admin
routes as a session admin would: `update`, `delete`, `add-member`,
`remove-member`, `list-members`, `invites/*`, `password/set` and
`admins/add`/`admins/remove`. `groups/list` shows them only the groups they
run, and refuses someone who runs none. Creating groups and `reconcile-empty`
stay with the session's admins. The group's coordinator checks the signer
against the group's saved admins inside the same serialized write, so a removed
admin's request already in flight is refused. A group that doesn't exist and one
the signer doesn't run are refused alike, 403 `worker_group_admin_required`,
which the abuse summary counts as a failed admin sign-in; a group admin's other
refusals, such as a removal the group's setting forbids, aren't counted. A group
admin's changes reach the coordinators on paths of their own
(`/session-config/worker-groups/mutate-as-group-admin`, then
`/worker-groups/mutate-as-group-admin`). While a deploy rolls out, old and new
code can briefly run side by side, and a coordinator still on older code answers
those paths 404 rather than make the change as a session admin's. A details
save keeps the admins the coordinator holds, even if the KV copy of the record
it starts from is behind them. In the participant `GET /groups/list`, an
unlisted group also shows to the admins its record names. Admins are equals: any
of them can add or remove the others, and themselves while another remains. A
group saved with one `adminAddress` keeps that admin, who can add more; the
first change saves the list. Every public config read sets `groupAdmins: true`;
on an older Worker a group's recorded admin has no powers. On-chain (SBT) groups
keep their one contract admin.

**Who can remove members.** Each group's `removalAuth` says who can end a
membership, like an SBT's burn auth: `both` (the default) lets the member leave
and admins remove them, `admin_only` lets only admins remove them,
`member_only` lets only the member leave, and `neither` lets no one. The
setting is checked once the membership is found, so someone who isn't a member
gets 404 `worker_group_member_not_found` whatever it is. A refused leave or
removal leaves the membership as it was, and deleting the group still works.
Another value answers 400 `invalid_removal_auth`. Every group the Worker
returns reports `removalAuth`, in the public listing, member and Admin lists,
memberships, and mutation results. A group stored before the setting existed
reports and works as `both`, and a Worker deployed before it omits the field,
which means the same. The group coordinator checks the setting before it
records a removal, so a removal it accepted still completes on a retry after an
admin changes the setting.

The client presents a selected Worker Group with the same high-level detail
hierarchy as an on-chain SBT where the concepts apply: **Stats**, **Actions**,
and **More**. Worker-native terms remain explicit. Stats show the member limit
and a live join-deadline countdown (or an infinity icon/no deadline). The
current member count comes from an authenticated permission-visible group list,
self-membership, or authorized member-list response. When the configured
visibility permits it, a user icon opens the same style of member browser used
for on-chain SBT holders.
Actions use Join/Leave rather than Mint/Burn; Leave shows only when the
group's `removalAuth` lets members leave, and Stats say who can remove members.
More renders the group's
validated public document references and tags. Contract address, network, gas,
transaction, and burn controls are never synthesized for a Worker-native
group.

Worker-canonical web sessions also support auto-joining an open, session-visible
Group through `/session/<slug>?joinGroup=<groupId>`. **Copy auto-join link** on
the expanded Group detail page builds this session link from the actual Group
ID and includes the validated public `worker` origin so fresh browsers can
discover the session. The link can also carry `mode=interview` or
`mode=groupRecording`, such as `/session/<slug>?mode=groupRecording&joinGroup=<groupId>`.
While that voice dialog is open the notice shows inside it, and a join that
finishes during a recording leaves the recording running.
Ordinary Group and back-to-list links preserve this public
Worker origin too, so expanded pages can verify the session in a fresh tab.
Older Group links without `worker` recover an unambiguous, previously cached
Worker origin for that exact session and verify its identity again before
rendering. Cloudflare Group pages use Group loading states, never SBT block-scan
progress. A named Group with no discoverable session shows an unavailable state
instead of the on-chain list; a browser that has never opened the session needs
the full shared link. Cached hints never override an explicit Worker URL or an
exact configured registry session.
The ordinary Group link still opens its details without joining. The
auto-join link contains no credential and is shareable by anyone who can see
the Group; it is a convenience for open joining, not proof of event attendance
or a restricted invitation.

To separate an event cohort, create an open Group named for the event, choose
session member visibility, and distribute its auto-join link to participants.
Visitors using ordinary session URLs are not automatically added. The EDDY event
entry `/session/eddy26` is an explicit exception: the bare URL redirects to the
pinned Worker with `joinGroup=eddy-2026&mode=interview`. Existing query parameters,
hashes (including AI prefill), and subroutes bypass that redirect. Joining still
requires sign-in; closing the interview or opening results does not relaunch it.
The invitation notice displays the Group name before sign-in using the
exact session-bound discovery endpoint with the link's Group, which on a private
session lists what that Group's members see; it falls back to the Group ID when
that lookup fails, as on an older Worker. The compact notice reads “Group name: Will be
joined upon sign-in” with **Cancel**; sign-in uses the existing page login
control. Visitors
who follow the auto-join link sign in first; the client then calls the existing
`/groups/join` endpoint automatically. The app remembers one pending invitation
in tab-scoped session storage for up to 24 hours, including across navigation
and refresh before sign-in. It retains the original session and Worker identity,
so signing in elsewhere joins the intended group. This works even with the
Groups section collapsed and records native Worker
membership rather than minting an on-chain SBT. Existing members are recognized
without another join request or a success banner. A new join confirmation disappears
after ten seconds and does not return on reload. Completed join and cancellation
notices also have a Dismiss button to hide them immediately. Worker capacity, deadlines, and authorization
remain authoritative; failures expose an explicit Retry action. Success or
cancellation clears the saved invitation and removes its matching `joinGroup`
parameter without disturbing other URL parameters. Account changes invalidate
pending authentication; failures retain the invitation for explicit retry.
Cancel is remembered in this browser for the account, Worker/session, and Group,
with no expiry. Following the same link again (including the bare EDDY entry)
shows an explicit **Join** action instead of joining automatically; the interview
redirect still works. An explicit Join in the notice or on the Group page, or
ticking the Group in Interview review's **Groups** section, clears that
preference. While the interview dialog is open on that section, it lists a
link's Group still waiting for sign-in, ticked, and the notice stands aside;
unticking cancels as the notice's **Cancel** does, even while sign-in is reading
the groups. Joining at sign-in and its outcome show in the notice as usual. Cancellation never leaves an existing
membership. Before sign-in the cancellation is stored for the signed-out visitor;
when that invitation’s visitor signs in, it is assigned to that account.
A changed canonical session identity does not inherit another session's choice.
A link's one-use code or group password is kept with the pending invitation in
the tab's session storage, never in the address, and is dropped when the join
succeeds, is refused or cancelled, or after 24 hours. Browser storage
restrictions can limit persistence to the current page.

Native Group membership is separate from the existing on-chain SBT results
filters. Auto-joining records the cohort membership, but does not itself filter
the question set, response statistics, or generated analysis by that cohort.

A group created through the API without these fields is `admin_add` and
`admin_only`. The app's forms start on `open` and `session`, so anyone who can
see the session can join: everyone on a public session, participants on a
private one. `members` lets members see the
group metadata and member identities, while `session` lets any authenticated
session principal see both. Self-membership visibility is always allowed, but
does not grant an `admin_only` identity list. Anonymous discovery never returns
member identities or counts. `passkey_account` and `evm_address` principals use
normalized EVM addresses, and `agent` uses the grant id. Agent HTTP requests use a scoped session-bound credential and the derived
managed account address. Historical explicit
`telegram` principals remain readable with their original case-sensitive
principal IDs and storage keys; obsolete implicit transport scope hints no
longer select a principal. Malformed principals fail closed.

Don't use an open group as an access rule, because anyone who can sign in can
join it. A `group_allowlist`, group gate or `worker_group` condition needs an
`admin_add` group, or a group joined by one-use code or group password, whose
code or password is the invitation. Choosing **Admin adds members** in the app's forms also moves
the member list back to admins.

Upload policy `group_allowlist` may be supplied on Cloudflare storage uploads with `groupId`/`groupIds`; the uploader must be a member before payload bytes are persisted. Existing SBT upload behavior is unchanged.

### Private sessions

A session whose access rule (`payloadAccessControl.accessConditions`) has a
`worker_group` condition (`{ "kind": "worker_group", "groupIds": [...] }`, one
to twenty stored group ids) is private. Such a rule must be any-of (`match:
"any"`) and include `{ "kind": "worker_role", "role": "admin" }`, so admins are
never locked out. Its questions, context and results show
only to its admins, to signed-in members of a named group, and to anyone whose
request carries a read invite for one, signed in or not. Each request reads the
rule and the groups afresh, so adding a group signs no one out and removing a
group, a member or a password refuses on the next request.

- **Read invite.** A group password's derived key signs
  `ContextEngine.WorkerGroup.Read:1`, `session:<sessionId>` and `group:<groupId>`
  on three lines (EIP-191). The request sends
  `X-CE-Group-Invite: <groupId>:<signature>`. The Worker recovers the signer and
  asks the group's coordinator whether it is that `group_password` group's
  current signer. A read spends nothing and cannot be used to join. A one-use
  code makes no read invite: its holder joins first.
  When a signed-out visitor opens a password link, the session page uses the
  session ID from the first lookup to make the proof. It requests the session
  again from the same Worker with that proof, without reloading the page.
  Reading the session does not sign the visitor in or join the group.
- **Who is refused, and how.** The shell, for `GET /session-config`: `ok`,
  `sessionSlug`, `privateSession` (`invite_required` or `invite_invalid`),
  `signedIn` (whether a bearer sent with the request counted, so a client whose
  sign-in an admin's change ended knows to sign in again) and a
  `config` cut to what signing in and joining need (`slug`, `sessionId`,
  `sessionIdHex`, `configRevision`, `authzEpoch`, `corsWorkerUrl`,
  `allowOrigins`, `appearance`, `sessionModeProfile`, `storageProfile`,
  `workerAuthority` and the Worker support fields), never the name, the
  description, the context or the instructions. Elsewhere 403
  `private_session_invite_required` (no invite) or
  `private_session_invite_invalid` (an invite that no longer holds), and 503
  `private_session_unavailable` with `retryable: true` when the groups can't be
  read. An invite that doesn't hold is ignored for someone the rule admits
  without it. `/session-config` reads an optional bearer, so members see the
  whole config; it answers with `Vary: Origin, X-Session-Slug, Authorization,
  X-CE-Group-Invite`.
- **Routes.** Signed out: the session config, `/llms.txt`,
  `/resource-presence`, `/interview/starter`, the interview catalog, the
  Session Agent, `/ai`, `/transcribe`, `/realtime/call`, `/groups/list`, the
  results routes and storage reads. The session config, `/llms.txt`,
  `/resource-presence`, `/interview/starter` and `/realtime/call` also read an
  optional bearer, so a member who has no invite to send passes; a bearer that
  doesn't hold counts as signed out. Signed in: every route except storage
  reads and uploads (which apply the rule to each request themselves),
  `/groups/my-memberships`, `/groups/join` and `/groups/leave`, so anyone
  signed in can still join a group by its id, and `/session-agent/opt-out`,
  `/session-agent/attribution` and `/storage/draft-text/delete`, which stay
  each person's own after they lose access. Agent HTTP holds agent, participant and
  wrapped credentials to the rule by their account. Open to all: CORS
  preflights, `/capabilities`, sign-in, signed-out feedback (a note to the
  admins), sponsored deploy codes, agent descriptors and `session-meta`
  (ids and flags only).
- **Group list.** Signed out, a private session's `/groups/list` needs a read
  invite for the one group `joinGroup` names, and lists that group alone,
  listed or not, without its admin. Signed in, it lists as usual to those the
  rule admits and refuses everyone else; a client joining from an invite link
  joins by the link's group id rather than looking the group up first.
- **Interview catalog.** An AI fetching a catalog link sends no header, so a
  private session's catalog opens only with a ticket from a signed-in member.
- **Results.** A signed-out invite holder sees results as members do. Where the
  results setting shows members every answer (`session_member_full`), that
  includes each answer with its writer's address, so anyone holding a
  forwarded invite link reads every answer and who wrote it, until the group's
  password changes. Where members see only their own answers, an invite reads
  none. Results admins outside the named groups are refused like anyone else.
- **Groups to use.** Use groups joined by group password for invite links.
  Membership of an open group the rule names would admit anyone who joins it,
  and a listed group's name shows to anyone signed in.

Every part of a session follows its one rule for now. Each part's check reads
its rule in one place (`resolvePrivateSessionPartRule` in
`privateSessionAccess.js`), so a part with its own rule later changes that
function and nothing else.

## Required bindings

KV:

- `GROUP_KV`
- `CE_STORAGE_INDEX_KV` (or `STORAGE_INDEX_KV` / `STORAGE_KV`) for all Cloudflare payload storage, unless `CE_STORAGE_IN_GROUP_KV=1` keeps it in `GROUP_KV`. It holds authoritative R2 per-item authorization metadata and the KV-only payload fallback. R2 uploads require both `get` and `put`, and R2 reads never fall back to custom object metadata. The deploy helper aliases the same newly created namespace as `GROUP_KV` and `CE_STORAGE_INDEX_KV` for Cloudflare-backed sessions.
- `CE_STORAGE_AUDIT_KV` (optional) for worker-envelope key-release audit events. If omitted, the worker uses the storage index KV for audit rows.
- `CE_WORKER_GROUPS_KV` (optional) for worker-native group records and membership rows. If omitted, the worker uses `GROUP_KV`, then the storage index KV aliases. Membership rows remain separate from group records. D1-only configuration is not a group store and fails as unconfigured.

Workers AI:

- `AI` lets a session's Session Agent answer on Cloudflare's open models
  instead of the session's AI provider. Deploys add it to every Session
  Worker; it costs nothing until a session turns that on, and then Cloudflare
  bills the account that hosts the Worker (10,000 Neurons a day free, then
  Workers Paid pricing). A Worker deployed before this release has no `AI`
  binding until it is redeployed.

R2 / Durable Objects:

- `CE_STORAGE_R2` (or `STORAGE_R2` / `R2_BUCKET`) for preferred Cloudflare payload blobs. One-click deploys bind this only when the request supplies an existing R2 bucket name.
- `CE_SESSION_COORDINATOR` binds the SQLite-backed `SessionWriteCoordinator`
  class for direct/sponsored deploy idempotency, one-shot sponsored faucet
  receipts, atomic wrapped session-key selection, and versioned public session
  config mutation. It is also the required cross-isolate authority for Worker
  Group mutation ordering and capacity, auth nonce issue/consume, and nonce,
  authenticated, anonymous, and faucet route counters. One-click deploy metadata installs migration tag
  `ce-session-write-coordinator-v1`; a repeated upload retries without
  reapplying an already-installed migration. Coordinator state contains only
  credential-redacted deploy/faucet records, normalized public session config,
  revisions, wrapped session-key records, short-lived random nonces, and numeric
  counter windows, plus Worker Group ids, occupancy counts, and hashed member
  reservation tokens, plus response upload digests and storage references. Auth object names are derived from SHA-256 identity digests;
  their stored records omit slugs, wallet/anonymous identifiers, and route
  names. It never stores deployment
  credentials, raw session keys, deployment KEKs, raw DEKs, request bodies,
  worker bundle bytes, or ordinary session payload blobs. The binding serializes
  first-use key selection with signed Admin config mutations. Once its authority
  record exists, that record is canonical and KV is its readable projection;
  manual KV edits are not imported and may be overwritten by the next
  coordinated write. Use signed Admin routes for runtime config changes. The
  deploy helper may seed a new isolated KV namespace before the Worker can run
  and before coordinator authority exists, but it does not whole-replace a
  compatible live config during resume. Authenticated response uploads with a
  nonempty `requestId` of at most 200 characters use per-participant receipts.
  Once the payload and index are written and the receipt settles, sending that
  request id with identical plaintext bytes returns the original `id` and
  `storageRef` with `replayed: true`, without writing again. A replay also ensures
  analysis was queued; a durable enqueue receipt prevents duplicate jobs, including
  after a lost settlement reply or after the first job finished.
  Different content under a settled or retained expired-pending request id returns
  `409 upload_request_conflict`.
  Payload validation, encryption and serialized KV size checks finish before
  reserving a receipt, so deterministic failures do not hold a retry lease.
  Browser upload operations are scoped to the current account and session.
  Switching either clears their retry state in the pile; a late receipt from
  the previous account cannot populate the next account's saved answers.
  An active reservation returns retryable `503 upload_in_progress` for 120 seconds;
  an expired reservation resumes with a new attempt ID and the original metadata
  timestamp. Pending targets are retained for seven days from the first
  reservation. A superseded attempt may still be writing, so a retry never writes
  an earlier attempt's storage ID: it adopts an earlier target whose index entry
  is already published, without writing, or else writes its own storage ID.
  On a session that keeps its answers in its coordinator (`answerStore:
  'coordinator-v1'`), an attempt whose call to the answer store got no answer
  (`503 answer_store_unavailable`) gives its lease up, so the retry runs at once.
  That retry keeps the attempt's storage ID: it adopts the row if the write did
  land, and otherwise writes it again, and the store holds one row for an ID, so a
  write that lands late cannot make a second. With an R2 bucket the payload is
  written apart from its row, and the lease is kept. An answer the store refuses
  as too large (`413`) gives its request id back, since nothing was stored.
  Settlement accepts only the current or an earlier target. A superseded attempt
  that publishes late asks the coordinator to withdraw its target, then deletes
  its own index entry and payload; the coordinator refuses once a retry has
  adopted that target. An attempt interrupted before publishing leaves an
  unlisted payload behind.
  Receipts retain HMACs of request IDs and payload digests, derived from
  `TOKEN_HMAC_SECRET`. Settled references remain for seven days from settlement.
  Pending and settled receipts together have a maximum of 2,000 per participant
  and session; cleanup evicts the oldest inactive receipts and never an active
  lease. Full active capacity returns a retryable response. Coordinator alarms
  remove expired receipts even without another write. Every reservation requires a
  valid storage ID and creation timestamp; a missing target returns 400 without
  creating a receipt. An execute reply missing either field fails closed before
  storage writes.
  The client retains one submit operation across failed or partial attempts and
  includes the question id and per-question revision in each receipt key.
  Within that operation, an unchanged survey container keeps its receipt key
  even after acknowledgement, so retrying a failed question does not store
  another identical container. Changed container bytes advance its revision.
  Payload digests stay in client memory and are not embedded in request IDs. It preserves
  timestamps and prepared encrypted ratings while the input is unchanged; edits
  receive a new key. Successful completion or an account/session change clears
  that in-memory operation. MCP assigns one operation to each answer tool call.
  A failed coordinator call returns retryable `503`. Deployments without the
  binding, uploads without a bounded request id, and other resources retain
  at-least-once semantics. There is no key-rotation state machine.
  Every route that admits work using current session config requires this
  binding, including public, ungated storage reads/lists, interview catalogs,
  and result artifacts. `GET /session-config` remains a public KV projection;
  its availability does not prove that content routes are ready. Missing or
  unavailable coordination returns `503` with no stale-config fallback.
  First-use legacy records that cannot be safely normalized instead return
  `503` with `Stored legacy session config requires operator migration before
  use.` Repeating the request cannot repair such a record. See
  [legacy config preflight](publication-upgrade.md#legacy-config-preflight).
- `CE_WORKER_GROUP_COORDINATOR` optionally binds an independently migrated
  `WorkerGroupWriteCoordinator` namespace. When present, Worker Group routes
  use it while authorization, deployment, and session-key coordination remain
  on `CE_SESSION_COORDINATOR`. Deployments without it retain the
  single-coordinator behavior.

Vars:

- `TOKEN_HMAC_SECRET` (HMAC secret for session tokens; automated deployment
  generates an independent 256-bit Web Crypto value and never derives it from
  the Cloudflare credential or another runtime secret.)
- `CE_STORAGE_ENVELOPE_KEK` (required Worker secret for every Session Worker.
  It protects the canonical session-secret KV record and, when selected, the
  worker-envelope payload key hierarchy. Automated deployment generates a
  separate 256-bit Web Crypto value; manual deployments must set one.)
- `CE_STORAGE_ENVELOPE_PREVIOUS_KEK` (temporary break-glass decrypt fallback
  for both session-secret records and worker-envelope payloads after a mistaken
  deployment-secret replacement; restore the original current KEK, verify
  access, then remove the fallback)
- `BOOTSTRAP_ADMIN_ADDRESS` (public admin address allowed to write the first
  session config; see [Auth flow](#auth-flow-siwe-style))
- `CE_WORKER_GROUP_MAX_GROUPS_PER_SESSION` (optional; defaults to `100`)
- `CE_WORKER_GROUPS_BOOTSTRAP` (manual fresh-namespace assertion for the
  standalone Cloudflare template; keep the packaged
  `fresh-template-v2` value only when `GROUP_KV` is newly provisioned, and
  remove it when attaching pre-existing Group data)
- `CE_STORAGE_IN_GROUP_KV` (optional; set to `1` to keep Cloudflare payloads in
  `GROUP_KV` when no storage index is bound. The standalone Cloudflare template
  sets it. Without it or an index, Cloudflare storage routes return `501`)
- `DEFAULT_SESSION_SLUG` (optional; canonical)
- `DEFAULT_GROUP_SLUG` (optional; legacy alias still read for compatibility)
- `DEPLOY_HELPER_ENABLED` (optional; on when unset. `0` turns off the embedded deploy endpoints and sponsored deploy grants)
- `CE_OPENAI_TRANSCRIBE_URL` (optional; defaults to `https://api.openai.com/v1/audio/transcriptions`)
- `LIT_ACCOUNT_API_KEY` or `LIT_USAGE_API_KEY` (optional; used for worker-mediated Lit Chipotle execution when no per-session Lit account or usage key has been stored yet, or when a sponsor intentionally runs a shared-account model)
- `LIT_API_BASE` (optional; defaults to `https://api2.chipotle.litprotocol.com`; production requests are restricted to the approved Chipotle API host)
- `LIT_CHIPOTLE_ALLOW_LOCAL_API_BASE` (optional; dev/test only, allows `LIT_API_BASE` to target localhost/loopback Chipotle stubs over `http` or `https`)

For local `wrangler dev` placeholders, see `workers/sessionCorsWorker/.dev.vars.example`. Keep real `.dev.vars` files untracked.

Runtime:

- Coordinated deployment responses and retries preserve the verified
  `agentSessionWrapped` capability, public health proof and resource IDs while
  excluding deployment credentials from saved receipts.
- Enable `nodejs_compat` and `global_fetch_strictly_public` when deploying from
  the dashboard. The latter routes calls to sibling Workers through their public
  endpoint; without it, public Worker capability checks on the same account
  can fail with Cloudflare error 1042. The native template and API deployment
  metadata include both flags. Existing deployments need these settings applied
  on redeployment; updating source alone does not change a running Worker.
- Deploy a bundle, not raw source. The source imports shared modules and the npm
  packages `ethers` and `arweave`; the release bundle and `npm run worker:bundle`
  already include them.

## KV data layout

- `session:{slug}:config` JSON. This example uses the `fast_cheap_cloudflare`
  preset, which is the access baseline for non-public Cloudflare sessions. A new
  `/new` draft instead starts with `"preset": "custom"`, the
  `fast_cheap_cloudflare` preset's `role_gate` payload access with
  `encryption: "none"`, and
  `"visibility": "session_member_full"`, so every signed-in member reads the
  results:

  ```json
  {
    "slug": "test-72",
    "authzEpoch": 1,
    "sessionId": "0x0123456789abcdef0123456789abcdef",
    "configRevision": "6f0c2c84-f28b-4fa7-baba-d035f9767967",
    "sessionName": "Example session",
    "sessionInfo": "Worker-canonical example",
    "sessionContext": {
      "title": "Context",
      "paragraphs": ["Optional public background shown as a plain-text Context section."],
      "links": [{ "label": "Official source", "url": "https://example.org/session" }]
    },
    "adminAddress": "0x0000000000000000000000000000000000000001",
    "corsWorkerUrl": "https://test-72-a1b2c3d4e5f6.example.workers.dev",
    "allowOrigins": ["https://app.example"],
    "sessionModeProfile": {
      "profileVersion": 1,
      "preset": "fast_cheap_cloudflare",
      "storage": {
        "backend": "cloudflare",
        "payloadAccessControl": {
          "gate": "role_gate",
          "encryption": "worker_envelope",
          "accessConditions": {
            "match": "any",
            "conditions": [
              { "kind": "worker_role", "role": "admin" },
              { "kind": "agent_grant_scope", "scope": "storage" }
            ]
          }
        }
      },
      "authority": { "mode": "worker_canonical" },
      "evm": { "registryChainId": null },
      "identity": { "default": "passkey", "enabled": ["passkey"] },
      "authorization": { "mechanisms": ["worker_roles"] },
      "encryption": {
        "mode": "worker_envelope",
        "keyProvider": "worker_secret"
      },
      "surfaces": {
        "web": true,
        "telegram": false,
        "miniApp": false,
        "agentHttp": false,
        "mcp": false,
        "ceCc": false
      },
      "results": {
        "visibility": "participant_aggregate",
        "exposure": {
          "aggregateResultsEnabled": true,
          "anonymizedGroupsEnabled": false,
          "minGroupSize": 2
        }
      },
      "export": { "scope": "admin_raw" }
    },
    "workerAuthority": {
      "version": 1,
      "participantScopes": ["ai", "transcribe", "storage", "groups", "fetch"],
      "anonymousScopes": []
    },
    "resultsAnalysis": {
      "version": 1,
      "generationMode": "manual",
      "views": { "circles": true, "breakdown": true, "riskMatrix": true },
      "autoAfter": { "threshold": 10, "unit": "distinctParticipants" },
      "inputScope": "submitted",
      "publication": "latest_success_visible"
    },
    "storageProfile": {
      "backend": "cloudflare",
      "resources": {
        "docsContext": "active",
        "questions": "active",
        "surveys": "active",
        "responses": "active"
      },
      "payloadAccessControl": {
        "gate": "role_gate",
        "encryption": "worker_envelope",
        "accessConditions": {
          "match": "any",
          "conditions": [
            { "kind": "worker_role", "role": "admin" },
            { "kind": "agent_grant_scope", "scope": "storage" }
          ]
        }
      }
    },
    "ai": { "models": { "fast": { "provider": "openai", "model": "gpt-6.1-terra" } } },
    "limits": { "perWalletPerDay": 1000, "perAnonymousIpPerDay": 0 }
  }
  ```

  Self-encrypted response fields in worker-canonical sessions without a registry
  chain resolve their EIP-712 chain domain from the signing provider. That domain
  is retained in the envelope's authenticated metadata and reused for decryption
  when the session has no chain. This does not add a registry or transaction
  requirement, and it does not change session storage encryption settings.

  `sessionContext` is optional public presentation metadata. The client renders
  its `title`, `paragraphs`, and HTTPS `links` as React text and anchors; it is
  not executable HTML and must not contain secrets.
  For `"backend": "cloudflare"`, new `/new` configs default canonical CE payload
  resources (`docsContext`, `questions`, `surveys`, `responses`, media, and
  generated artifacts) to `"active"` unless a draft explicitly stages a resource.
  - `workerAuthority.version: 1` is required for worker-canonical login and
    anonymous scope evaluation. Session existence is the presence of this
    persisted canonical config; it does not require a registry record.
  - `workerAuthority.anonymousScopes` is the worker-canonical public-access
    switch. Adding `ai` and/or `transcribe` allows those routes to use the
    worker-managed provider credentials without login; omitting a scope returns
    a worker-authority-specific `403`. The public `demo-sh` fixture enables
    `storage`, `ai`, and `transcribe` only.
  - `registryAddress`, chain/RPC, `blockLimits`, contract, Hats, and faucet
    fields remain supported for legacy/decentralized or explicitly chain-backed
    profiles, but the default worker-canonical config omits them.
  - Worker KV config is normalized on read/write:
    - `authzEpoch` is server-managed. New deployments start at `1`; effective
      signed `set-config` authority changes increment it; content-only, rejected
      and idempotent writes do not. Every effective write still increments the
      coordinator config revision. Callers cannot set it directly.
    - `allowOrigins` accepts legacy comma/newline-delimited strings but is stored/read as a trimmed array. New config mutations reject `*` and wildcard hosts because runtime CORS matching requires exact origins.
    - saving an empty `allowOrigins` list is intentional and means "open CORS" for that session (no allowlist). The `/new` native verification path refuses an empty list for new or attached Workers so clearing the field cannot accidentally publish an unrestricted CORS policy.
    - Session routes' answers carry `Access-Control-Max-Age: 600`, so a browser checks an origin before a request at most every ten minutes. The Worker still refuses a request from an origin the list leaves out (`403 Origin not allowed.`), so a removed origin cannot act while its check is cached.
    - `limits.perWalletPerDay` is the authenticated per-wallet daily route budget, counted separately for each kind of route; every signed-in storage call (saving an answer, listing or reading) shares one count.
    - `limits.aiPerWalletPerDay`, when a positive whole number, is how many signed-in AI calls one address may make in 24 hours: the `/ai` route, Session Agent questions and Agent HTTP's AI, counted together. A call is counted only once nothing else will refuse it, so a disallowed model, a Session Agent question its asker may not put, or an Agent HTTP call turned away while two others run costs nothing. It bounds AI spend without touching answer saves or reads. Empty or `0` leaves AI calls on `limits.perWalletPerDay`. Signed-out AI calls (when the session lets visitors use AI) are bounded by `limits.perAnonymousIpPerDay` instead, and transcription stays on the general limit, since it is part of answering by voice. Admins set it under AI on the session's settings page, which shows the field only when the Worker's capabilities list `ai_daily_limit_v1` and sends it alone through `/admin/set-limits`: that merges it into the stored limits and, unlike a `limits` change through `/admin/set-config`, signs no one out. `/new` has no field for it; when it saves the session's config it reads the stored limit and sends it back, so the limit survives.
    - When the count cannot be reached, a limited request (signed-in routes, signed-out routes, feedback, and the interview brief and starter) is refused as busy (`503` with the coordinator's retry sentence and `reason: "rate_limit_unavailable"`), not as `429`, so clients send it again; Agent HTTP's AI answers `503 agent_ai_rate_unavailable`. A request the count refuses as malformed is a plain refusal. The faucet's payout and Agent HTTP's poster still answer `429`.
    - `limits.perAnonymousIpPerDay` is an optional anonymous-only daily IP budget for the public anonymous route surface (`/ai`, `/transcribe`, `/realtime/call`, `/storage/read`, `/storage/list`, `/groups/list`, `/interview/starter`, `/agent/interview-brief`, and `/agent/interview-catalog`): a positive integer enforces that per-session/per-route anonymous identity budget, and omitted, `0` or malformed leaves those anonymous route buckets unlimited. In native Cloudflare requests, IPv6 addresses within one /64 share an anonymous identity and IPv4-mapped addresses use their IPv4 identity, matching nonce throttling.
    - if a `slug` field is present in the config payload, the authenticated request slug / KV key remains authoritative and overwrites mismatched values.
    - `/admin/set-config` preserves existing `limits` / `scopes` object branches when malformed non-object patches are sent, instead of letting those branches degrade into corrupted shapes. A supplied `limits` object replaces the stored one.
    - writes fail closed when open config subtrees contain secret-like keys,
      Cloudflare deployment tokens, URL credentials, RPC/faucet values, or
      provider credential aliases.

- `session:{slug}:secrets` v1 envelope JSON:

  ```json
  {
    "v": 1,
    "kind": "session-secrets",
    "createdAt": 1760000000000,
    "updatedAt": 1760000000000,
    "secrets": {
      "openaiKey": "...",
      "anthropicKey": "...",
      "openrouterKey": "...",
      "customRpcUrl": "...",
      "customRpcKey": "...",
      "arweaveJwk": "{...}",
      "faucetPrivateKey": "..."
    }
  }
  ```
  - Worker KV secrets are normalized on write:
    string values are trimmed, plain objects are persisted as JSON strings,
    and non-object scalars are stringified before storage.
  - Reads still accept legacy unversioned secrets objects, but new admin and
    deploy-helper writes store the v1 envelope.
  - The session config coordinator keeps the full encrypted secret document in
    durable storage. It adopts the provisioned KV envelope once, applies later
    edits to the committed document, and records cleared fields as absent keys.
    KV is a repairable projection: a failed write is retried from durable state,
    including after a restart, before accepting a later edit. Lit provisioning
    first reserves an encrypted pending record in the same coordinator. It saves
    the management key immediately after account creation, then each group,
    wallet, Action, permission and usage-key result. A handled failure releases
    the attempt; a crashed attempt becomes resumable after its five-minute lease
    expires. Competing attempts receive 409. Every upstream request renews and
    checks ownership, with a 30-second request timeout. Pending resources never
    authorize requests; finalization commits their matching secrets and public
    descriptor and clears the pending record in one transaction. Provider errors
    and checkpoint secrets are not included in admin responses. If a resumed
    attempt fails with a Lit client error and Lit then refuses the saved account
    key, or its complete group or wallet list no longer includes the saved group
    or PKP, the pending record is cleared (keeping an account Lit still accepts)
    and the admin route returns 409, so the next attempt starts over. A supplied
    key that conflicts with the saved one triggers the same check before any
    attempt; if Lit confirms the saved setup is gone, the whole record is
    cleared so the new key can proceed. Network errors, timeouts, 5xx, rate
    limits and billing refusals keep the record and any conflict.
    Lit setup and backup restore update the same document; backup export reads it directly.
  - The Cloudflare API token is never a session secret. A direct `/new` token is
    consumed only by the deploy helper and is not written to either KV record.

- `session:{slug}:analysis-card-picture:v1:figure:{figure}` JSON for one
  drawn card picture (TTL 30 days) or a remembered refusal (one day),
  `…:v1:looks` for the recent art directions and `…:v1:session-limit` while the
  session's daily number is used up (one hour). All can be deleted; the next
  request asks again.
- `authToken:{slug}:{sub}:{jti}` → "1" for minted login tokens (TTL 4h)
- route and auth-nonce counters are authoritative only in `CE_SESSION_COORDINATOR`; no KV counter fallback is accepted

Storage listing authorization reuses each distinct group membership result only
within the current request. A real denial omits the record; an unavailable
membership service fails the entire page with a retryable 503 and no completeness
claim. Later requests check membership again. An `sbt_onchain` rule the chain
can't answer, because no RPC URL serves its chain, the session's RPC secret can't
be read or no endpoint answers, is unavailable in the same way rather than a
denial.

## Session authority model

The session config resolution follows a strict authority matrix that determines which
sources are authoritative for each field group. This is defined in
`client/src/utilities/session/sessionAuthorityMatrix.ts` and enforced by
`client/src/utilities/session/canonicalSessionContext.ts`. Authority depends on
the declared profile: Worker KV owns canonical worker sessions; the registry and
Arweave retain their existing roles for decentralized sessions.

### Authority sources

| Source         | Key              | Description                                                                                                 |
| -------------- | ---------------- | ----------------------------------------------------------------------------------------------------------- |
| Registry       | `registry`       | On-chain SessionRegistry contract (authoritative for decentralized identity and gates)                      |
| Arweave        | `arweave`        | Arweave metadata uploads (authoritative for decentralized text metadata)                                    |
| Worker KV      | `worker-kv`      | Cloudflare Worker KV store (authoritative for worker-canonical identity, content, gates, and worker config) |
| Worker Secrets | `worker-secrets` | Cloudflare Worker secrets (authoritative for API keys)                                                      |
| Browser        | `browser`        | Browser localStorage (authoritative for local preferences)                                                  |
| Demo           | `demo`           | Demo session configs (fallback only for identity and text metadata)                                         |
| Cache          | `cache`          | Cache replicas (never authoritative)                                                                        |

### Field group authority

| Field Group                                                                                                     | Authoritative Source                                         | Allowed Fallbacks               | Must Not Override             |
| --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------- | ----------------------------- |
| Identity (slug, sessionId, metadataURI, chainId)                                                                | Worker KV for `worker_canonical`; Registry for decentralized | Demo only in explicit demo mode | Browser, Cache                |
| Gates/authority policy                                                                                          | Worker KV for `worker_canonical`; Registry for decentralized | —                               | Browser, Demo, Cache          |
| Text Metadata (sessionName, sessionInfo, tags, ai, encryption)                                                  | Worker KV for `worker_canonical`; Arweave for decentralized  | Demo in explicit demo mode      | Browser, Cache                |
| Worker Config (corsWorkerUrl, allowOrigins, limits, rpcEndpoint)                                                | Worker KV                                                    | —                               | Arweave, Browser, Demo, Cache |
| Secrets (arweaveJwk, apiKey, privateKey)                                                                        | Worker Secrets                                               | Browser                         | Arweave, Demo, Cache          |
| Local Preferences (rpc.useLocal, rpc.apiKey, arweave.useLocal, arweave.jwk, faucet.useLocal, faucet.privateKey) | Browser                                                      | —                               | All other sources             |
| Cache Replica (`__fromCache`)                                                                                   | —                                                            | —                               | All authoritative sources     |

### Client-side helpers

- `routeSessionResolution.ts` — route/session precedence for MainSite
- `litSessionConfig.ts` — Lit protocol chain/network/gate resolution
- `surveyToolSessionResolution.ts` — SurveyTool session context resolution
- `canonicalSessionContext.ts` — canonical session config assembly with provenance
- `sessionWorkerConfigCache.ts` — browser-side replica cache for Worker KV session config, used as the preferred bridge over the registry worker URL mirror
- `sessionWorkerAvailability.ts` — sync "usable worker-backed config" helper for UI loading-state reads; overlays the cached worker-config replica and preserves the default/general shared worker fallback
- `sessionWizardWriteNormalization.ts` — session setup write-target normalization for Arweave metadata, registry compatibility fields, and Worker KV config payloads

### Worker-side boundaries

The worker decomposes session handling into narrow authority/normalization
modules under `workers/sessionCorsWorker/`. Beyond the
[runtime dependency boundary](#runtime-dependency-boundary) files, key boundaries are:

- `authLoginRequestAuthority.js` — /auth/login authority chain
- `adminRequestAuthority.js` — /admin/* authorization chain
- `loginGateAuthority.js` — on-chain gate/scope evaluation
- `faucetGateAuthority.js` — faucet gate lookup/validation
- `faucetEligibilityAuthority.js` — faucet proof decision tree

## Registry fields (on-chain)

- `corsWorkerUrl` can be stored as a Lit-encrypted envelope string so the worker
  URL is not visible on-chain. Members who satisfy the chosen gate can decrypt
  it in the client.
- `sponsored_*` flags (string "1"/"0") are optional UX hints indicating which
  worker secrets are configured (e.g., `sponsored_ai`, `sponsored_arweave`).

The Worker's registry and RPC reads live in small modules under
`workers/sessionCorsWorker/`:

- `sessionExistenceRead.js` (`sessionExists`), `sessionResourceGateRead.js`
  (`getResourceGate`), `sessionTupleRead.js` (`getSessionBySlug`) and
  `sessionRegistryCodeRead.js` (the login bytecode probe) try RPCs in order and
  mask per-RPC errors. Existence reads fail closed as `session-not-registered` or
  `session-check-unavailable`.
- `loginAuthorityPreflight.js` validates the registry config, picks the canonical
  registry slug and checks that the session exists. `loginGateAuthority.js` then
  reads the resource gates and evaluates SBT gates, and `loginScopeEvaluation.js`
  applies the default-gate denial and maps the results to scopes.
- `gateRpcResolution.js` builds a gate chain's RPC list from `config.rpcUrl`, the
  mapped `rpcUrlsByChainId` entry and the registry chain, without duplicates.
  Worker-canonical runtime callers may attach the same-network `customRpcUrl`
  secret on a private non-enumerable request object; it is never copied into KV, a
  public config projection, or JSON output.
- `registryFaucetRpcResolution.js` orders registry RPCs (mapped, then direct, with
  special ordering for Base Sepolia and Base mainnet fallbacks) and selects the
  faucet chain as `faucet.chainId`, then `networkChainId`, then `registryChainId`.
  Worker-canonical faucet execution prefers the attached same-network session
  secret, then legacy explicit `faucet.rpcUrl`, then mapped/public fallbacks.
  Contract and faucet proof reads attest `eth_chainId` first. Registry-authority
  reads use `registryChainId` as the expected chain, with `networkChainId` only as
  the legacy fallback when `registryChainId` is absent or zero. A malformed
  explicit `registryChainId` does not fall through; authority reads fail closed.
  Before SessionRegistry reads used by login preflight/resource gates, anonymous
  routes, faucet eligibility/gate lookup, storage gate fallback, bootstrap
  ownership, and Arweave session association, the Worker attests `eth_chainId`.
  Attestation is memoized only within the current request; mismatches or
  unavailable identity deny the read. Worker-canonical paths that do not use
  SessionRegistry remain off-chain. Diagnostics identify private endpoints only
  as `[private-session-rpc]` and never return their host, path, query, or raw
  upstream error message.
- `rpcUrlListNormalization.js` trims scalar and array inputs and removes
  duplicates, keeping first-seen order.
- `chainIdNormalization.js` accepts only positive safe-integer numbers, whole
  decimal strings, or complete `0x` hex strings. Signed, fractional,
  scientific-notation, partial-hex, non-finite, and precision-losing values
  normalize to `0` and therefore fail closed. Only absent or legacy zero sentinels
  advance through the chain fallback order.

## Auth flow (SIWE-style)

Bootstrap configuration fails closed unless deployment has bound
`BOOTSTRAP_ADMIN_ADDRESS` to the signer or an existing registry session proves
the signer is its on-chain admin and the signed config requests that same admin.
An unconfigured worker and an unregistered registry slug have no first-signer
claim path. Worker-canonical deployment therefore stages the admin binding and
canonical config before making the Worker reachable.

Client callers must keep Worker routing and authentication bound to the same
resolved session config. In particular, choosing a Worker URL from a config and
then authenticating by slug alone is invalid for `worker_canonical`: nonce,
login, and signed admin request bodies must carry that config's canonical
`sessionId` as well as its `sessionSlug`.

1. `POST /auth/nonce` body:
   `{ address, sessionSlug, sessionId }` for `worker_canonical`; registry
   compatibility may omit `sessionId`.
   - Worker-canonical responses are `{ nonce, sessionSlug, sessionId }`, and a
     missing or mismatched canonical session ID is rejected before nonce issue.
   - Login, signed admin requests, and bootstrap admin verification consume nonces
     the same way. A bad nonce fails with `Nonce mismatch or expired.` or
     `Nonce already used.`.
   - Nonce request rate limiting uses two coordinated fixed-window buckets per
     session: a strict bucket capped at 5 requests per minute for each caller
     network and target address pair, and a shared-network bucket capped at
     300 requests per minute. Because the strict bucket includes the caller,
     someone who only knows a wallet address cannot use up its owner's budget.
     In native Cloudflare runtime the caller network is the platform
     `CF-Connecting-IP`, with an IPv6 address counted as its `/64` and an
     IPv4-mapped address as its IPv4 address; outside that runtime, forwarded
     IP headers are ignored and requests fall back to the bounded
     `anon:unknown` bucket.
   - Nonces are signed, not stored: `n1`, 32 random hex characters, the expiry
     as 13 digits of epoch milliseconds, and a 128-bit HMAC of these for the
     session and wallet, under a random key the session coordinator creates
     on first use (no new secret or binding). Issuing a nonce stores nothing,
     so no number of other callers can stop a wallet from getting one. A used
     nonce is recorded until it expires or for ten minutes after use,
     whichever is later, so each works once; a forged,
     foreign, or expired nonce gets `Nonce mismatch or expired.`. A nonce
     an older Worker issued and stored is still accepted once. If the
     coordinator cannot issue a signed nonce during an update or rollback,
     `/auth/nonce` fails closed with a retryable 503; it does not issue a legacy
     stored nonce. Nonces contain only letters and digits, as EIP-4361 requires.
2. Build a SIWE message client-side and sign with `personal_sign`.
   The Worker parses it as strict EIP-4361 so that wallets recognize every
   accepted message as a sign-in request: the header, the address, a blank
   line, an optional statement and blank line, then `URI`, `Version` (`1`),
   `Chain ID`, `Nonce`, and `Issued At`, then optional `Expiration Time`,
   `Not Before`, and `Request ID`, all in that order, and an optional final
   `Resources:` list. Reordered, duplicated, unknown, padded, or trailing
   lines, CRLF line breaks, statements outside the EIP-4361 character set, and
   nonces other than at least eight letters or digits are rejected with `400`
   before the nonce is consumed.
   Include exactly two `Resources:` URI-list entries with a `- ` prefix: the
   receiving Worker origin and `urn:context-engine:session:id:<encoded-id>` for
   Worker-canonical sessions, or `urn:context-engine:session:slug:<encoded-slug>`
   for registry sessions (`general` uses the empty slug). `/auth/login` and
   bootstrap uploads check these signed resources before consuming the nonce,
   and reject a message without them with `403`, so a signature made for
   another Worker or session cannot be replayed here. Both also require
   a trusted `Origin` header equal to the message's `URI`, so a signature made
   for another site is refused too. Bearer-token uploads, as MCP and CE-CC make,
   are not bootstrap uploads and are unaffected.
3. `POST /auth/login` body:
   `{ address, message, signature, sessionSlug, sessionId }` for
   `worker_canonical`; registry compatibility may omit `sessionId`.
   - The Worker resolves the slug, checks the address, message and slug, applies
     the session's CORS policy, then validates the SIWE message, signature and
     nonce. A missing config returns `404`. Scopes depend on the session mode.
   - For `worker_canonical`, the persisted KV config is session existence.
     Login does not query SessionRegistry; it derives participant scopes and any
     login gate from the required version-1 `workerAuthority` policy plus
     worker-native groups. The requested session ID must match that config
     before the nonce is consumed. The passkey-derived EOA can therefore log
     into a session that has never been registered on-chain.
   - Registry-canonical sessions use on-chain existence, gate, and scope
     evaluation.
   - The response is `{ token, exp, sessionSlug, sessionId }` when a canonical
     session ID is available. New tokens include that identity, the current
     server-managed `authzEpoch`, and a crypto-random `jti`, and are returned only
     after the matching KV token marker is persisted.
   - SIWE parsing applies the strict line order above and required field checks,
     matches the URI host to the domain, and rejects an invalid or expired
     `Expiration Time` or a future `Not Before`, across login and bootstrap admin
     verification.

On success, the worker returns
`{ token, exp, sessionSlug, sessionId? }`, where `exp` is now + 4h.

Token format:

```
base64url(payloadJson) + "." + base64url(hmac(payloadJson))
```

Payloads:
`{ sub, slug, sessionId?, authzEpoch, scopes, exp, jti }`. Every authenticated
route for a worker-canonical session compares the token's `sessionId` with the
current canonical config and returns `401` when it is missing or stale.

The worker stores `authToken:{slug}:{sub}:{jti}` in `GROUP_KV` with a TTL aligned
to the token lifetime. Token verification rejects missing or blank `jti` claims,
and authenticated routes reject tokens when that marker is missing or expired,
with `401 { error: "Invalid token." }`. The worker neither mints nor accepts tokens
without a `jti`.

`POST /auth/logout` with the bearer token deletes that token's marker, so the
token, and any copy of it, stops working at once. It returns `{ ok: true }`.

## Required headers

Authenticated requests must include:

- `Authorization: Bearer <token>`
- `X-Session-Slug: <slug>` when `DEFAULT_SESSION_SLUG`/`DEFAULT_GROUP_SLUG` are empty and the token has no slug claim (`X-Group-Slug` remains accepted as a legacy alias).

The Worker checks these in order:

- Header and token: `401 Missing Authorization header.`, token verification errors, `400 Missing sessionSlug.`, then `403 Token does not match requested session slug.`. `X-Session-Slug` wins over legacy `X-Group-Slug`. Every token also needs the live `authToken:{slug}:{sub}:{jti}` KV marker.
- Route context: `404 Session config not found.` and fail-closed CORS rejection. Malformed or stale token authorization epochs return `401`. Config/token pairs with no epoch count as epoch zero until the first effective config update.
- Scope and rate limit: per-scope `403 Token missing ... scope.` and `429 Rate limit exceeded.`. Outside `worker_canonical` sessions, `request_test_eth` may continue without the token's faucet scope when an SBT proof payload is present or the request funds the authenticated wallet. Every protected route re-evaluates the current default gate and its own resource gate; signed and current scope must both allow ordinary access, and policy-read failures return `403` before side effects.
- Secrets: `401 Session secrets not configured.` before authenticated `ai`, `transcribe`, `arweave/upload`, and `request_test_eth` run.
- Dispatch: secret path routes (`POST /transcribe`, `POST /arweave/upload`) run before JSON parsing. After `Expected application/json.` / `Invalid JSON.` checks, non-secret actions (`fetch_url`, `fetch_image`) run before secret actions (`/ai`, `request_test_eth`). AI dispatches to `anthropic`, `openai`, `openrouter` or `custom`; others get `400`. Anything else gets `404 Not found.`. A request other than a POST to a path that is no route gets that `404` before the sign-in check, since the answer is the same either way; a POST may name its action in the body at any path, so it is checked for sign-in first.

Anonymous exception (AI/transcribe/realtime interview only):

- `POST /ai` and `POST /transcribe` may run without `Authorization` only when one of these holds:
  - outside a `worker_canonical` session, the request includes a non-empty `apiKey`,
  - on-chain gate authority is available and both `default` + `ai` gates are explicitly open, or
  - in a `worker_canonical` session with no login gate, `workerAuthority.anonymousScopes` includes the route's scope.
- `POST /realtime/call` does not accept a browser-supplied provider key. It may
  run without `Authorization` only when worker-canonical anonymous AI access is
  enabled or on-chain `default` + `ai` gates are explicitly open.
- Anonymous `apiKey` bypass does not inherit worker secrets:
  - For `provider: "custom"` on `POST /ai`, request must include `rpcUrl` (no fallback to secret `customRpcUrl`).
- Session scope overrides still apply to anonymous requests:
  - `scopes.ai=false` denies anonymous `POST /ai` (even when a request `apiKey` is present).
  - `scopes.ai=false` also denies anonymous `POST /realtime/call`.
  - `scopes.transcribe=false` denies anonymous `POST /transcribe`.
- If on-chain gate authority is unavailable/unresolved, anonymous access fails closed.
- For the canonical default session slug (`""`), clients should send `X-Session-Slug: general` on anonymous-first attempts.
- Anonymous requests are still rate-limited with an anonymous identity key.
  The daily anonymous budget is `limits.perAnonymousIpPerDay` when that field is a positive integer; otherwise anonymous routes have no daily IP budget. This applies to anonymous AI/transcribe/realtime, public storage read/list, public group discovery, and interview starter/catalog routes. A value of `0` disables the anonymous daily IP bucket without changing authenticated per-wallet rate limits or nonce protections.
  - The rate identity: native Cloudflare runtime uses `CF-Connecting-IP`; otherwise the worker only uses a valid
    `X-Anonymous-Client-Id` as a best-effort sharding key and falls back to `anon:unknown`.
  - On a Worker with no `DEFAULT_SESSION_SLUG` or legacy `DEFAULT_GROUP_SLUG`, anonymous requests must name a slug with `X-Session-Slug` or legacy `X-Group-Slug`; a missing slug fails closed.
  - `/transcribe` multipart and realtime SDP parse failures return before anonymous gate evaluation, and a
    request `apiKey` does not touch worker secrets.

## Admin endpoints

`GET /admin/abuse-summary`, `GET /admin/diagnostics`, `GET /admin/feedback` and
`GET /admin/results-analysis/status` use a current session token; see
[Endpoints](#endpoints), [Session feedback](#session-feedback) and the Results
notes above.

The remaining Admin requests are signed EIP-712 admin actions with no session
token. The body carries `address`, `signature`, `action`, `slug`, `bodyHash`,
`nonce`, `audience` and `expiration`. They include:

- `POST /admin/set-config`
- `POST /admin/set-secrets`
- `POST /admin/secret-presence`
- `POST /admin/set-limits`
- `POST /admin/lit-chipotle-status`
- `POST /admin/storage/set-hidden`
- `POST /admin/feedback/delete` (see [Session feedback](#session-feedback))
- `POST /admin/names/clear` (see [Names](#names))

`/admin/storage/set-hidden` notes:

- The signed body adds `{ "resource": "questions" | "surveys", "id": "<payload id>", "hidden": true | false }`.
- It needs a session configured for Cloudflare storage; other sessions get `400`.
- This uses the signed-admin boundary: any address on the session's admin list
  (`adminAddress`, `adminAddresses`, `admin.addresses`, a role map's `admin`) or
  the configured admin Hat after chain verification. Other role-map entries do
  not authorize this endpoint.
- It is a soft hide. Every stored version stays readable by its storage id,
  but `/storage/list` returns only a hidden marker for it, and the interview
  catalog and results analysis skip the id. Only a session admin can upload a
  hidden id again (anyone else gets `409` with
  `reason: "storage_resource_id_hidden"`), and that upload starts hidden.
  Lists also check the hide records, so a version stored while a hide was in
  progress is listed only as a marker too. Unhiding restores all versions.
- The browser leaves a hidden question and its answers out of the Results report,
  Raw Results and every export, for everyone including admins. The session's
  `BLOCKED_QUESTION_IDS` list works the same way. A published analysis keeps a
  question hidden after it was generated, until it is generated again. Hiding is
  not deletion: the stored answers stay in storage, in `/storage/list` and in
  backups. An already-open cached view may need a reload before it reflects the
  hide.
- The Worker marks every stored version of the id. Versions stored by older
  Workers have no `resourceId` in their index row, so the first hide reads
  those payloads once and records each row's id in the single write it makes
  to that row (KV takes one write per key per second); later hides and
  unhides read only the index. Reads and writes run in internal pages of at most
  50 rows. Visibility operations remain ordered, including overlapping hide and
  unhide requests, but release the config mutation queue between pages. Current
  durable config reads can finish during the scan when no config or Lit projection
  repair is pending. Each write page checks the admitted authority again; a
  completed authority change stops remaining writes with `409`. Earlier pages
  and the hide marker can already have changed, so retry with current authority
  to complete the desired state. A storage error returns a failure, not a completed
  visibility result. The endpoint still returns one final response rather than
  an external continuation cursor; total request work grows with history size.
  In a session with several hundred legacy
  versions, the first hide can stop partway at the Worker's per-request
  limit. A retry reuses the legacy IDs already recorded, but every attempt still
  traverses the index. Histories whose metadata scan alone exceeds request limits
  require a future resumable or background visibility operation; retries cannot
  guarantee completion at that size.
- Changing the same id again within about a second returns `429` ("This id
  changed less than a second ago. Try again in a moment."), because KV takes
  one write per key per second. The audit entry is already written;
  repeating the request completes the change.
- Each change writes an audit entry (`storage_resource_hidden` or
  `storage_resource_unhidden`, with the admin address) to the storage audit
  KV before it takes effect.
- The response is `{ ok, resource, id, hidden, matchedRows, unreadableRows, hiddenIds }`,
  where `hiddenIds` lists every hidden id for that resource.

Never return secrets in responses.

`/admin/set-config` notes:

- Content-only edits keep web and agent sessions signed in: `sessionName`,
  `sessionInfo`, `sessionContext`, `questionsGenPrompt`, `agentInstructions`,
  `appearance`, `sessionHeaderImg`, `contextAdditionPolicy`,
  `resultsAdminAddresses`, `analysisCardEnabled`, every interview setting (`interviewModeEnabled` and
  all of `interviewMode`, which each interview request reads afresh),
  `sessionAgent`, `groupAgents`, `groupMemberCeiling`, `feedbackEnabled`, `namesEnabled`, `namesPublic`, `answersPull`, `manualInputEnabled`, `googleSignInEnabled` and `contextCardsEnabled`
  (each read afresh where it applies), and the curated lists `HIGHLIGHTED_QUESTION_IDS`, `BLOCKED_QUESTION_IDS`,
  `HIGHLIGHTED_SURVEY_IDS` and `BLOCKED_SURVEY_IDS`.
  Adding unique `agentHttp.invites` also preserves authorization when all prior
  invite records remain unchanged. Removing, disabling, re-enabling or editing
  an existing invite revokes authorization. Adding an alternative to an access
  rule that admits anyone meeting any one of them also preserves authorization,
  since every gate is checked afresh on each request: another group in
  `workerAuthority.loginGate` or an access-condition document whose `match` is
  not `all`, more `groupIds` in a `worker_group` condition, or more `groupIds`
  under a group read gate (`payloadAccessControl.gate: group_gate`). Every
  earlier entry must stay unchanged and in place, the rule must already have
  one, and nothing else may change. Entries the Worker skips (not an object, or
  no `kind`) do not count as a rule. The last two group lists apply only to
  sessions without a capability profile, which refuses group gates. Removing
  or swapping a group, a first rule on an open session, `any` becoming `all`, a
  condition added to an `all` rule, or a reorder still raise `authzEpoch`.
  Other fields, including permissions, gates, groups, surfaces, visibility,
  encryption, origins and unknown settings,
  remain authority-sensitive. A mixed content/authority edit raises `authzEpoch`.
  Classification compares the normalized configuration that will be stored.
  Config revision and optimistic-write checks still cover every effective edit.

- `ai` merges one level deep: a sent subkey such as `models`,
  `reasoningEffort` or `taskReasoningEffort` replaces that subkey, and an
  omitted one is kept. An editor that sees only the public part of `ai` can
  therefore save it without dropping hidden parts such as
  `providers.custom.functions`. To remove a subkey's contents, send it empty
  (for example `taskReasoningEffort: {}`). The complete merged record is
  checked as before, and sign-out is judged on it, so resending stored values
  signs no one out; any change to `ai` still raises `authzEpoch`. The public
  `/session-config` shows `ai.models`, `ai.reasoningEffort` and
  `ai.taskReasoningEffort`, and every read carries `setConfigMergesAi: true`,
  set by the Worker and never stored. Older Workers replace
  `ai` whole and lack the field, so editors leave `ai` alone on them.
- `ai.serviceTier` picks OpenAI's processing tier for the session's own OpenAI
  text calls: `"default"` (or no setting) as before, or `"priority"` /
  `"fast"`, OpenAI's faster tier at about twice the price. It covers every
  call made with the session's key through the Worker's AI policy: interview
  drafting (`interview-map`), the interview's opening and start, generate,
  rewrite, summarise, rank, compare and categorise, AI analysis and atlas
  builds, the Session Agent, and context cards and reads. It does not cover
  voice (Realtime), transcription, other providers, or a request that brings
  its own key. If OpenAI refuses the tier for a model with a 400 naming
  `service_tier`, the Worker asks once more at the default tier. An admin sets
  it with a signed `set-config`, for example
  `{"ai": {"serviceTier": "priority"}}`, and `{"ai": {"serviceTier": null}}`
  turns it off; any other value is refused with `400`. It is not in the
  public config and signs no one out. Older Workers keep the stored value and
  send the default tier.
- The curated lists `HIGHLIGHTED_QUESTION_IDS`, `BLOCKED_QUESTION_IDS`,
  `HIGHLIGHTED_SURVEY_IDS` and `BLOCKED_SURVEY_IDS` are accepted as lists of at
  most 500 IDs of 1-128 letters, digits or `._:-`; anything else returns `400`.
- `agentInstructions`, the Markdown served at `GET /llms.txt`, is text of at
  most 8,000 characters; anything else returns `400`, and `""` clears it. The
  deploy helper refuses the same values before any Cloudflare call.

- `pileAutoAdvanceEnabled` is an optional boolean controlling question pile
  navigation. Both `true` and `false` survive deployment, config patches, and
  the public `/session-config` response; non-boolean writes return `400`.
  Omitting it from a patch preserves the existing value. Sessions without this
  field inherit the client's `REACT_APP_CE_PILE_AUTO_ADVANCE_ENABLED` default
  (`true`).

- Security-sensitive `sessionModeProfile` and `storageProfile` enum values are
  validated before merge and again on the complete record before persistence.
  Read compatibility for legacy values is not a write-time fallback. A
  profile-bearing complete record must retain the canonical, coherent
  `storageProfile` described above.
- The session slug is taken from the signed request context, not trusted from `config.slug`.
- After a worker-canonical session is initialized, its slug, worker URL, authority
  mode, and normalized `sessionId`/`sessionIdHex` identity are immutable. Attempts
  to retarget that Worker return `409`. The worker URL is compared as an origin,
  so a trailing slash, letter case or the default port is not a change.
- The first signed worker-canonical publish carrying a `configRevision` finalizes
  that publication in the server-managed KV record. A sequential exact
  same-revision retry is an idempotent no-op; a different revision returns
  `409`. Session config writes are serialized by the per-session coordinator
  with first-use worker-envelope key selection. Revision-free signed Admin
  patches remain supported; upload retry receipts and key-changing maintenance
  actions are not part of this config boundary.
- Worker-canonical sessions accept `responseFieldEncryption` and
  `linkedWorkerGroups` through signed `set-config`, as a patch on their own or
  with the full config. The optional field-encryption mode is checked against
  the merged record, so it still needs a Worker-canonical Cloudflare session.
- A successful worker-canonical publish is terminal in `/new`, including after a
  reload or another open tab observes the settlement record. Use **Create another
  session** to clear the settled local wizard state and begin a new session.
- Legacy string `allowOrigins` payloads are accepted and normalized into arrays.
- A supplied `limits` object replaces the stored one, so leaving a limit out
  clears it; `/admin/set-limits` still merges limit keys. `scopes` merge from
  object payloads. Malformed non-object `limits` or `scopes` patches are ignored
  rather than corrupting stored branches.
- An explicit `sessionEndsAt: ""` clears a Worker-canonical session's end time.
- The recovered typed-data signer must match request `address`. Before that, the
  Worker applies the session's CORS policy and checks the signed action, slug, body
  hash and audience. It then checks expiration and consumes the nonce. The
  `expiration` must be in the future and at most ten minutes ahead, or the
  action is refused (`Admin action expires too far ahead; sign it again.`), so
  a signed action can't be kept for more than ten minutes before it is sent.
  The site signs each action to expire five minutes ahead.
- Without a config, `set-config` authorizes the signer only when it matches the
  requested admin and either the deployment's `BOOTSTRAP_ADMIN_ADDRESS` or, on a
  registry-wired Worker without that binding, the on-chain admin of a registered
  slug. Any other signer gets `Admin authorization failed.`
- With a config, the signer must be on the session's admin list (the configured
  `adminAddress`, `adminAddresses`, `admin.addresses` or a role map's `admin`)
  or wear the configured admin Hat (`isWearerOfHat(...)`), read through an RPC attested against
  the exact registry chain. Incomplete Hats config, or no configured RPC that can
  prove the wearer, fails closed.
- `audience` must match the request's `Origin` and be a session `allowOrigins`
  entry, a trusted admin origin, or the worker origin. Bootstrap `set-config` can
  seed that allowlist in the same signed request.
  - Non-browser callers still need either `ADMIN_TRUSTED_ORIGINS` or the worker origin itself.
- A request missing its payload gets `Missing config.`, `Missing secrets.` or
  `Missing limits.`; an unknown action gets `Unknown admin action.`.
- `set-secrets` trims string secrets, JSON-stringifies object secrets such as
  `arweaveJwk`, stringifies other scalars, and keeps only allowed keys.
- `/admin/secret-presence` uses the same signed admin authority path as
  `/admin/set-secrets`, but returns only allowed-key booleans such as
  `{ "openaiKey": true }`. It never returns raw values, previews, derived
  addresses, or unrecognized secret keys. The `/admin` Worker secrets cards use
  this manifest so blank write-only inputs are shown as unknown until verified
  instead of being mislabeled as empty.
- Known limit: a secrets change, including removing a provider key, commits to
  the session's Durable Object and overwrites the KV copy, but requests read the
  KV copy, which Cloudflare can serve stale in other locations for up to about
  60 seconds. A removed key stays usable until then; revoke a leaked key with
  its provider.
- Lit sponsorship adds:
  - `litUsageApiKey` as a supported worker-secret field for scoped Chipotle execution
  - `litAccountApiKey` as a server-only session secret for per-session-account provisioning and later action management
  - `litCredentials = { litApiBase, litGroupId, litPkpId, litActionCid, litAuthorizationVersion, litAuthorizationSigner }` as worker config
    metadata; these are not cryptographic secrets, but they stay worker-side by
    default because they still reveal operational topology
  - worker env fallback to `LIT_ACCOUNT_API_KEY` (or `LIT_USAGE_API_KEY`) for
    Chipotle-backed requests when a session-specific Lit account/usage key is not present
  - `/lit/chipotle-action` receives the worker `env` during authenticated
    dispatch, so the deployment-level Lit env fallback applies to runtime
    execution as well as status/provisioning paths
  - v2 Chipotle wrapped keys bind `{ chainId, gateMode, sbtAddresses,
litActionCid, litPkpId }` into the encrypted plaintext via a policy
    fingerprint; decrypt returns the CEK only when the embedded fingerprint
    matches the worker-approved policy
  - `encrypt` does not require target SBT ownership, while `check` and
    `decrypt` still enforce the SBT gate
  - `check` / `decrypt` derive RPC from worker-approved config, secrets, or
    defaults. Request `rpcUrl` / `customRpcUrl` is rejected unless it exactly
    matches that allowlist, and the Lit Action rejects endpoints whose reported
    chain ID does not match the gate chain. Gate-chain inputs use the same strict
    parser as worker authority reads, so malformed explicit values cannot fall
    through to a different configured chain.
  - stored Chipotle metadata omits RPC URLs; legacy v1 / bare-hex Chipotle
    wrapped keys are rejected by default and must be recreated with v2 metadata
  - admin `POST /admin/lit-chipotle-status` to query worker-mediated Chipotle
    readiness, billing balance, and configured group/action/PKP membership
    without returning the stored API key
  - admin `POST /admin/lit-chipotle-provision` to register the default CE action
    into an existing Lit account using a stored session `litAccountApiKey` or a
    deployment-level fallback account key
  - admin `POST /admin/lit-chipotle-bootstrap-session` to either create a
    brand-new Lit account for the session or, when a session/deployment
    `litAccountApiKey` already exists, derive the missing group / PKP / usage
    key / CE action inside that account, then persist the returned
    `litCredentials` plus any newly generated session secrets in the same
    worker-side flow
  - a sponsored bundle can carry a disposable per-bundle `litAccountApiKey` in the
    encrypted `/sponsor` payload, so `/new` can mint a fresh group / PKP / usage key
    for each redeemed session and then use only the scoped runtime during
    day-to-day execution
  - Worker-generated `litAuthorizationPrivateKey` is reserved in an encrypted
    session coordinator record, then projected with matching Lit credentials
    into encrypted session secrets. It is not admin-settable, sponsor-exported, or returned by
    either provisioning endpoint. Public signer/version descriptors travel with
    the runtime config.
  - Every Action call requires short-lived Worker authorization binding the
    authenticated requester, operation, policy, approved HTTPS RPC, and reply
    key. Decrypt replies are encrypted to that Worker request; signed tickets
    and response internals are not reflected to participants.
  - unsigned authorities fail closed. Admin status reports `ready: false` and
    `needsFreshAuthority: true` when the private/public authorization state is
    missing or invalid. An explicit signed `freshAuthority: true` bootstrap or
    provision request allocates a fresh PKP, group, and execution-only usage key.
    Retire old permissions separately; do not attach old Actions to the new PKP.
    See [Lit authorization and cutover](lit-worker-authorization.md) for the
    protocol, historical-data limits, and operator steps.

## Gating on login (on-chain)

On `/auth/login`, the worker checks:

- `default` gate (if unset, login is allowed and other gates only affect scopes)
- `ai`, `arweave`, `txGas`, `rpc`, `lit` gates

Precedence and fallback:

- SessionRegistry gates are authoritative and required for login/resource scope checks.
- Legacy metadata/config gate fields are ignored for auth decisions.
- If on-chain gate authority is unavailable/uninitialized, `/auth/login` fails closed (with warning logs).
- Client auth retries transient `on-chain gate data unavailable` login failures (short backoff, then fail closed if still unavailable).

If a non-default gate has no SBT addresses, it allows by default. Modes:

- `Any` → user must own at least one SBT
- `All` → user must own all listed SBTs

Scopes map to worker resources (`ai`, `arweave`, `transcribe`, `faucet`, `fetch`, `lit`, `groups`).

Signed login/bootstrap requests:

- The worker normalizes signed request `address`, `message`, `signature`, and `requestId` before verification.
- The recovered signer and the SIWE message address must both match request `address`; mismatches fail with `400`.
- Bootstrap `/arweave/upload` reads JSON and multipart bodies the same way: it trims
  `requestId`, takes `sessionSlug` as the canonical session field, and detects a
  caller-provided `arweaveJwk`. Errors are `Invalid JSON.`,
  `Expected multipart/form-data.`, and `Unsupported Content-Type.`.
- Authenticated uploads read `data` / `file`, `contentType`, `tags`, `arweaveJwk`,
  and `requestId` from either body type. Errors are `Invalid JSON`,
  `Expected multipart/form-data`, `Missing "data" in JSON body`,
  `Missing "file" or "data" field`, and `Unsupported Content-Type`.
- Existing-session CORS passes through a missing config and allowlisted origins.
  Other origins get `Origin not allowed.` on auth/admin paths before deeper
  processing.
- Before config-backed CORS runs, `OPTIONS`, auth/admin entry routes, bootstrap
  `/arweave/upload`, anonymous missing-slug/missing-config failures, and
  authenticated pre-`requireAuth(...)` responses such as `/health` use
  reflected-origin default headers.
- `topLevelRouteSelection.js` chooses the branch: `OPTIONS`, then auth, admin,
  anonymous, and authenticated routes.

## Endpoints

- `GET /session-config?slug=<slug>` with matching `X-Session-Slug`
  - `X-Session-Slug` remains the authoritative selector. When the optional
    `slug` query alias is present, the worker validates it and returns `400`
    unless it is canonical and exactly matches the resolved header slug.
  - Public, CORS-scoped bootstrap for persisted `worker_canonical` sessions;
    registry-canonical or missing configs return `404`.
  - A profile/storage record that fails canonical coherence also returns the
    generic `404` before CORS-scoped projection, so a fresh client cannot
    advertise capabilities that the storage routes would enforce differently.
  - Returns `{ ok, sessionSlug, config }` with the sanitized canonical config
    needed by a fresh browser. It never returns the session secrets envelope,
    Cloudflare token, provider credentials, Lit credentials, RPC/faucet config,
    JWKs, passwords, private keys, authorization headers, or URL credentials.
  - Success and error responses are `Cache-Control: no-store` and vary on both
    `Origin` and `X-Session-Slug`.
- `GET /llms.txt` is public and returns the session's instructions for AI
  agents, its `agentInstructions`, as `text/markdown; charset=utf-8` with
  `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox;
  default-src 'none'`, so a browser never runs them as a page. It picks the
  session, applies CORS and sets caching as `GET /session-config` does; a
  session's own Worker needs no `X-Session-Slug`. A session without
  instructions, or a config that isn't Worker-canonical, returns `404`.
- `GET /health` (requires Authorization token; does not require session KV config, so it works for newly registered sessions during bootstrap)
- `GET /capabilities` is public and returns the code-defined feature list, API
  version, optional bundle hash and the Worker's `release` (the version it was
  bundled from, `null` from unbundled source), cached for 30 seconds. Features
  include `ai_daily_limit_v1` (`limits.aiPerWalletPerDay` is honoured), `context_link_groups_v1` (a context link may be locked to groups), `draft_text_v1`, `interview_question_order_v1` (`interviewMode.questionOrder` is taken), `openrouter_zdr_v1` (`ai.openrouterZdr` is applied to OpenRouter calls; an older Worker ignores it), `participant_context_links_v1`, `session_feedback`, `session_link_reading_v1` and `storage_read_batch_v1`. With `?slug=<slug>`,
  it also reports coordinator, config authority, storage-index and secret-presence
  readiness, plus fixed reasons for unavailable submit, publication, correction
  and backup operations. A fresh authority reports `seeding`; legacy config
  requiring migration reports `migration_required`. It remains reachable during
  an authority outage and never returns config values, addresses or counts.
  A missing KEK blocks envelope-encrypted writes and backup, while plaintext
  writes remain available when their other prerequisites are ready. The client
  never caches transport failures; unavailable Submit readiness expires within
  30 seconds and pressing Submit rechecks it immediately. If Submit is ready,
  other unavailable operations (such as backup without a KEK) keep the normal
  five-minute client cache. Only a definitive 404 or non-JSON reply identifies a
  legacy Worker.
- `GET /admin/diagnostics?sessionSlug=<slug>[&cursor=<cursor>]` requires the same
  current session token, identity/authorization-epoch checks, CORS policy, and
  admin authority as the Results-analysis status endpoint. Replies are private,
  uncached, and contain no secrets, participant addresses, payloads, or request IDs.
  The Admin page's Session diagnostics card shows pending upload leases, their
  oldest age, retained settled receipts, the last automatic-analysis success,
  retry attempt/next attempt/exhaustion, and pending config projection repair
  with its start time. A missing legacy repair timestamp is reported as unknown.
  Diagnostics inspect the current durable authority without first repairing its
  KV projection, so a failed repair remains visible and a removed admin cannot
  use the stale projection to retain access.
  The first page (no cursor) also has `storedVersions: { count, limit, overLimit }`:
  how many stored question and answer versions, with hidden-question marks, an AI
  build would read, against its 10,000-row limit (a replaced stamped answer
  does not count; every saved change to an answer stored before 0.9.10 does).
  It is counted from key lists, so an over-limit session shows `limit + 1`; it
  is `null` when the count can't be read.
  The card shows it as "N of 10,000", "More than 10,000" or "Couldn't be
  counted", and from 8,000 says what stops past the limit.
  Receipt counts are sampled from up to 25 participant coordinators per page;
  `complete` and `cursor` distinguish partial totals, and the card can load more.
  Cursors use a deployment-secret-derived HMAC and a private continuation map;
  they reveal no participant identifier and expire after one day. Refresh
  diagnostics if a cursor expires. Receipt-store identities remain unchanged.
  They cover the seven-day retention window, subject to the existing per-store
  receipt cap, and may change while pages are read. Receipt stores register an
  opaque coordinator name in a per-session index before reserve, renewing at
  most daily. Registration has a 250 ms timeout and never runs during settlement.
  An index outage cannot stall uploads indefinitely or lose a settled receipt.
  Failed registration backs off for 60 seconds and retries from the participant
  coordinator's existing alarm, even without another upload. Counts can lag
  until that retry succeeds; `complete` describes pagination of registered
  stores, not confirmation that every recent registration has reached the index. An unavailable index or receipt store
  returns incomplete counts (`complete: false`, `cursor: null`); refresh rather
  than append these totals when diagnostics recover.
  Index entries expire after eight days; each alarm step examines at most 100
  index entries and 100 cursor mappings. Neither the index nor its public
  counts include answer content.
- `GET /resource-presence` with `X-Session-Slug`
  - Optional `?interview=1` adds `interview: { ready, reason? }` after checking the voice provider, server-side OpenAI key presence, session lifecycle, and the caller’s signed-in or anonymous AI access. No key values are returned and no OpenAI request is made.
  - Validates the selected session and its browser-origin CORS policy.
  - Returns only `{ ai, arweave, rpc, txGas }` booleans derived from worker-held
    secrets. It never returns secret names, values, previews, or provider URLs.
  - The account/settings sponsorship cards use this as operational truth for
    the active session and retain registry flags as a compatibility fallback
    for older workers that return `404`.
- `GET /admin/abuse-summary[?windows=<positive integer>]`
  - Requires a current session Bearer token whose subject validates as the
    current session admin; unlike the signed `POST /admin/*` routes, it does not
    accept a signed Admin request body.
  - Returns aggregate abuse-counter windows after session CORS validation.
- `POST /sponsored/redeem-deploy` or `POST /sponsored/redeem-faucet`
  - Redeems a matching, unexpired one-time grant from the request body after
    validating the source session's CORS policy.
  - Coordinated reservations make matching retries replay-safe and reject
    conflicting payloads; missing coordination fails closed before the deploy
    or faucet side effect.
- `POST /ai` or `POST /` with JSON `{ action: "ai", provider: "anthropic"|"openai"|"openrouter"|"custom", ... }`
  - The question filter uses the matching session-page configuration for its
    AI request. Worker-canonical sessions expose the filter when their valid
    version-1 authority policy declares an `ai` participant or anonymous scope,
    a Worker URL is configured, and `scopes.ai` is not explicitly disabled.
    Registry SBT metadata is not required for this UI availability check;
    the Worker still enforces authentication, scope access, and provider-key
    availability when the request runs.
  - Anonymous access is allowed only under the rules above (request `apiKey`, or explicit open `default+ai` gates with available on-chain authority).
  - Requests using the session's stored key are bounded at the final provider
    adapter, for both authenticated and anonymous callers and server-generated
    interview/Results requests. Exact provider/model pairs must match the
    session's `ai.models.fast`/`thinking` (including `default`/`reasoning` aliases),
    legacy `ai.model`, or the named built-in task in `ai.models`. Missing text
    settings use the shared text-model default. Other models receive HTTP 403
    with `reason: ai_model_not_allowed` before a provider call.
  - Per-call output ceilings are 2,048 for unlabelled ordinary chat and 16,000
    for reasoning models or Responses. GPT-5, GPT-6 and o-series models reason,
    by the shared rule in `shared/aiModelFamily.mjs`, and the session's configured
    thinking model is treated as reasoning regardless of its name or provider. Built-in tasks
    `generate`, `rewrite`, `summarize` (including audio discussions), `rank`,
    `compare`, and `categorize` each allow up to 16,000 tokens. Smaller fixed
    ceilings are `analysis`: 7,000 (HTML report sections and Worker Results),
    `context-read`: 8,000, and `interview-opening`: 2,000. `interview-map`, which
    drafts an answer to every question in one reply, allows 32,000 on a model
    whose provider documents room for it (GPT-5, GPT-6, the o-series, GPT-4.1
    and Claude from 4.5 on, by `interviewMapOutputTokens` in
    `shared/aiModelFamily.mjs`) and 8,000 on any other model and on every
    custom-endpoint model. The smallest
    valid requested value among `max_tokens`, `max_completion_tokens`,
    `max_output_tokens`, `max_tokens_to_sample`, and `maxTokens` is used, bounded
    by that ceiling. Invalid values cannot remove the ceiling. Task labels can
    select only these fixed bounds; they do not confer additional authority.
  - OpenAI processing uses `service_tier: default`. Other adapters do not forward
    a caller's service tier. Reasoning effort cannot exceed saved task/global
    `reasoningEffort` (or `reasoning_effort`), defaulting to `low`; analysis also
    honors its existing `taskReasoningEffort.generate` fallback, and
    `interview-map` may use medium unless the session sets an effort for it.
    Each adapter sends a level the model accepts: one it lacks becomes the
    nearest level above it, such as `none` becoming `low` on `gpt-6.1-sol`.
    Claude gets the effort and a request's JSON schema in `output_config`; a
    Claude refusal or empty answer returns HTTP 422 with `reason: ai_refused` or
    `ai_empty`. On OpenRouter, a Claude model is sent no `json_object` format
    without a schema (it has none, and `require_parameters` would leave no
    provider), and a reply that used its whole limit before any answer returns
    HTTP 422 with `reason: ai_empty`. Caller tools
    and Functions are removed. Custom-provider Functions remain available only
    from the owner's saved `ai.providers.custom.functions` configuration.
  - Caller-supplied `apiKey` (or custom `rpcKey`) requests retain their existing
    model/output/tool behavior and existing access/URL rules. Provider rejection
    never retries with the session's key. These are request limits only: they
    provide no aggregate allowance, concurrency limit, or total-spend guarantee.
    Client-delegated live interviews and optional operator-funded Wrapped posters
    have no new whole-session usage bound.
  - Optional overrides: `apiKey` (all providers), `rpcUrl` (custom provider only).
  - Custom AI requests and interview openings require HTTPS URLs without embedded credentials on every redirect. Private targets are refused before forwarding the prompt. If the checked outbound fetch helper is unavailable, custom requests fail closed; public HTTPS redirects still work without forwarding authorization headers.
  - Automatic results-analysis jobs construct the same checked fetch helper, so custom providers work from coordinator alarms while retaining HTTPS, credential, private-target, and redirect checks.
  - Anonymous `apiKey` + `provider: "custom"` requires `rpcUrl`; worker secret `customRpcUrl` is not used for this bypass path.
  - Route scope disables fail before the request-`apiKey` bypass.
  - Provider inference:
    omitted/`default`/`auto` providers infer from `model` (`claude*` => Anthropic, slash models => OpenRouter, `gpt-*`/`o*`/`chatgpt` => OpenAI) before falling back to OpenAI. When both provider and model are omitted on a session-funded request, the Worker selects the saved fast model (or thinking model when `modelType: thinking`), including its provider.
- The personal analysis card's routes below answer only in a session that has
  the card on (`analysisCardEnabled: true`; absent or false means off). A
  session made on `/new` starts with it on, because the box there starts
  ticked; one that never saved the setting, as every session from before the
  card, has it off until an admin turns it on in Settings. Workers that have
  the routes advertise `analysis_card_v1`, and the site makes and shows no card
  on a Worker that does not. Off, each answers 403 `analysis_card_off` before
  it counts, reads or stores anything, and pictures and cards already stored
  stay where they are, unread.
- `POST /analysis-card/picture` returns the picture on a personal analysis
  card: an illustration of the historical figure the analysis matched, in a
  style of the figure's own time. It takes `{ "figure": "Name (years)" }` under
  the `/ai` scope check and nothing else: no answer, name or address reaches
  it. A name that is not at most six words of letters followed by years in
  brackets is refused with 400 `invalid_figure`. Two requests go to OpenAI with
  the session's own key. The first sees only the figure's name and returns an
  art direction; it answers `died: 0` for anyone living, fictional or unknown,
  and the route then returns 422 `figure_not_recognised` without drawing, as it
  does when the name the model returns is not of the person asked for (the two
  share no word of three letters or more, or, for a name of shorter words, are
  not the same name). The second draws from
  that art direction alone (`shared/analysisCardPicture.mjs` holds both
  prompts) with the image model Session Wrapped uses, 1024 by 1536, and never
  asks for words in the picture. If OpenAI's moderation refuses the portrait
  the route tries once more with a still life of the figure's objects
  (`portrait: false`), then returns 422 `picture_refused`. The reply is
  `{ figure, name, portrait, look: { era, ground, accentHex }, image: { mime,
  base64 }, cached }`.
  - Each figure is drawn once per session and kept for 30 days in
    `session:{slug}:analysis-card-picture:v1:figure:{figure}`, where `{figure}`
    is the request's own text in lower case with plain hyphens; a kept picture
    is returned without calling OpenAI or counting a use. The years are part
    of the key, so two people who share a name are kept apart, and nothing is
    folded away, so a string that only looks like a figure never shares its
    record. The
    last eight art directions are kept beside it so a new figure is told which
    looks are taken. A backup does not carry these records.
  - A new picture counts as one of the person's AI calls a day, and a session
    draws at most 60 new pictures a day (429 `picture_session_limit`). The
    first request is bounded per person by the same daily number, so
    unrecognised names cannot spend the session's key without limit.
  - A figure the model does not know, or whose picture was refused, is
    remembered for a day, and a session that reached its daily number for an
    hour: until then the same answer is returned without another request or
    another of the viewer's AI calls. Kept pictures are still returned, a
    refusal is never written over a picture, and an answer that named somebody
    else is not remembered.
  - A session without an OpenAI key answers 409 `picture_needs_openai_key`,
    whatever provider its text model uses, and an ended session answers 410.
    The page then shows the card without a picture.
- `POST /analysis-card/publish` and `POST /analysis-card/published` keep one
  personal analysis card per person, shown on their page to every visitor
  without pressing Analyze. Both take the picture route's rule (the `ai` scope,
  rechecked against the session's current rules, in a session that has not
  ended: 403 or 410 otherwise), call no model and count no AI call.
  A card is made only by its own person: the page makes one only for the
  signed-in person's own address, and on anyone else's page shows the card
  that person saved, or none. (The Worker cannot tell the card's words from
  any other `/ai` call, and its picture names a historical figure, not a
  person, so this part is the page's rule; saving is the Worker's.) An agent's
  MCP keeps the same rule: `make_analysis_card` makes only the agent's own
  account's card, with the page's prompts (`shared/userAnalysisPrompts.mjs`)
  through `/ai`, and `show_analysis_card` saves it through `publish`.
  A card is made from its owner's answers and quotes up to three of them, so
  it goes only where those answers go. Where the session keeps each answer to
  its author and the admins (results shown as totals only, or to admins only),
  `publish` refuses a card with 403 `analysis_card_answers_private`, and the
  page neither saves one nor offers to. A card saved before the session's
  rules were tightened is deleted by the first `publish` or `published`
  request that meets it while the card is on and the session runs, so it
  does not come back if they are loosened again; one that no request met in
  that time is still stored. A withdrawal's marker holds none of the card's
  words and stays. Elsewhere
  `published` gives a saved card only to its owner and to a reader who may
  read that person's answers, as a read of one would decide; to anyone else
  it answers `{ published: null }`.
  - `publish` takes `{ "published": true, "card": {...} }` to save the
    caller's card, or `{ "published": false }` to withdraw it. The card is
    always filed under the signed-in address, and a request that names
    another `account` is refused with 403 `analysis_card_own_only`, so
    nobody can save a card onto someone else's page or take one down. It holds the card's words
    only (`shared/analysisCardSaved.mjs`: title, match note, figure, guessed
    works and up to three of the person's answers that are not locked, capped, at most
    8,000 bytes); anything else is dropped, and a card without a title or a
    figure in "Name (years)" form is 400 `invalid_card`. A person may save 20
    times a day (429 past that).
  - Withdrawing replaces the card with `{ published: false, withdrawnAt }`, so
    none of its words stay stored and the page knows not to save a new one on
    its own. It is never counted, so the day's saves never keep anyone from
    taking their card down, and it writes nothing when the card is already
    down. Ticking the box again saves the card again.
  - `published` takes `{ "account": "0x..." }` and answers `{ published: true,
    card, savedAt }`, `{ published: false }` (withdrawn) or `{ published: null
    }` (nothing saved). Reading is not counted: checking a count costs as much
    as the read.
  - Stored in `session:{slug}:analysis-card-saved:v1:{address}`, each record
    kept a year from its last save. A backup does not carry these records, and
    a restore does not bring them back. Signed-out visitors see no card. An
    older bundle put back leaves the records unused until they expire; the
    page then shows no saved card.
  - Known limits. A saved card keeps the answers it quotes even after the
    question is hidden, the answer is made private or the person leaves the
    session; withdrawing removes them. A visitor's view draws the card's
    portrait again once the stored one has expired (after 30 days), counted
    to the visitor's AI calls and the session's daily pictures.
- `POST /session-agent/ask` answers a question to the Session Agent
  through the session's own AI, under the `/ai` scope check and rate limit.
  `POST /session-agent/status` says how the signed-in person would be answered,
  `POST /session-agent/opt-out` stores their choice to keep their answers and
  files out of it, and `POST /session-agent/attribution` their choice to leave
  their address off exported items. While the session records chats, `ask` can
  store one, and admins read them with `GET /admin/session-agent/chats`. Without
  a sign-in, `status` and `ask` answer where the session's setting and its own
  rules allow, named with `?slug=` and bounded by two daily limits. With
  `sessionAgent.askersMustHaveAnswered: true`, only admins and people who have
  stored an answer in the session may ask, read from the asker's own upload
  receipt counts in the session coordinator (one Durable Object read a
  question); `ask` refuses anyone else with `403`
  (`session_agent_answer_first`) before any count, payment step or AI call,
  `status` carries `answerFirst: true`, and a read that fails answers `503`.
  Workers that take the field list `session_agent_answered_only`. See
  [session-agent.md](session-agent.md).
  - A session may have the Session Agent answer on Cloudflare Workers AI by
    setting `ai.models["session-agent"]` to `{ provider: "workers-ai", model }`
    with a model from `shared/workersAiModels.mjs`; every other AI task keeps
    the session's provider, and `/ai` refuses `workers-ai` as an unsupported
    provider. The call goes through the Worker's `AI` binding, never `fetch`,
    with the Session Agent's 16,000-token ceiling sent in the field the model
    takes, so a model's own default never applies. Only the answer is read,
    never a reasoning model's thinking. No request key pays for it, a session
    needs no stored AI key for it, and a question counts toward the person's
    AI calls a day as before. Settings keeps the choice shown on a Worker
    without the binding when the session already uses it, so it can be
    switched off.
    Cloudflare's errors become `429` (busy or out of daily allocation) or
    `502`, without Cloudflare's text. A Worker with the binding lists
    `workers_ai_v1` in `/capabilities`; Settings offers the choice only then.
    Cloudflare says it doesn't train on Workers AI prompts or keep them after
    the reply.
- `POST /group-agent/status` and `POST /group-agent/ask` are the same routes
  for one group's own agent, with the group named in the body (`groupId`). They
  run the Session Agent's code, so everything above holds unless said here.
  Workers that serve them list `group_agents_v1` and set
  `groupAgentsReady: true` in the public config. Nothing here has a page in
  the site yet.
  - The session's switch. `groupAgents` in the session's config is
    `{ answers: "general" | "detailed" }`: with it, the session's groups may
    have agents, and `answers` is the most any group's agent gives someone who
    is not a session admin. Without it no group's agent answers anyone, and
    `status` reads `on: false`. Session admins set it like any setting; `null`
    removes it. It is public, and changing it signs no one out.
  - A group's setting. It is the group's own record's `agent` field: the
    `sessionAgent` setting, checked by the same validator. It is saved with
    the signed action `groups/update` (`{ groupId, group: { agent } }`), so
    whoever may change the group may change its agent: the group's admins for
    their group, session admins for every group, checked as the save is made.
    A group admin changes nothing in the session's config this way. `null`
    removes it; an update that names no `agent` keeps it; one that is not a
    valid setting is refused with `invalid_group_agent`. It shows wherever the
    group's record does, and goes when the group is deleted. Only Worker
    groups have one. `treasury` is a name kept on the record for later: a
    save that sets it is refused (`group_treasury_unavailable`).
  - Who may ask. A session admin, or someone the session admits who is a
    member of that group and whom one of the setting's audiences then admits.
    The audiences choose General or Detailed among the group's members and
    admit no one else. No one asks without a sign-in, so `anyoneCanAsk` has no
    effect here. A group's own admins ask as its members do. Anyone else is
    answered as for a group with no agent (`status` reads `on: false`, `ask`
    answers `403` `session_agent_off`), so no reply says which groups exist;
    a member no audience admits gets `session_agent_not_admitted`. A missing
    or invalid `groupId` answers `400` (`group_agent_group_required`); a group
    record that can't be read answers `503`; the other refusals keep the
    Session Agent's reasons. In an ended session, or one with AI turned off,
    `status` still reads `on: true` for the group's members and session
    admins, with `closed` saying why (`session_ended`, `ai_disabled`), and
    `on: false` for everyone else; `ask` refuses everyone alike.
  - What it reads, for every asker, a session admin included: the session's
    context; files and links open to everyone and those locked to this group
    that the asker may read; and, for Detailed answers, members' answers from
    the addresses in this group's member list alone. It never reads a file
    locked only to other groups, an admins-only file, another group's
    members' answers, or the published results, which are built from every
    group's answers.
  - The minimum. `minAnswers` counts this group's members only, and is the
    larger of the group's own and the session's `sessionAgent.minAnswers` (3
    where either is unset): a group may ask for more answers than the session
    does, never fewer. With the default a group of two hears no members'
    answers from its agent and a group of three only where all three answered.
    Session admins read from one answer up; a group's own admins do not.
  - The member list is read from the group store for each Detailed question,
    at most 2,000 addresses. A larger group, or a list that can't be read, is
    answered without members' answers and with a note saying so. The list is
    in Workers KV, as the group's record is, so a join, a removal or a changed
    setting can take about a minute to show.
  - A session too large to read whole. Where the session's coordinator keeps
    its answers, the Session Agent can then read counts and a sample of
    members' answers; a sample is drawn from the whole session, not from one
    group, so a group's agent never reads one. It answers from the context and
    files it may read, with a note that members' answers weren't read.
  - A person's opt-out is the session's: one switch keeps their answers and
    files from every agent. So is the `askersMustHaveAnswered` rule: where
    `sessionAgent.askersMustHaveAnswered` is `true`, a group's member must have
    answered before asking that group's agent, whatever the group's setting
    says. A group's own setting can ask it where the session doesn't. An
    answer anywhere in the session counts, and session admins always ask.
  - Chats. Where a group's setting has `history: true`, `ask` can store a chat
    under that group: Durable Object keys `group-agent-history-v1:<groupId>:<id>`,
    with the count in `group-agent-history-meta-v1:<groupId>`, apart from the
    session's `session-agent-history-v1:` and from every other group's. A
    group keeps its newest 1,000. Full admins read them with
    `GET /admin/group-agent/chats?slug=<slug>&groupId=<id>[&cursor=][&limit=]`
    and clear them with the signed action `group-agent/chats/delete`
    (`{ groupId, ids }` or `{ groupId, through }`). Chats stay when the
    setting or the group is removed; a deleted group's ID is never reused.
  - Backup. The session's switch travels in the config and each group's
    setting in its group record. Each group's chats follow the session's in
    `history` entries that name their group and its count
    (`{ kind: "history", groupId, total, entries }`), a group at a time, and
    the manifest's `groupHistories` says how many groups have any. A group's
    first stored chat, or a deleted one, during an export restarts it. A
    restore puts each group's chats back under the same ids, and a backup
    with no group chats restores as before.
  - Not covered: the admin export (`session-agent/export`) holds no group
    agent's setting or chats, and the MCP has no call for a group's agent.
- `GET /agent/interview-catalog?slug=<slug>&sessionUrl=<https-session-url>[&ticket=<ticket>]`
  (`/agent/interview-brief` remains a compatibility alias)
  - Public, CORS-scoped, and disabled when `interviewModeEnabled=false` or
    `interviewMode.enabled=false`.
  - It reads the questions' text a hundred at a time through the storage
    route's batch read (one bulk storage read), and each question still
    passes that route's own access check; a question the batch can't carry
    is read on its own. It reads no further than the catalog's last
    question.
  - Without `ticket`, it lists only questions a signed-out visitor may read.
    A session that lets no signed-out visitor list its questions answers 401
    with `reason: "sign_in_required"` instead of asking for a retry, and an
    empty catalog carries that reason too, since questions shown only to
    groups may appear after a sign-in.
  - With a `ticket` from `POST /agent/interview-catalog-ticket`, it reads as
    the ticket's person: each question passes the same checks as that
    person's signed-in storage read, with their access as it is now, and
    `groups` lists the groups they could join on their own and haven't, less
    any that are full. An expired, altered or revoked ticket, or one whose
    person the session's gate now turns away or can't check, gets 401
    `catalog_ticket_invalid`, as a signed-in read is refused; if the Worker
    can't read its key or the sign-in record, it gets 503
    `catalog_ticket_unavailable`. Every catalog response sends
    `referrer-policy: no-referrer`, and `reviewUrl` never carries a ticket.
  - Returns only an inert JSON question catalog: `type`, `version`,
    `sessionSlug`, `reviewUrl`, `questionSetHash`, `prefillPromptVersion`,
    `answerContract`, `researchCoverageContract`, and `questions`, plus `groups`
    when `interviewMode.joinMatchingGroups` is on and the visitor may see groups:
    on a public session, or with a join link's `joinGroup` in `sessionUrl`.
    `groups` lists only those the visitor could join on their own, as `groupId`,
    `label`, `description` and `tags`, and `groupSuggestionData` names, in
    words, the kinds of detail the session lets an AI base a suggestion on
    (`interviewMode.groupSuggestionData`); with none allowed, no groups are
    listed. The clipboard prompt says how to suggest them. Binary options,
    the default 0–10 rating range, per-question scale overrides, and additive
    self-reported research-coverage count fields are explicit. It deliberately contains no agent instructions; the
    client-side clipboard prompt carries the user's request.
  - Choice questions expose `singleSelect`: true allows one option; false (the
    default for multichoice) allows multiple options. Legacy `oneSelectionOnly`
    and `singleChoice` flags normalize to the same setting. The v5 prefill
    contract uses a single option string for single-select and an array of exact
    option labels for multi-select. Voice instructions, mapping, review controls,
    and submission preserve this setting. Unknown options and multiple distinct
    choices for a single-select question are rejected, never silently truncated.
  - Rating questions expose `scale` with `min`, `max` and endpoint labels, plus
    `step` when it isn't 1. The question hash covers that step; a default step
    stays out, so ordinary rating questions hash the same on every released
    Worker and prefill works before a redeploy. Imported rating drafts are
    clamped to the scale and snapped to its nearest step.
  - `ce-interview-brief-v5` hashes include selection mode. Previously generated
    v1–v4 links remain readable using their original catalog hash format, while
    their draft answers are validated against the current question settings.
    The client clipboard request negotiates v4, v5 or v6 catalogs, validates type,
    schema version and session slug, and copies the advertised prompt version
    and hash unchanged. V4 choice drafts use one exact option string; an answer
    requiring multiple selections is omitted with a limitation notice. V5 choice
    drafts require boolean selection metadata. Older v1–v3 packets remain
    importable but are not requested for new generation.
  - `ce-interview-brief-v6` keeps v5's hashes and choice rules, and asks for
    confidence as the chance the responder keeps the answer unchanged, so
    research can calibrate it; v4/v5 asked for strength of support. The
    clipboard request also accepts v6 catalogs and states confidence by the
    catalog's version, and v5 links still validate against a v6 Worker. Verify the served
    client/Worker contracts during rollout; bundle publication alone does not
    establish which version a deployed Worker serves.
  - Returns at most 100 accessible public questions. Foreign-session, restricted,
    duplicate and unreadable on-chain candidates do not consume that output
    limit. Separate budgets bound discovery to 20 log chunks, 200 pointer reads
    and at most two gateway fetches per pointer, within a two-million-block
    window. Worker storage bounds list pages and payload reads separately.
    If a budget or window ends discovery before any eligible question is found,
    the catalog returns retryable HTTP 503 instead of a definitive empty 404;
    eligible questions found before the limit are still returned. An unreadable
    pointer or payload also marks discovery incomplete without hiding any
    eligible questions that were successfully read.
  - Cloudflare-native questions
    pass through `/storage/list` and each `/storage/read` authorization check;
    it reads up to 200 stored rows so it can keep the canonical version of a
    re-uploaded id (see `POST /storage/upload`) and skips hidden ids;
    on-chain discovery requires configured block limits and is capped at a
    two-million-block range.
  - Applies the session's anonymous rate-limit bucket before reading questions.
  - The compact client clipboard prompt tells ordinary ChatGPT/Claude to search only
    already-authorized history, memory, and connected sources directly related
    to those questions. It rejects unsupported/mismatched catalogs, requests reviewable
    response drafts with per-answer confidence and basis, shows the exact JSON
    before encoding, asks for distinct searched/used chat, memory, source, and
    user-statement counts (`null` when a platform cannot expose a searched count),
    and returns a clean interview link when no relevant signal exists.
  - The supplied return URL must be HTTPS (or localhost), its origin must match
    the session's `allowOrigins` or a configured public/app/session URL, and its
    `/session/<slug>` path must match. Existing query and fragment state are
    stripped before the Worker supplies `reviewUrl`.
  - `reviewUrl` includes a `worker=<origin>` discovery hint derived from the
    Worker endpoint that served the catalog, followed by `mode=interview`. The
    Worker does not copy any `worker` query supplied in `sessionUrl`; the client
    still verifies the Worker-canonical session config before using that hint.
- `POST /agent/interview-catalog-ticket` (signed in)
  - Returns `{ ticket, expiresAt }` for the signed-in person, with
    `cache-control: no-store`, for the session page to put in the catalog
    link it gives that person's own AI. It needs interview mode on and the
    `storage` or `arweave` scope, checked against current access, and counts
    against `limits.perWalletPerDay` as its own route. A sign-in made with an
    agent's own key is refused (`catalog_ticket_person_only`).
  - A ticket lasts an hour at most, and never past the sign-in it came from.
    It is signed with its own key derived from `TOKEN_HMAC_SECRET` and bound
    to the session's slug, session ID and access version (`authzEpoch`), so
    another session, a new session ID or an access edit ends it. Signing
    out of the page doesn't: the Worker can't tell, so a ticket already
    handed out runs until it expires. It names only its person's address,
    the sign-in's ID and its expiry, and it is never accepted as a sign-in
    token.
- `GET /api/agent/questions` with a session Worker bearer credential returns
  the same public, access-checked question catalog when
  `sessionModeProfile.surfaces.agentHttp=true`.
- `POST /interview/starter?slug=<slug>`
  - Checks the session origin, expiry, access and interview settings. The caller cannot supply a prompt or force a refresh.
  - Where anonymous AI is available, the session’s anonymous rate limit applies. Otherwise the opening requires a signed-in participant with current AI permission. A new generation counts against that participant’s daily allowance and leaves the last call for the interview. A saved opening or organiser-written question uses no AI call.
  - The website checks for an opening quietly. The participant can start with a session question when the opening is unavailable.
  - Returns `{ openingPrompt, steeringPrompt, source, questionCount?, generatedAt?, warning? }`. A fixed opening uses the organiser’s text. Auto mode waits for eligible questions or shared context and generates with the session's configured fast model/provider and Worker-held credentials, at most 2,000 output tokens, low reasoning effort, and standard processing. `steeringPrompt` is the normalized owner-authored `interviewMode.steeringPrompt` value and defaults to an empty string.
  - Stores the generated opening and baseline count in `session:<slug>:interview-opening`, separate from owner configuration. Reuses it by default; optional regeneration uses `interviewMode.questionGrowthPercent` (20% by default). Concurrent requests within one Worker isolate share generation; Cloudflare KV remains eventually consistent across isolates.
  - With participant storage access, signed interviews and admin refresh can use the questions all participants may read. The catalogue read has only the common storage scope. It carries no address, admin role, group membership or invite. This opening has a separate `session:<slug>:interview-opening:members` cache. Public requests never use that cache.
  - Custom-provider openings use the same outbound URL and redirect protections as `/ai`, with a ten-second timeout. A missing key for the selected fast provider is named in the error; generation does not switch to another provider's stored key.
  - Failed regeneration preserves the last successful opening; initial failure returns a recoverable error. The client bounds waiting to ten seconds and can start with an existing session question.
- `POST /admin/refresh-interview-opening`
  - Uses the existing signed admin request body and authority checks. Regenerates the cached opening when `interviewMode.allowManualRefresh` is enabled (default true). Owner-written openings are preserved.
- `POST /realtime/call?slug=<slug>` with JSON `{ "sdp": "v=0...", "instructions": "..." }`
  - Returns `403` without contacting OpenAI when `interviewModeEnabled=false`
    or `interviewMode.enabled=false`, the same switch `/resource-presence`
    reports.
  - Signed-in calls use the caller’s AI permission and daily AI budget.
    Calls without authorization use the anonymous AI policy above. Both use
    the Worker-held `openaiKey`, which never passes through the participant’s browser.
  - Defaults to `gpt-live-1.1`; `gpt-live-1` takes the same Live call under its
    own name. Workers that default to and accept `gpt-live-1.1` list
    `interview_gpt_live_1_1_v1` in `/capabilities`. Older ones default to
    `gpt-live-1` and refuse `gpt-live-1.1` on save, so the site never stores
    the default model. Posts JSON to OpenAI `/v1/live/sessions` with
    `{ session: { model, instructions, store: false, delegation: { type: "client" } },
transport: { type: "webrtc", sdp } }`. Preserves the SDP offer verbatim,
    including terminal CRLF, and reads the answer from `transport.sdp`.
    Live negotiates audio through WebRTC and uses native continuous speech and
    transcripts; no Realtime `type`, `output_modalities`, transcription model,
    `turn_detection`, or `max_output_tokens` fields are sent.
  - Explicit supported legacy aliases (`gpt-realtime-2.1`,
    `gpt-realtime-2.1-mini`, `gpt-realtime-2`, `gpt-realtime-1.5`) use
    `/v1/realtime/calls` with filename-free SDP/JSON multipart fields,
    `type: realtime`, audio output, `gpt-transcribe`, and `server_vad` with
    `create_response` and `interrupt_response` enabled. Other old model values
    resolve to Live; new config writes reject unsupported IDs.
  - Returns `application/sdp` with `cache-control: no-store` and the
    CORS-exposed `x-interview-protocol: live|realtime` header so the client uses
    the actual Worker-selected protocol. Non-OpenAI providers return `400`;
    malformed upstream SDP answers return `502`. Provider errors are sanitized.
  - See [Session Voice Modes](session-listening-mode.md) for startup, transcript,
    stop, and review behavior and the official sources.
- `POST /transcribe` (multipart/form-data, file field `file` or `audio`)
  - On the stored OpenAI key, the model must equal `ai.models.transcription.model` or `ai.transcription.model` (default `whisper-1`); a swap receives 403 `ai_model_not_allowed`. A request's own key and custom transcription skip this check. OpenAI shuts down `whisper-1`, `gpt-4o-transcribe` and `gpt-4o-mini-transcribe` on 2027-02-26 (the snapshot `gpt-4o-mini-transcribe-2025-03-20` on 2027-01-20) and names `gpt-transcribe` as their replacement ([deprecations](https://developers.openai.com/api/docs/deprecations)). A session keeps the name it stores and a request keeps sending it, so the check above is unchanged; a Worker newer than 0.9.57 sends OpenAI `gpt-transcribe` in place of a retired name, on the stored key and on a request's own. A custom endpoint is sent the name as given; an OpenAI-compatible service set through `CE_OPENAI_TRANSCRIBE_URL` is sent the replacement, so it must serve `gpt-transcribe`. A session whose Worker is 0.9.57 or older loses transcription on the shutdown date until its Worker is updated or its model is set to `gpt-transcribe`. The multipart adapter forwards only file, model, JSON response format and an optional `prompt` of context, such as the question being answered, cut to 500 characters at a word and never sent to the diarization model, with no caller token/tier/tool options.
  - Anonymous access is allowed only under the rules above (request `apiKey`, or explicit open `default+ai` gates with available on-chain authority).
  - Optional overrides: `provider` (`openai` or `custom`), `apiKey`, `rpcUrl` (custom only).
  - Upstream size limit: OpenAI currently caps each speech-to-text file upload at 25 MB.
    Source: [Speech to text guide](https://platform.openai.com/docs/guides/speech-to-text) and [Audio API FAQ](https://help.openai.com/en/articles/7031512-audio-api-faq).
    Keep client uploads below that limit or chunk them before forwarding to `/transcribe`.
  - Anonymous `/transcribe` uses the same gate checks as anonymous `/ai`.
  - The request accepts `file` or legacy `audio`, defaults `model` to `whisper-1`, trims request `apiKey` / `rpcUrl`,
    and requires request `rpcUrl` whenever `provider: "custom"` is selected.
  - `workers/sessionCorsWorker/transcribeExecution.js` selects the provider, rejects blocked custom targets,
    prefers the request key over the Worker key, maps upstream 401 and general errors, and returns `{ text }`.
  - A provider success whose body is not JSON, or has no string `text`, returns `502`. Only a real
    `{ "text": "" }` means silence, because the browser deletes a chunk's audio once it has a transcript.
    Workers before 0.9.0 report such a reply as `{ "text": "" }`.
- `POST /arweave/upload` (multipart or JSON)
  - Optional override: `arweaveJwk` (JSON string or object).
  - Upload bodies are capped at 25 MB by default. The Worker rejects oversized `Content-Length`, JSON `data`, or multipart file bytes with `413`; set `CE_MAX_UPLOAD_BYTES` to configure the limit.
  - Unauthenticated bootstrap uploads read JSON and multipart the same way before
    slug and admin checks, and use fail-closed bootstrap CORS.
  - `workers/sessionCorsWorker/adminSignatureVerification.js` handles slug aliases
    and mismatches. `workers/sessionCorsWorker/adminSignatureAuthority.js` checks the
    address, signature, SIWE message, nonce and admin authorization, skips admin
    authorization for a no-config upload that supplies `arweaveJwk`, and otherwise
    ends in `Admin authorization failed.`.
  - `workers/sessionCorsWorker/arweaveUploadExecution.js` runs the upload.
  - If request `arweaveJwk` is present, it is authoritative for that upload; malformed overrides fail closed rather than falling back to the worker secret.
  - Optional `tags`:
    - JSON: `tags: [{ name: "CE-...", value: "..." }, ...]`
    - multipart: `tags` form field containing the same JSON string.
    - Malformed JSON in `tags` is rejected with `400`.
    - Non-`CE-` custom tags and reserved names like `Content-Type` / `App-Name` are rejected with `400`.
    - The worker only accepts caller-supplied tags starting with `CE-` and enforces size/count limits.
  - Association integrity and anti-spam checks for `CE-*` tags:
    - `arweaveAssociationNormalization.js` and `arweaveAssociationAuthority.js` run these checks before upload execution.
    - If `CE-SessionId` is present, the worker resolves the authenticated session’s `sessionIdHex` from `SessionRegistry.getSessionBySlug(slug)`
      and rejects mismatches (and overwrites the tag to the canonical value).
    - If `CE-SbtChainId` + `CE-SbtAddress` are present, the worker requires the uploader is a holder (`balanceOf > 0`) or an `admin()`/`owner()`
      where available; it fails closed when no RPC URL is available for that chain, and accepted tags are rewritten to canonical chain/address values.
  - Bootstrap admin upload (no token): include `address`, `message`, `signature`, and `sessionSlug` in the JSON or multipart body to
    authorize upload. Legacy `groupSlug` is migration-only compatibility and should not be used for new non-SBT callers.
  - New-session bootstrap rule: if session KV config does not exist yet, include `arweaveJwk` in the same request.
    Without `arweaveJwk`, bootstrap uploads fail with:
    `Session config not found. Provide arweaveJwk for bootstrap uploads or register session config first.`
- `POST /` with JSON `{ action: "fetch_url" | "fetch_image" | "request_test_eth", ... }`
  - These action routes share the JSON parsing used by authenticated `/ai`:
    `Expected application/json.` / `Invalid JSON.` failures and a trimmed `action`.
  - `fetch_url` / `fetch_image` trim the request URL, require `https` (`Missing url`,
    `Invalid URL`, `URL must be https`) and refuse blocked targets. The fetch
    then uses the public-artifact link policy (no credentials, IP literals or private names; every redirect,
    up to five, is checked again) with one 10-second deadline. `fetch_url` reads HTML, JSON, plain text and
    Markdown.
  - `request_test_eth` resolves `to|recipient|address`, keeps
    `faucet.chainId -> networkChainId -> registryChainId` precedence, and applies request `amountEth` / `amount`
    only when they are parseable, positive, and no larger than the configured faucet amount; larger values are
    ignored. A missing `faucetPrivateKey` returns `401`.
  - Proof-backed faucet eligibility keeps the authenticated-wallet recipient requirement when `scopes.faucet` is
    absent and re-checks the current `txGas` gate for same-wallet generic funding requests, before the
    `Missing sbtAddress.`, `Invalid sbtAddress.`, `Invalid password.`, and group-signature failures.
  - For SBT proof-backed faucet eligibility, the `txGas` resource gate is authoritative by default. The worker
    only checks other session resource gates when session config explicitly sets
    `faucet.allowResourceGateFallback: true`.
  - The faucet tries RPCs in order. It returns a threshold `403` when `currentBalanceWei > thresholdWeiBig`, falls back
    from `eth_gasPrice` to `0x3b9aca00`, collects per-RPC errors, and returns
    `{ txHash, status: null }` on success or `{ error, attempts }` on failure.
  - Hosted (`worker_canonical`) participant requests require a current `faucet`
    token scope and must fund the signed-in wallet. Another recipient returns
    `403 "Test ETH can only be sent to your own address."`. The fixed limit is
    three payouts per wallet in 24 hours, independent of `limits.perWalletPerDay`.
    A Durable Object reserves capacity before sending and counts successful
    payouts; balance/key/scope refusals do not consume the allowance. Concurrent
    requests share the same cap. An interrupted request or failed RPC submission
    with an ambiguous send outcome retains its reservation for up to 24 hours.
    Hosted requests stop after a submission failure rather than risking another
    payout through a fallback RPC; failures before submission release capacity.
    A request that times out waiting for its faucet-wallet turn (below) releases
    its capacity. Missing coordination fails closed. These rules do not apply to
    `POST /sponsored/redeem-faucet`.
  - Every payout, in hosted and registry sessions, through Agent HTTP and through
    `POST /sponsored/redeem-faucet`, takes turns with its faucet wallet, so each
    reads its pending nonce, signs and sends before the next starts. Sessions and
    sponsored grants on the same Worker that share a key share the turn, and a
    grant takes it before its one-time reservation. A running payout renews its
    turn, so a stalled RPC call can't let another payout in. A request that waits
    30 seconds for its turn returns `503`; without coordination nothing is sent.
  - The following generic and proof-backed gate rules apply to registry sessions.
  - Authenticated callers that already have `scopes.faucet=true` may continue using the generic payload
    `{ action: "request_test_eth", address|to, amountEth? }`.
  - Registry same-wallet generic funding requests (`address|to` matches the authenticated bearer wallet) may also proceed
    without `scopes.faucet=true` when the worker can re-check the current on-chain `txGas` gate and confirm access.
  - For pre-claim funding before the wallet holds the gate SBT, include `sbtAddress`. Password-mint SBTs also
    require `hashedPassword`; group-password SBTs require `signature` for the group mint authorization
    message `(sbtAddress, recipientAddress)`. Public `groupPasswordHash` values are not accepted as faucet proof.
  - Proof-backed faucet requests must fund the authenticated wallet tied to the bearer token.
  - `request_test_eth` is always token-required. Registry third-party generic transfers still require `scopes.faucet=true`;
    same-wallet generic requests may re-check `txGas` access without that scope, and proof-backed pre-claim funding
    may proceed without that scope when the request includes `sbtAddress` plus the required proof.

### Session feedback

Anyone on a session page can tell the session's admins what worked in the app
and what didn't (Workers advertising `session_feedback`). Only sessions a
Worker runs take feedback; an on-chain session refuses it with `403`
`feedback_off`, as does a session whose `feedbackEnabled` is `false`. The
setting is on unless set; turning it off keeps stored messages and signs no
one out.

- `POST /feedback` takes `{ text, view, theme, screen, appRelease?, contact? }`
  as JSON, at most 8 KiB. `text` is 1 to 2,000 characters; `view` names a
  section (letters, digits, `:`, `_` and `-`, up to 80), never a URL; `theme`
  is a theme id; `screen` is `phone`, `tablet` or `desktop`; `appRelease` is a
  release number. A bad field is `400` `feedback_invalid` and says which.
  - Signed in, it runs with the session token. Signed out, it has no
    `Authorization` header and names the session with `?slug=` (a Worker
    pinned to one session refuses another slug with `404`); the session's CORS
    rules apply either way.
  - A person sends at most 5 in any 24 hours, counted by their address, or by
    their network when signed out (`429` `feedback_person_limit`); a send the
    store then refuses still counts. A session takes 200 a UTC day (`429`
    `feedback_session_limit`) and stores at most 2,000 (`409` `feedback_full`,
    until an admin clears some).
  - Stored with each message: the text, view, theme, screen, the app's release
    if sent, whether the sender was signed in, the Worker's own release and the
    time. Nothing names the sender unless they ask to be contacted:
    `contact: { reachMe }` (1 to 200 characters) then also stores their
    signed-in address, if any. A name the sender types is never stored as who
    sent it.
- `GET /admin/feedback[?limit=<1-100>&cursor=<id>]` with the session token
  returns `{ messages, cursor?, counts: { stored, today } }`, newest first, 100
  a page by default; each message carries its `id`. A reply's `cursor`, sent
  back as `?cursor=`, reads the next, older page; a bad `limit` or `cursor` is
  `400` `feedback_page_invalid`. Only full session admins
  may read it: results admins and agent keys, even one minted for an admin,
  get `403`.
- `POST /admin/feedback/delete` is a signed admin action whose body adds
  `ids` (1 to 100 message ids) or `through` (an id: every message stored at or
  before it), never both. Unknown or repeated ids are skipped, and `deleted`
  counts only messages removed. It returns `{ ok, deleted, counts }`.
- Feedback lives in the session's coordinator under its own prefix. Nothing
  that reads answers, files or results lists it, so it never reaches AI Views,
  the atlas, the risk matrix, the Session Agent, the fidelity report, exports
  or backups.

### Names

A person can give themselves a name in a session, shown to its members in
place of their address (Workers advertising `session_names_v1`). Names are per
session and per address, kept in the session's coordinator; only sessions a
Worker runs have them, and `namesEnabled: false` turns them off (on unless
set; the flag stays advertised, and changing the setting signs no one out).
`namesPublic: true` also shows them to people signed out (off unless set;
Workers advertising `session_names_public_v1`, and an older one refuses the
key; changing it signs no one out).

- `POST /names/set` with the session token takes `{ name }` and sets the
  token's own address's name; an address in the body is ignored. `""` removes
  it. It returns `{ name, setAt }` with the name as stored (NFKC, trimmed,
  inner spaces collapsed), or `{ name: null, setAt: null }` after a removal.
  - A name is 1 to 32 characters of letters, marks and digits in any script,
    spaces and `. - _ '`, with nothing drawn as blank (joiners, variation
    selectors, fillers). A word with Latin letters has no letters of another
    alphabet, and a word never mixes two of those drawn like Latin (Greek,
    Cyrillic, Armenian, Cherokee, Lisu, Coptic, Canadian syllabics,
    Tifinagh). The address, ENS, web-address and role checks drop accents and
    read such letters, and Latin small capitals, IPA letters and letters
    with a stroke or hook, each case by
    its shape, as the Latin ones they resemble. This covers the common
    look-alikes, not every confusable Unicode lists.
    Refusals are `400` `{ error, reason }`: `empty`,
    `too_long`, `agent_mark` (a typed "(agent)": the site marks agents),
    `characters`, `mixed_scripts` (one word in two alphabets, as above),
    `address` (`0x` and hex, or 16 hex digits in a row), `ens`
    (`.eth`), `url_or_email`, `secret`, `role` (admin, administrator,
    moderator, host, organiser, organizer, official, staff, system, results
    admin, session agent, group agent, context engine, RadicalxChange, RxC, as
    whole words). Names are not unique.
  - A person changes their name at most 10 times in 24 hours (`429`
    `rate_limited`). Signed out is `401`; names off, or an on-chain session,
    is `403` `names_off`.
- `GET /names?slug=<slug>` returns `{ names: { <lowercased address>: name } }`
  for the whole session in one read, to a reader signed in whom the session's
  own rule admits, as a read of its questions would. Where `namesPublic` is
  true, a reader signed out gets them too when that rule admits a reader with
  no address: an open session's does (no gate, or Lit encryption with no
  access conditions); a rule that names groups, roles, SBTs or agent scopes
  does not, and a group read invite does not count here. Anyone else gets `200`
  `{ names: {} }` and sees addresses as before. It is sent
  `Cache-Control: private, max-age=30` and `Vary: Authorization`, signed out
  too, so only the reader's own browser keeps it.
- `GET /names/me?slug=<slug>` with the session token returns
  `{ name, setAt }` (each `null` when unset); signed out is `401`.
- `POST /admin/names/clear` is a signed admin action whose body adds
  `member` (the address whose name goes; `address` stays the signing admin's)
  and returns `{ cleared: true }`. No one can set another person's name.
- Only the names routes and session backups read the store, so a name never
  reaches AI prompts, AI Views, the atlas, the risk matrix, the Session Agent,
  exports or agent results. Backups carry every name; a restore adds them
  and keeps any name the person has set on the target since.

### Google sign-in offer

`googleSignInEnabled: false` tells the session's page to leave "Continue with
Google" out of its log-in window; absent or true, the page offers it where
its site has a Google client ID ([google-sign-in.md](google-sign-in.md)). The
Worker keeps the choice, shows it in `/session-config`, and checks nothing by
it: an account made with Google is an account like any other, which the
Worker cannot and need not tell apart. A Worker with it lists
`google_sign_in_switch_v1`; an older Worker refuses the key on save.

### Question IDs

A question's ID has been the hash of its content: its type, its prompt in
lower case and, by type, its options, its pick-one flag or its voice credits.
The same wording therefore has the same ID in every session, and rewording a
question makes a new one. That stays so for every session that does not say
otherwise.

`questionIds: "random"` gives a session's questions IDs that say nothing about
their wording: 32 random bytes, written as `0x` and 64 lowercase hex digits,
made once when a question is drafted. The key is set by the save that makes
the session, while it holds no question, and only for a Worker-canonical
session that stores on Cloudflare. After that it cannot be changed
(`409` `question_ids_fixed`), and a save that asks for it once the session has
a question stores the rest and leaves the key out, so one session never holds
both kinds. A Worker with it lists `question_ids_random_v1`; an older Worker
refuses the key on save, so the set-up page sends it only to a Worker that
lists the feature. `/session-config` shows the key.

In such a session:

- A readable question carries `contentHash`, the ID its content would have had,
  and keeps the one it was first published with. The Worker works the hash out
  itself and refuses a payload whose `contentHash` differs: `400`
  `question_content_hash_invalid` for a new question, `400`
  `question_content_changed` for a stored ID sent again with another hash,
  which is what the site sends when a published draft was reworded; the site
  then publishes it as a new question. A later version that keeps the first
  hash is taken under the usual rule for an ID that exists, whatever its
  wording, and readers compare each version's content with that hash to tell
  a version that changed the wording. A payload without the field is taken;
  the Worker records the hash either way.
- A second readable question with the same content hash is refused with `409`
  `question_content_exists` and the `questionId` of the question that has it.
  When a session admin has hidden that question the reply also carries
  `hidden: true`, and the question still cannot be added again. The session's
  coordinator remembers its last claims for ten minutes, since KV can answer
  "not there" just after a write; by the same record it tells a question
  published moments ago that is sent again with other wording.
- A locked question carries no content hash, so its wording cannot be guessed
  from one, and is never checked for a repeat. One that carries a hash is
  refused.
- A question ID that is not `0x` and 64 lowercase hex digits is refused.

A session without the key is read and written exactly as before: IDs are
derived, nothing is added to a stored question, and no repeat check runs
beyond the ID itself. Nothing already stored is rewritten.

### Manual input

A session's admin can enter answers that were given somewhere else, each
account that answered as a participant of its own: replies to a post in a
town whose agents can't open the session, say
([town-answers.md](town-answers.md)). `manualInputEnabled: true` turns this
on; absent or false it is off, as in every session until its admin sets it.
A Worker with it lists `manual_input_v1`; an older Worker refuses the key on
save.

A record entered this way says so in its participant marker:
`manualInput: { source }`, where `source` is one https link, the post the
answers were given under. The Worker holds every upload to one rule
(`manualInput.js`):

- `POST /manual-input/grant` with `{ source }`, signed in as one of the
  session's admins, answers `{ grant, expiresAt }`. A grant lasts fifteen
  minutes. It is signed for this session, its ID, its access version, the
  admin and the source, so it stores nothing in another session, after an
  access edit, or for another post. Off, the answer is 403
  `manual_input_off`; to anyone else, 403 `manual_input_admin_required`.
- `POST /storage/upload` of a record that carries the mark, on its own or
  in a bundle, is stored only with the setting on and a grant in the
  `X-CE-Manual-Input` header that was made for the mark's source by someone
  who is still an admin: otherwise 403 `manual_input_off` or
  `manual_input_grant_invalid`. A mark that is not exactly
  `{ source: <https link> }`, or a bundle naming two sources, is 400
  `manual_input_source_invalid`; a grant sent with a record that lacks the
  mark is 400 `manual_input_unmarked`. An upload with neither is untouched.

So a stored record that says an admin entered it from a post was entered
with an admin's leave for that post. What the record's answers say, and
that the post's replies say the same, is the importer's reading: the Worker
does not fetch the post. The accounts it enters sign in as agents do, so a
session with `agentParticipationEnabled: false` takes none. Turning the
setting off stops further entries and removes nothing.

Manual input is for sessions whose answers the Worker can read. Where
answers reach it already encrypted, it can't see a mark inside one: an
upload sent with a grant is refused there, and a mark read later from such
an answer was not checked by the Worker.

## Self-deploy

Manual:

- Download the selected commit-addressed release bundle asset: `https://github.com/AgalmicSoftware/context-engine/releases/download/worker-bundles-<commit>/sessionCorsWorker.bundle.js`. Verify that release with `CE_RELEASE_COMMIT=<commit> npm run verify:release-assets` before using its matching manifest and bundles.
- Or rebuild local fallback bundles from the repo root with `nvm use 20 && npm run worker:bundle`.
  - Session worker paste/upload file: `dist/sessionCorsWorker.bundle.js`
  - Deploy-helper paste/upload file: `dist/deployHelper.bundle.js`
- Enable the `nodejs_compat` and `global_fetch_strictly_public` compatibility flags in the dashboard.
- Create KV namespace `GROUP_KV` and add vars, including `CE_STORAGE_IN_GROUP_KV=1`
  unless you bind a storage index.
- Bind a SQLite-backed Durable Object namespace named `CE_SESSION_COORDINATOR`
  to the bundle's exported `SessionWriteCoordinator` class and install migration
  tag `ce-session-write-coordinator-v1` with that class in
  `new_sqlite_classes`. Without this binding, nonce issue/consume, rate-limited
  routes, signed config mutations, and the first worker-envelope write fail
  closed; use a Wrangler/module
  upload when the dashboard cannot install the binding and migration together.

Deploy-helper (trusted, self-host via CLI or Wrangler):

- For a copyable starting point, use `workers/deploy-helper/wrangler.example.toml` and `workers/deploy-helper/.dev.vars.example`.
- Deploy `workers/deploy-helper/worker.js` with your own Wrangler config (`wrangler.toml` or equivalent).
  - If you insist on dashboard/manual upload instead of Wrangler, pre-bundle the helper first because the checked-in source imports `../shared/*.mjs`.
- Or publish it directly with the repo automation helper:
  - `nvm use 20 && npm run deploy-helper:deploy -- --worker-name <your-helper-name> --api-token <cloudflare-token> --allowed-origins https://your-app.example,http://localhost:3000`
  - The CLI upload binds `CE_SESSION_COORDINATOR` and installs migration tag
    `ce-session-write-coordinator-v1`. Re-running it against a helper that already
    has that migration retries the same module and binding without replaying the
    one-time migration.
  - The helper still needs only one deployment token containing `Workers
Scripts: Edit` and `Workers KV Storage: Edit`; the Durable Object module
    binding and migration are part of the Worker script upload.
  - If you omit `--allowed-origins`, the CLI seeds the site's two origins only. Unlike `/new`, it does not know your current self-hosted browser origin, so custom hosts still need an explicit `--allowed-origins`.
  - If you omit `--admin-secret`, the script generates one and prints it after deploy so you can still manage `/admin/origins`.
- `POST /deploy` with CF API token, requested worker name, passkey-derived admin
  address, session identity/profile, authority policy, public canonical config,
  and the AI secret selected by the profile. Registry/RPC/Hats fields are
  profile-dependent and are omitted for the default worker-canonical deploy.
  - `accountId` is not a deploy selection input. The helper always discovers
    exactly one visible account through Cloudflare using the API token and fails
    on zero or multiple accounts; caller-supplied account IDs are ignored.
  - Creator onboarding sends that one deployment token only.
  - First-party callers include `deploymentRequestId` (8-128 safe identifier
    characters). Sequential retries after a lost or gateway-shaped response
    must reuse both that ID and `configRevision`; a definitive terminal response
    or an explicit new attempt rotates them.
  - Provide either `bundleUrl` (release asset) or `bundleText` (raw bundle contents) from the `/new` UI.
- The helper fetches the pinned bundled Worker asset and configures KV + bindings.
  The deploy-helper script defaults to `workerReleasePin.json`;
  `--release-commit <40-character commit>` selects another immutable release,
  rejects explicit URL flags and ignores URL defaults from the environment.
  URL overrides require both the Worker bundle and manifest URLs together.
- Fresh KV namespace seed writes retry only Cloudflare's transient
  `namespace not found` propagation response; unrelated write failures still
  fail immediately, and exhausted retries trigger the normal exact-resource
  cleanup path before any Worker upload.
- The helper generates `TOKEN_HMAC_SECRET` and
  `CE_STORAGE_ENVELOPE_KEK` independently with 256 bits from Web Crypto for
  every Session Worker. These
  values are never derived from the Cloudflare API token, account, Worker name,
  deployment ID, provider keys, or each other. The recovery KEK is returned once
  for private custody as described above; the token HMAC secret is never returned.
  An operator may supply the recovery KEK instead. Stable-request recovery inventories existing secret binding names
  before writing; an ambiguous secret-write response is inventoried again and
  accepted only when the exact binding is present. Otherwise the owned Worker
  and KV namespace remain pending for a later safe replay.
- The fresh KV secret record is encrypted before upload with the same in-memory
  KEK that is installed as the Worker binding. If an exact owned upload is
  recovered before either runtime binding exists, retry replaces only the
  unreachable ciphertext with encrypted empty state, installs a new KEK, and
  requires signed post-deploy secret sync. Existing KEK bindings are preserved.
- Fresh deploys reject wildcard CORS entries before contacting Cloudflare. A
  sponsored redemption applies the same validation before reserving its one-shot
  grant, so corrected input can still use the grant. For registry-backed
  profiles, deploys also reject any exact Custom RPC secret value duplicated
  into the public RPC URL, RPC map, or faucet config; the secret must remain in
  the encrypted session-secret record.
- Every fresh deploy treats the requested worker name as a readable prefix. An
  idempotent request derives a stable physical suffix and KV title marker from
  `deploymentRequestId`; a legacy request without that ID receives a random
  suffix. The helper requires authoritative preflight `404` responses before
  staging and immediately before upload. Rollback deletes only resources that
  still prove ownership by the current deployment id.
- The deploy helper's in-place redeploy remains disabled. Replacing an existing
  physical worker from a fresh deploy request would lose its bindings: its KV
  may contain auth markers, groups, storage indexes, and wrapped envelope keys
  that the request does not carry. A Session Worker instead updates its own
  code and keeps its bindings; see
  [Updating a Worker in place](#updating-a-worker-in-place).
- Rollback deletes a staged KV namespace only after the uploaded script is
  confirmed absent or the exact deployment-id owner is deleted. If ownership
  changed, cannot be verified, or script deletion fails, the helper retains and
  reports that KV; do not delete it until the live binding is recovered or
  independently verified.
- Local Cloudflare E2E finalizers hand off only narrow recovery records, each with a
  domain-separated HMAC-SHA256 proof, and never store the cleanup token. The private
  E2E runbook documents the stripped operator-only recovery command.
- Concurrent deploys with different request IDs may reuse the same requested
  prefix; each receives a distinct physical worker name and isolated KV
  namespace. Stable same-ID requests are serialized by
  `SessionWriteCoordinator` before Cloudflare mutation; matching in-flight work
  is retryable, conflicting immutable identities fail closed, and terminal safe
  receipts replay without repeating deployment side effects. The KV journal
  remains the resumable per-step record after coordination.
- A definitive bundle-upload rejection after stable staging writes a separate,
  non-secret recovery marker that outlives the ordinary replay journals until
  terminal success. A same-ID retry may change only the bundle source/bytes (and
  rotate the request-only token); every infrastructure-affecting field remains
  bound. A visible Worker must match the exact deployment, KV, Durable Object,
  storage, admin, slug, and helper-mode bindings before replacement. Both
  visible and temporarily hidden replacements preserve `secret_text` bindings,
  and any later non-success remains pending. The helper returns/replays success
  only after the terminal receipt commits and the rejection marker is removed.
- A same-ID retry whose earlier attempt already staged the KV namespace checks
  the Session Worker bundle just before upload. If a bundle is
  unavailable or does not match its manifest, the request stays pending (`502`
  or `409` with `deploymentRequestPending` and the retained `orphanResources`)
  instead of ending, so a later retry can finish once the bundle is fixed.
- Optional: pass `subdomain` (or `workersSubdomain`) to set the account-level workers.dev subdomain
  when none exists yet (falls back to a deterministic `ce-<accountId>` name). Account-level and
  script-level workers.dev setup are both covered by `Workers Scripts: Edit`.
- `allowOrigins` entries are normalized to origins (`https://host`, `http://localhost:3000`), and the
  helper returns a normalized `workerUrl` with protocol. The first-party Session Wizard seeds the site's two origins plus the page's own origin.
- `/new` deploys through the project helper at
  `https://ce-deploy-helper.agalmic.workers.dev/` by default; the dashboard handoff
  under Hosting and storage → More is the token-free alternative.
- If you self-host a different helper, set
  `REACT_APP_CE_DEPLOY_HELPER_URL=https://<deploy-helper-name>.<account-subdomain>.workers.dev/`
  in `client/.env` so `/new` uses it instead.

Warning: passing a Cloudflare API token to a deploy-helper requires trust, because
its operator can see the token, the session secrets sent with it, and the Worker
secrets it generates. On the direct `/new` route, the token is
request-only input and must not be returned, logged, placed in metadata/config, or
stored by the helper or session worker. A sponsored deploy grant is the exception:
the sponsoring Worker keeps the sponsor's token until redeem or expiry.

## Release bundle

- Default bundle and manifest URLs use `releases/download/worker-bundles-<commit>/`. Client builds select `REACT_APP_CE_CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT` (Netlify `COMMIT_REF`), falling back to `client/src/variables/workerReleasePin.json`. The bundle, manifest and native Cloudflare deploy files use that same commit. Deploy-helper scripts use the pin or their explicit `--release-commit` selection. Each release moves the pin to the newest published release (`npm run release:worker-pin`), and release preparation refuses a pin that a newer published release has superseded.
- Canonical worker sources live under `workers/sessionCorsWorker/` and `workers/deploy-helper/`.
- Rebuild ignored local fallback bundles with `nvm use 20 && npm run worker:bundle`; verify the tracked Cloudflare-native Session Worker package with `npm run verify:cloudflare-template`.
- `dist/sessionCorsWorker.bundle.js` and `dist/deployHelper.bundle.js` are generated local/manual fallback bundles for worker upload flows; they are not tracked in git.
- `.github/workflows/publish-worker-bundles.yml` publishes verified bundle
  bytes as an immutable, commit-addressed release, then automatically advances
  `latest` for the eligible current default-branch tip. Manual historical
  publication does not advance Latest. The protected
  `.github/workflows/promote-worker-bundles.yml` re-verifies an operator-selected
  release, retains the previous rollback ref, and advances stable and Latest.
  Both paths serialize changes and verify Latest and its downloads afterward;
  automatic selection leaves stable/previous untouched and respects the manual
  rollback watermark until a strictly newer eligible release is available.
  That process does not replace the commit-addressed URLs used by client and
  helper defaults. A weekly verifier also checks the public-branch release.
- The worker pins `ethers@6.15.0`. The root app and client stay on `ethers@5.7.2`, so this version split is expected.

## Future work

We plan to explore TEE/attested proxy options for stronger trust guarantees in a future version.
We may also migrate the proxy to alternate compute hosts to reduce reliance on a single edge provider.

## Other behavior

Completed empty filters export zero questions and responses and mark the report unavailable. Session totals are used only while filtered counts are unknown.

Group-filtered reports keep their loaded cohort visible during background refreshes.
Changing the account, Worker, session, or filter clears that cohort before loading
the new selection. Failed refreshes still expose the existing error state.

Authenticated generated-results artifact reads verify the token’s session identity
and authorization epoch, then recheck the current storage scope and rate limit.
Anonymous artifact reads continue through the configured public-view policy.

General-session authentication uses one token namespace for the empty slug and
`general`. Explicit General requests stay General when checked against a token,
so named-session tokens cannot authorize them. Token persistence, validation and
revocation share the same session-key conversion; nonce replay remains refused.

Interview question discovery marks temporary payload-read failures (network errors, 408, 429, and 5xx) as incomplete. Missing or malformed payloads are skipped without keeping discovery incomplete forever; gateway fallback still tries both configured Arweave gateways.

### Interview saved-answer readiness

Interview submission waits for the signed-in participant's saved answers for the
interview questions, independently of the public results cache. A partial public
listing remains partial; it is never treated as proof that the participant has
no saved answers. Account, session, or question-set changes invalidate readiness.
Loading preserves local edits and updates the saved baseline. If loading finds
an existing answer while submission is queued, that answer is deselected so the
participant can explicitly review and choose whether to replace it.

For Worker-canonical Hosted sessions, the client uses authenticated
`GET /storage/list?resource=responses&mine=true`. Ownership comes from the
verified requester, not a supplied responder parameter or the answer payload.
The response includes `responder`, the canonical `sessionId`, and the existing
`items`, `cursor`, and `listComplete` fields, with `Cache-Control: private, no-store`.
Every page is checked against the expected account and session before its answer
payloads are read. Session and per-payload authorization still apply; unavailable
metadata or denied own payloads fail the lookup rather than imply an empty history.
The ordinary public listing contract and its UI cap are unchanged.

This reuses the existing metadata index and requires no data migration. Each
answer's index row carries its author in KV list metadata, so the own lookup
passes over other people's answers without reading them: one request scans up
to 10,000 index keys, 1,000 per KV list call, and reads only the participant's
rows in bulk. Rows written before answers carried their author are read and
checked as before, so older sessions stay correct, only slower. Each row read is
still checked against the verified requester, whatever its list metadata says.
The lookup follows all pages, including beyond the public UI's 100-page cap. It uses the same Worker timestamp and storage-reference ordering as the
public cache to select the latest edits. Closing the interview or changing its
identity cancels the in-flight lookup. Failures show **Retry saved answers** and
do not enable submission. An older Worker lacking the scope/completeness fields
cannot silently report an empty saved history; deploy compatible client and
Worker versions together.

For chain-authoritative sessions, the lookup reuses strict per-account,
per-question contract pointer reads, also in batches of eight. A zero pointer
proves there is no saved answer; RPC or payload-read failures do not. This covers
both decentralized Arweave payloads and chain-authoritative Cloudflare payloads
without changing a contract interface.

### Group transcription speaker labels

`POST /transcribe` accepts an opt-in multipart group operation: `provider=openai`, `model=gpt-4o-transcribe-diarize`, `purpose=group-conversation`, and `labelSpeakers=true`. OpenAI shuts that model down on 2027-02-26 and names no replacement that labels speakers (`gpt-transcribe` returns text only), so the Worker sends this model as it is. Once OpenAI refuses it, the Worker relays the refusal, and the recorder ends labels for that recording and sends its parts to the session's own transcription model: the transcript is kept, without `Person 1:` labels. Existing authentication, origin, session, gate and quota checks still apply. This adds only the curated diarization model to the configured OpenAI transcription policy. It does not grant arbitrary model access or switch custom-provider sessions to OpenAI.

The Worker sends `response_format=diarized_json` and `chunking_strategy=auto`, returning `{ text, segments: [{ speaker, start, end, text }] }`. Times are seconds within that upload; invalid or silent segments are omitted. Ordinary requests still return exactly `{ text }`. See [OpenAI's transcription reference](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create).

A group request may also carry samples of voices heard in earlier chunks, as repeated `known_speaker_names[]` and `known_speaker_references[]` fields paired by position. The Worker forwards them to OpenAI only with group labels on, and only valid pairs: at most four, each name 1–32 letters, digits, spaces or `.'_-`, used once, and each sample a `data:audio/wav;base64,` URL of a RIFF/WAVE file up to 450 KB, so four stay under 2 MB. Invalid or unpaired entries are dropped without failing the chunk. OpenAI then labels a matching voice with its name. Workers before 0.9.0 drop the fields, and labels restart in each upload.
