# Host a session directory

This Cloudflare Worker uses one D1 database. It verifies registrations with
the organiser's Session Worker. Anyone who knows a slug can look up its Worker
address and session ID. Only listed sessions appear in `GET /v1/listed`.
Each database has its own set of registrations.

## Build and test locally

From a fresh checkout, run these commands at the repository root with Node
20.19+ or 22.12+ and npm 10. The build and tests require no Cloudflare account.

```sh
npm ci
npm ci --prefix workers/sessionCorsWorker
npm run directory:template
npm run test:directory:template
```

The build packages `workers/sessionDirectory/index.mjs`, the reserved names from
`known-sessions.json` and the original `schema.sql` in `dist/session-directory/`.
The test runs the bundle with local D1 and simulated Session Worker responses.

Copy that directory to a new private folder before editing. Rebuilding replaces
the generated files. From the repository root, use the pinned Wrangler CLI.

```sh
WRANGLER="$PWD/workers/sessionCorsWorker/node_modules/.bin/wrangler"
cp -R dist/session-directory "$HOME/my-session-directory"
cd "$HOME/my-session-directory"
"$WRANGLER" d1 execute DB --local --file=schema.sql
"$WRANGLER" deploy --dry-run
```

If you already have the standalone bundle, start in a private copy and set
`WRANGLER` to the path of your Wrangler 4.33.2 executable.

## Deploy to your own Cloudflare account

Use an authenticated Wrangler session. Check the active account before creating
resources. Choose unused Worker and database names in `wrangler.jsonc`. These
examples use the defaults. Run the database creation command once.

```sh
"$WRANGLER" whoami
"$WRANGLER" d1 create ce-session-directory
```

Choose **No** if Wrangler offers to add another binding. Replace
`REPLACE_WITH_YOUR_D1_DATABASE_ID` in `wrangler.jsonc` with the returned
`database_id`. Keep the existing binding named `DB`. Apply the schema and
publish the Worker.

```sh
"$WRANGLER" d1 execute DB --remote --file=schema.sql
"$WRANGLER" deploy
```

Keep the same D1 binding when updating the Worker to preserve registrations.

## Connect the site

Set `REACT_APP_CE_SESSION_DIRECTORY_URL` to the published Worker origin
(`https://<name>.<account>.workers.dev`) when building the site. Create also
needs a Session Worker with `session_directory_v1` (0.9.65 or later). If the
site's default Worker is older, set
`REACT_APP_CE_CLOUDFLARE_NATIVE_DEPLOY_REPLAY_COMMIT` to the 40-character
commit from a published `worker-bundles-<commit>` release for the production
build. Existing sessions keep their original links.

Netlify uses
the generated `_redirects` and `_headers`. On other hosts, proxy
`/session-directory/*` to the Worker with that prefix removed, preserving the
method and query string. Serve `/known-sessions.json` with the response header
`X-CE-Session-Directory: v1`. On a fresh database, opening
`/session-directory/v1/listed` on the site should return `[]`.
