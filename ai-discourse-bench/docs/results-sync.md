# Context Engine Results Sync

The standalone HTML report currently ports the visual vocabulary of Context
Engine's live Results view. Until the benchmark and client can import shared
components directly, a hash gate makes upstream drift explicit.

## Check For Drift

From `ai-discourse-bench/`:

```bash
npm run check:results-sync
```

The command hashes the canonical OnePageSession, PolisReport, Debate Atlas,
Breakdown, Risk Matrix, and Survey Results source files in the parent Context
Engine checkout and compares them with
`data/context-engine-results-sync.json`. It fails and lists changed paths when
the client has moved ahead of the standalone renderer.

Use the repository skill when drift is reported:

```text
$ai-discourse-bench-results-sync
```

The portable skill source is
`ai-discourse-bench/skills/ai-discourse-bench-results-sync/`. Tool-specific
installed copies are mirrors and may remain gitignored.

The skill requires a semantic port and visual verification. It does not blindly
copy CSS module files, because generated class names, React state, and live
session dependencies do not transfer directly into a static artifact.

After the report has been updated, tested, and checked at desktop and mobile
sizes, accept the new source baseline:

```bash
npm run sync:results-snapshot
```

The snapshot records the source commit and per-file hashes. It is a drift
detector, not proof of visual parity by itself.

The checked-in development preview is a second boundary: the browser loads
compressed HTML, not the renderer source. After a renderer change, use the
[preview refresh command](../README.md#publish-to-the-context-engine-route)
and run `npm test`. The saved-report test checks that the historical cells,
intervals and run evidence are unchanged and that the served HTML matches a
fresh render. Keep the offline report self-contained: its answer list groups
model stances, its matrix opens same-area and cross-area detail from the supplied
overlay only, and its controls do not depend on session login or live data.
