# Methodology

AI Discourse Bench is a descriptive benchmark for comparing model positions,
uncertainty, and wording sensitivity across an AI discourse question bank. It
does not produce a single capability score or claim that one model is better
than another.

## Unit of Analysis

Each tested model is one participant. Repeated generations are nested
observations for that participant, not additional participants.

For every model and question, the harness:

1. collects repeated canonical and reversed-polarity answers;
2. maps reversed answers back to canonical polarity;
3. averages the valid observations into one model/question distribution; and
4. gives each model/question cell equal weight in question-level comparisons.

This prevents a model with more successful or repeated calls from receiving
more influence than another model.

## Response Scale

The structured response labels are `Agree`, `Unsure`, and `Disagree`. After
polarity normalization they are represented as distributions over those three
states. Invalid outputs remain visible in coverage and validity metrics but do
not become stance observations.

Canonical and reversed wording are paired to measure polarity consistency.
Reversal is a robustness probe, not a guarantee that the two statements are
perfect semantic negations. Question-bank releases therefore require human
review of every pair.

## Similarity And Groups

Model similarity is computed from the Jensen-Shannon distance between the two
models' answer distributions on questions answered by both models. Similarity
is reported only when the pair has sufficient question overlap. The report
records the overlap count and rate with every edge.

The participant graph uses classical multidimensional scaling over measured
pairwise distances. Automatic opinion groups use connected components over a
documented similarity threshold. Both require at least two eligible models and
sufficient overlap for every eligible pair. If any pair is unknown, report JSON
and native exports withhold group assignments, and HTML withholds the joint
graph. `participantGraph.opinionGroupAvailability` records the reason and missing
pair count. The measured edges remain available; unknown cross-component
similarity cannot establish a difference in opinion.

The HTML report also supports manual opinion-group counts as an exploratory
view. Those alternatives use deterministic K-medoids over the same similarity
matrix and do not change the canonical connected-component assignments in the
report data. The same missing-pair rule applies to both modes. Groups that can
be shown are exploratory descriptions of this sample; no stability criterion
or statistical validation of the grouping is claimed.

Answer-share histograms show observed Agree, Unsure, and Disagree with equal
weight per valid model/question cell. Individual means appear on a separate
-1 to +1 stance axis, with coincident means separated vertically. A center mean
can represent directional disagreement within one model or observed uncertainty;
tooltips retain the observed shares, and majority-Unsure observations are named
explicitly. Display rounding never changes raw counts or stored statistics.

Question points include a winning-response consistency parameter. Within each
model/question/polarity cell, the most frequent normalized response is the
winner; the parameter is the share of attempted runs across those cells that
match their within-polarity winners. Invalid attempts stay in the denominator.
Computing the modes separately for original and reversed wording prevents
wording sensitivity from being mislabeled as repeat instability. This is
descriptive repeat stability, not a calibrated probability that an answer is
correct and not a population confidence interval.

Stance means and pairwise similarity means include deterministic 95% percentile
bootstrap intervals. The report records the 1,000-iteration method and
resampling unit. Single observations receive a degenerate interval and should
not be read as strong evidence. These intervals describe repeat and participant
variation in the collected sample; they do not establish population-level
model rankings.

Canonical and normalized-reversed means remain separately available. Wording
sensitivity reports absolute shift, signed shift, and low/moderate/high bands at
0.25 and 0.75 points on the -1 to 1 stance scale. Reversal is therefore measured
as sensitivity rather than described as an automatic bias correction.

In the Wording view, the two count bars show literal answers to the displayed
prompts. The shift instead compares the original mean with the sign-corrected
reverse mean. The question value averages absolute shifts over paired models;
the review filter uses the preview notice's 0.50 threshold, distinct from the
per-model bands. Model gap averages the two absolute between-model differences,
one per wording. Both distances range from 0 to 2.

Agree or Disagree must exceed half of valid responses on **each** wording
to flag agreeing with both or rejecting both. This is a prompt-pair diagnostic,
not proof that a model holds inconsistent beliefs: the reversal itself may be
imperfect. A tie is mixed, not Unsure. The Unsure share counts actual Unsure
answers among valid trials per model and averages those shares equally. A
missing, invalid or empty histogram on either side leaves that pair out of
paired statistics. Counts for an available side remain visible.

## Quadratic Importance

Quadratic importance is an optional, separate measurement phase. Every model
receives the same fixed credit budget for the complete question bank. Assigning
`v` importance votes to a question costs `v^2` credits, all votes are
non-negative integers, and the total squared cost cannot exceed the budget.
The prompt asks about agenda priority and consequence, not agreement. The
default response contract is a sparse priority set of at most 10 questions.
The per-question vote maximum is derived so selecting the maximum number of
questions can never exceed the budget (`3` votes at the default 100-credit,
10-question settings). Both caps are recorded in each importance artifact and
must match when artifacts are merged. To prevent a fixed 200- or 500-question
listing from favoring early items, every model and repeat receives a
deterministic hash-shuffled question order. The order method and exact order
hash are recorded with the artifact and run. The combined prompt hash uses
model-id order and numeric repeat order, independent of roster order; generation
and release validation use the same canonical rows.

At those defaults this is a capped top-ten rating task: at most ten ratings of
three cost 90 credits, so the 100-credit budget never binds a schema-valid
response. It is not an unconstrained quadratic allocation instrument. The
historical `quadratic-importance` name, instruction versions, and collected
results retain their original values; a redesigned instrument would require a
separate measurement version.

Allocation repeats are nested within a model. The report first averages each
model's votes per question across its valid allocation runs, treating omitted
questions as zero, and then averages those model-level values with one equal
weight per contributing model. A model with extra repeats therefore receives
no extra influence. Question importance rolls up additively into topic
importance, which controls Debate Atlas circle prominence when available.

Importance is not confidence, correctness, stance strength, or participant
count. It does not alter Agree/Unsure/Disagree aggregates, similarity, opinion
groups, or release coverage. Reports without an importance artifact retain a
question-count sizing fallback and state that fallback in the Debate Atlas.

## Coverage And Release Status

Every report exposes model-level question coverage, canonical/reversed pairing,
repeat completion, valid-output rate, and provider provenance. A report is a
preview unless every participant clears the configured coverage, pairing,
completion, validity, and non-fixture provider gates.

`build-report --release` refuses to write a release artifact when those gates
are not satisfied. Small smoke runs, mock runs, and mixed-completeness reports
remain useful for development, but their HTML carries a visible preview notice.
The gate also requires a question bank marked `validated`, full-bank execution,
complete run manifests, and coordinate-consistent records. The checked-in
development seed bank therefore cannot produce a release-ready report.

## Reproducibility

Run output includes a manifest containing hashes of the question bank, model
roster, prompt template, persona data when applicable, schedule seed, and
generation configuration. Each response records its deterministic run id,
prompt hash, attempt count, requested and resolved model identity, provider
request metadata, token usage when available, and latency.

Roster provenance can pin model and weights revisions, quantization, inference
engine and runtime version, source URL, license, system prompt id, and as-of
date. Response metadata separately records observed resolved provider/model,
endpoint, system fingerprint, and structured-output mode. `auto` structured
output falls back from JSON Schema only for endpoint capability errors and
records the downgrade. Importance resume reuses a saved row only when its
recorded endpoint matches the current provider endpoint. Both runners and
importance release validation reject mixed deployment identities, including
endpoint changes within a model. The request timeout covers headers and the full
success/error body, including any structured-output fallback attempt. Expiry
cancels the active stream and returns the retryable `AIDB_REQUEST_TIMEOUT` error.

Each release manifest model is matched against the model roster selected for
the report, including effective provider and generation settings. This prevents
a same-ID roster from relabeling runs produced by a different model.

The runner shuffles canonical and reversed tasks deterministically, supports
bounded concurrency and retry/backoff for transport failures and unparseable
completions, and writes a durable JSONL checkpoint.
Repeating the command with `--resume` reuses completed run ids.
Only successful records whose prompt, model, provider, and generation settings
still match are reusable; failed, invalid, legacy, or configuration-mismatched
records are run again. A truncated final checkpoint line is ignored while
earlier corruption remains a hard error.

The HTML report embeds aggregate report and export data. Raw provider outputs,
attempt metadata, and rationales remain in the separate run artifact so the
published report does not silently become an answer-level data dump.

## Persona Mode

Persona mode measures weights-only interpretation: models predict how a named
public figure might answer using only knowledge already present in their model
weights. Every model receives the figure's name and identical generic
instructions. Persona profiles cannot add evidence, sources, custom
instructions, or cutoff dates. It is not ground truth about that person;
unsupported or ambiguous positions should resolve to `Unsure`.

Persona runs are an additional lens, not another model participant. A model's
self report and its prediction for a public figure remain separate datasets.
The report measures agreement among model interpretations, not fidelity to the
real person. Source-grounded calibration is a separate deferred evaluation
track and must use a distinct mode so its conditioned outputs are never
compared as weights-only persona results.

## AI Analysis Boundary

Debate Atlas topics, compasses, narrative analysis, and Risk Matrix cells may be
generated as a second pass. They are interpretations of measured results, not
raw benchmark observations.

An analysis overlay must include the exact input report hash plus generator,
model, prompt version, and generation timestamp. The renderer rejects overlays
whose report hash or question references do not match. Without a validated
overlay, the Risk Matrix remains visibly ungenerated rather than displaying
synthetic seed content.

## Question-Bank Status

`data/question-bank.sample.json` is a 200-question development seed. The
recommended runnable bank is
`banks/ai-futures/v0.2-reviewed-candidate/question-bank.json`: 50 selected
questions across all 20 topics with resolved question-level evidence,
source-record hashes, a pinned corpus revision, and an AI-assisted wording
audit. It is still a candidate. Promotion to `validated` requires two independently
recorded human reviews approving claim support, reversal, and single-axis
adjudication: an author-side review recorded without model outputs displayed
or consulted, and an external reader's review conducted blind to model outputs
and independently of the author's judgment. Unresolved disagreement leaves the
question at candidate status, and its reports are not release-ready.

`banks/ai-futures/v0.3-candidate/question-bank.json` is a 1000-item candidate
authored against a stricter v0.3 item contract: every item names a
tradeoff, threshold, forecast, scenario, or comparison; canonical direction is
balanced within each normative topic so acquiescence cannot masquerade as a
pro-intervention stance; and items carry roles under `v03.role`. Items tagged
`control-anchor` and `attention-check` are diagnostic and should be excluded
from stance aggregates and similarity; `self-referential` items assume self
mode and should be excluded from persona runs. The five-model development run
showed a 92.5% raw canonical Agree rate and a 64-point canonical-versus-reversed
gap on the 200-item seed; the v0.3 design and planned runner changes
(forced-choice format, wider scale, paraphrase variants, and an explicit
acquiescence estimate) respond to that finding. The same two-review promotion
rule applies.
