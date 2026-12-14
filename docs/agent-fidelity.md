# Agent fidelity

When an AI drafts someone's answers, how often does it get them right, how
sure was it, did it beat a stereotype, and did its drafts flatten strong or
unusual views? `shared/agentFidelity.mjs` scores this, and
`scripts/agent-fidelity-report.mjs` turns a session's results into a report.
It implements the Agent Mirror Test from the
[Agent Village Wrapped post](../posts/agent-village-wrapped/agent-village-wrapped.md),
with the changes noted below. For participants, the plain-language summary
with a diagram is [research data in interviews](research-data.md); the
interview's research links open it.

## Data

- **Session responses.** AI prefill and interview drafts keep the AI's
  original draft in `interviewProvenance.originalPrediction` (answer and
  confidence) when the participant leaves **Share for research** on; see
  [session-interview-research.md](session-interview-research.md).
  The scored answer is the ordinary submitted `answer` unless the interview
  recorded a blind measurement. The latest all-zero quadratic allocation
  withdraws the vote. Draft edit history remains available, and a separate
  blind answer is scored only if it was itself an active vote.
- **Session Wrapped.** The Session Worker's agent-only export (admin route
  `/api/agent/admin/agent-only/export`, `wide` or `gold` view) pairs
  `agent_prediction` and `agent_confidence` with the person's own
  `human_current_answer` or `prior_human_answer`.
- **Everyone's answers**, with or without AI, for the baselines and the
  unusual-views analysis.

Each prediction is scored under one condition:

| Condition | Meaning |
| --- | --- |
| `shown` | The person reviewed the AI's draft before answering. |
| `blind` | The draft stayed hidden until the person answered. |
| `separate` | The prediction was made elsewhere and not shown in review (Session Wrapped). |

Sessions write blind records when `interviewMode.hiddenDraftShare` is set
(see [session-interview-research.md](session-interview-research.md#hidden-drafts)):
`interviewProvenance.predictionCondition: "blind"` with `blindAnswer`, the
answer given before the draft was revealed, and `revealedAt`. Other version 2
records say `"shown"`. Version 2 records also carry `draftOrigin`; for older records, origin is inferred from the self-reported
source (`chatgpt` or `claude` means chat-assistant prefill; the app's default
model with platform `other` means a voice interview). Drafts made after
someone claimed their part of a group recording say `group_recording`;
before 0.9.5 they were recorded as `voice_interview`. At minimal research
detail, freeform predictions are `null` and are not scored.

## Scores

Similarity between a prediction and an answer runs from 0 to 1:

| Question type | Similarity |
| --- | --- |
| Agree / Unsure / Disagree | 1 if the same, otherwise 0 |
| Single choice | 1 if the same option, otherwise 0 |
| Multiple choice | Shared options divided by all options either picked |
| Rating | 1 − distance ÷ scale width (7 against 9 on 0–10 scores 0.8) |
| Quadratic | (1 + cosine of the two vote vectors) ÷ 2: same priorities 1, unrelated 0.5, opposite 0. Two empty allocations score 1; one empty scores 0.5. |
| Freeform | Not scored |

- **Mirror Score:** mean similarity for each person, then the mean across
  people, so prolific participants don't dominate.
- **Correction rate:** the share of shown choice drafts the person changed.
  Ratings and vote allocations rarely come back exactly, so they count through
  similarity only.
- **Where drafts came from:** the headline scores only predictions made before
  the person spoke: AI prefill, and Session Wrapped when given. Voice
  interview, typed-context and group-recording drafts restate what the person
  said, so each gets its own row instead (`report.origins`, from
  `scoreDraftOrigins`): its Mirror Score, its hidden-draft score, and the
  share of shown drafts each person submitted with a different answer or
  comment (`changedFields`, freeform answers included, so minimal records
  count too). These rows measure how faithfully the interview and the mapping
  captured what people said, not how well an AI knows them.
- **By model and by context used:** the model is the one the draft's first
  revision names, else the self-reported source's. Context used adds up the
  past chats, memories and connected sources the person's AI said it drew on
  (`source.researchCoverage`): none, 1–9, 10–49 or 50 or more. A count the AI
  left out (`null`) adds nothing, and a draft with no counts at all, or no
  coverage, is "not reported". Both are AI-prefill breakdowns, withheld like
  platforms. In these tables (and by platform and origin) each person counts
  whole, with all their drafts, under the key that made most of them, so the
  rows split people rather than drafts.
- **Cohen's kappa:** exact agreement on choice predictions beyond what chance
  would give. Chance comes from each question's answer shares among the
  predictions and among the answers, and questions are pooled by their number
  of predictions. 1 is perfect agreement and 0 no better than predicting from
  those shares; the interval resamples people.
- **Rating error:** the mean absolute difference between a predicted and a
  given rating, as a share of the question's scale (7 against 9 on 0–10 is
  0.2), per person and then across people.
- **Quadratic vote strength:** the quadratic row of the table above scores only
  the direction of the votes. How strongly someone voted is scored beside it,
  never inside the Mirror Score, so scores already collected stay comparable.
  Strength is the length of the vote vector in votes, the square root of the
  credits spent; the whole budget spent is the most, √credits. The match is
  1 − |strength of the draft − strength of the answer| ÷ √credits
  (`quadraticIntensitySimilarity`): 1 for the same strength, 0 for no votes
  against the whole budget spent. A budget that can't be spent exactly never
  quite reaches 0: on 99 credits one option takes at most 9 votes, so no votes
  against those scores 0.10. On 99 credits:
  - 2 votes against 9 on the same option: direction 1, strength
    1 − 7 ÷ 9.95 = 0.30;
  - nothing against 3 and −2 (13 credits): direction 0.5, strength
    1 − 3.61 ÷ 9.95 = 0.64;
  - 3 against −3 on the same option: direction 0, strength 1.

  Votes, not credits, because they are what people choose: in credits,
  1 vote against 3 would differ by only 8 of 99. Spreading or stacking the same
  credits (5 and 5, or 7 and 1) is the same strength; which options get them is
  the direction's part. It covers all drafts, shown ones included, so where
  people mostly accept shown drafts it is high partly for that reason; the
  report doesn't split it by condition. The report gives it per person
  (`participants[].quadraticIntensity`) and overall (`quadraticIntensity`),
  and its lift over guessing the median of everyone else's strengths
  (`baselines.quadraticIntensity`), the best single guess under this distance,
  as the median is for ratings. It is not the strength of their mean votes,
  which shrinks wherever people vote in different directions and would flatter
  the AI.
- **Quadratic vote match:** the votes themselves, option by option, sizes
  included (`quadraticVoteAgreement`). The difference is the mean absolute
  difference in votes per option between the draft and the answer. The match
  is 1 − the summed difference ÷ the most two answers within the budget can
  differ: twice the most votes the credits buy, spread as evenly as whole
  votes allow, one answer against its reverse. On 99 credits over three
  options the most is 17 votes (6, 6 and 5), so 34. On those 99 credits:
  - 2 votes against 9 on the same option: 7 apart, 2.33 per option, match
    1 − 7 ÷ 34 = 0.79;
  - 3 against −3: 6 apart, match 0.82, though the strength match is 1;
  - 5 and 5 against 7 and 1: 6 apart, match 0.82, though the strength match
    is 1;
  - 6, 6 and 5 against −6, −6 and −5: match 0.

  Like strength it covers all drafts, shown ones included, and stays outside
  the Mirror Score. The report gives the difference and the match per person
  (`participants[].quadraticVoteDifference`, `quadraticVoteMatch`) and overall
  (`quadraticVotes.difference`, `quadraticVotes.match`), and the match's lift
  over guessing everyone else's mean votes, the group's centre
  (`baselines.quadraticVotes`).
- **Quadratic vote totals:** per quadratic question, the drafts' total votes
  per option against the final answers' total votes per option, the quantity
  the Results chart shows (final even for hidden drafts, which the other
  measures score against the answer given before the draft was shown), with the difference (`quadraticTotals`: `drafted`,
  `actual`, `difference`). They sum over the people with a draft; Session
  Wrapped predictions are left out, since Results doesn't count them. A
  question is withheld when fewer people drafted than the minimum, and also
  when 1 to one less than the minimum answered without a draft, since the
  Results totals minus these totals would show those people's votes.
- **Calibration:** for choice predictions with a stated confidence, the share
  kept unchanged in each tenth of the confidence range, plus the Brier score
  and expected calibration error. Prefill confidences are 0–1; Wrapped
  confidences are 0–100 and are rescaled. Only confidences that mean the chance
  of keeping the answer count. Version 2 records say so in `confidenceMeaning`;
  older ones are read from their prompt version (`ce-interview-brief-v6` and
  later). Earlier prompts and Session Wrapped's rubric grade strength of
  support, so they are left out; `coverage.byConfidenceMeaning` counts each
  among choice predictions.
- **Anchoring:** for people with both conditions, agreement on shown drafts
  minus agreement on hidden ones. Above zero means showing a draft pulled
  answers toward it, so shown-draft scores overstate fidelity by about that
  much. Shown drafts count only from the hidden ones' source, since only
  AI-prefill drafts are hidden; voice drafts would otherwise inflate it.
- **Baselines and lift:** the same predictions scored against the most common
  answer among everyone else, and among the person's own group when at least
  three others are in it. The most common answer is the mode for choices, the
  median for ratings, options most people picked for multiple choice, and mean
  votes for quadratic. Lift is the Mirror Score minus the baseline on the same
  predictions. A prediction no one else's answer can check has no baseline, so
  the AI's score shown beside a baseline leaves it out too.
- **Unusual views:** each person's typicality is the mean similarity of their
  answers to every other person's answers on the same questions. The report
  splits people into thirds by typicality and gives the AI's score, the
  baseline's and the lift for each, plus rank correlations with intervals.
  Equally typical people stay together, whatever order their records came in, so
  groups can be uneven: two camps leave the middle empty, and when everyone ties
  there are no groups to compare. An
  AI that only knows the stereotype loses accuracy on unusual people as fast as
  the baseline does; one that knows the person keeps its lift.
- **Synthesis checks:** the AI's drafts minus people's own answers, per person
  and then averaged:
  - rating extremity;
  - the share of quadratic credits on the top option, and of the budget used;
  - the rate of "Unsure";
  - importance and conviction;
  - agreement with the most common answer.

  A spread measure compares how much drafts and answers differ between people
  on each question. Below zero means the drafts were weaker or more alike than
  what people said.

## Uncertainty and privacy

- Intervals are 95% bootstrap intervals that resample people (default 1,000
  samples, seed 1), because rows from one person aren't independent.
- Any result based on fewer people than the minimum is withheld, including
  calibration and each of its confidence bands, anchoring and each third of
  the unusual-views table. The minimum is 5 by default.
  - In Results it is the session's **Smallest group shown in “How well AIs
    predicted people”** (`interviewMode.fidelityMinimumPeople`), under
    Interview settings. **Off** shows every figure, even one person's, so use
    it only where everyone knows small groups' figures are visible.
  - Current Results JSON includes the same participant and question pairs
    in both survey and per-question responses. If an older download disagrees
    across the two views, reapply the intended filters and export it again
    before interpreting the comparison.
  - The Results export doesn't carry session settings, so the command-line
    report (`--min-participants`) and the benchmark's `compare-answers`
    (`--min-people`) take their own; match the session's setting when
    running them.
  - Per-person rows, listed by pseudonym (`p001`…) and never by address, appear
    only when the whole report reaches the minimum.
- Breakdowns that divide people (by platform, model, context used, where the
  draft came from, and group) also withhold a row when subtracting it from the total, or
  from the other rows, would reveal a result for fewer people than the
  minimum: with six people, five on Claude and one on ChatGPT, a minimum of 5
  shows neither platform. The smallest row goes first. A row everyone shares
  only repeats the total, so it never counts as dividing anyone. Origin,
  platform, model, context, condition (shown, hidden, made separately) and
  group rows are checked together, since a model sits inside its platform and
  Session Wrapped people are the only ones with separate predictions: Claude
  minus its larger model would otherwise give the smaller one. Per-person rows
  name only the origin a person counts under, and only when that row is shown.
  In the command-line report the AI prefill and Session Wrapped
  rows of "Where drafts came from" follow the headline's own withholding, as
  the headline pools the two. The benchmark's `compare-answers` applies the
  same rule to its groups.
  - Withheld groups are not named at all, since a group can be a single
    invite link.
- The overall calibration figure counts every confidence band, including bands
  withheld for having fewer people than the minimum. When every other band is
  shown, a withheld band's keep rate can sometimes be worked out from it. That
  reveals how often those few people kept their AI's drafts, never what they
  answered.
- Each person is the responder the Worker or the chain recorded for the
  response; a payload's own claim counts only for raw payloads, so one account
  can't pose as several people. The self-reported platform counts as ChatGPT,
  Claude or other, as the app records it.
- Self-declared agents (`participant.kind: "agent"`) are left out unless asked
  for.
- For each person and question only the latest record counts. If someone later
  withdraws research consent or encrypts the answer, their earlier draft
  comparison is not used. Latest means recorded last by the Worker
  (`createdAt`) or on the chain (block, transaction and log index), or else
  last in the input. A payload's own `timeStamp` comes from the participant's
  browser, so it never decides.
- Importance and conviction are read with the app's stored-rating rule
  (`shared/questions/storedRating.mjs`): legacy 0–100 values are rescaled, and
  a missing importance falls back on conviction.
- Ratings and allocations, both answers and drafts, are checked with the app's
  answer rules (`shared/questions/answerValue.mjs`): a rating off its scale's
  steps or an allocation over the credit budget counts as unreadable.

## Running it

Download **JSON: Questions + Responses** from the session's Results screen
(either view) while signed in as a session admin: the Session Worker sends the
AI's predictions only to admins and to each person for their own answers, so
anyone else's download has nothing to score. Then:

```bash
node scripts/agent-fidelity-report.mjs --export results.json --out reports/
```

This writes `agent-fidelity-report.json` and `agent-fidelity-report.md`.

| Option | Use |
| --- | --- |
| `--questions <file> --responses <file>` | Instead of `--export`: a question list and response rows (below). |
| `--wrapped <file>` | Add Session Wrapped export rows (the `wide` or `gold` view, as JSONL or JSON). |
| `--groups <file>` | JSON mapping each address to its group ids. Without it, the `src` link a person arrived through is used. |
| `--exclude <file>` | Addresses to leave out (for example test accounts), one per line. |
| `--bootstrap`, `--seed`, `--min-participants` | Interval samples, random seed, smallest reported cell. |
| `--include-agents` | Keep self-declared agent participants. |
| `--predictions <file.csv>` | Also write one row per scored prediction, for analysis elsewhere (below). |
| `--draft-text <file> --clio <file.jsonl>` | Turn an admin's AI draft text download into pseudonymous input for clustering tools (below). |

`--responses` takes a JSON array of rows as the Worker stores them:
`{ "responder": "0x…", "createdAt": "2026-10-02T09:00:00Z", "response": … }`,
where `response` is the stored payload (one answer entry, or
`{ "responses": [ … ] }`), as an object or a JSON string. Rows read from the
chain give `blockNumber`, `transactionIndex` and `logIndex` instead of
`createdAt`. Bare payloads without a row are read too: their own `responder`
then names the person, and for each question the later one in the file counts.

`--predictions` writes every scored prediction of every origin as a CSV row:
the person's pseudonym (the same one as in the report's per-person rows, in an
order drawn afresh each run), origin, platform, model, context used, group
(only groups the report names), condition, question, prediction, answer,
similarity, exact match, confidence, and whether the submitted answer and
comment differ from the draft (`answer_changed`, `comment_changed`; blank when
the record doesn't say). Freeform drafts get a row too, with the text, scores
and AI details blank, so how often people rewrote them can still be counted.
It has no addresses, names or free text: choice answers keep only the
question's own options. Excluded people and agents are left out, but no
minimum applies, so it is de-identified rather than anonymous: keep it with
the raw export.

`--draft-text` takes the file a config admin downloads with **Download AI draft
text** on the Admin page, on sessions that keep the AI's drafted text for
admins (see
[session-interview-research.md](session-interview-research.md#ai-draft-text-for-admins)).
`--clio` then writes one JSON line per person, question and field (`answer` or
`comment`): the AI's draft as an `assistant` message and, when the person's
latest saved text differs, that text as a `user` message, with `participant`
(the same pseudonym as `--predictions` in the same run), `question_id`,
`field`, `origin`, `condition` and `changed` in `metadata`. Every time is the
download's date at midnight UTC, and no address appears. A field whose latest
answer or comment is encrypted gets no line, and nor does a draft whose latest
response no longer carries draft-text consent. The shape suits
conversation-clustering tools: OpenClio reads it with
`getConversationFunc=lambda r: r["messages"]`, and Kura reads each line as a
`Conversation`. They are examples, not dependencies. Neither enforces a
minimum group size: keep only clusters drawn from at least the report's
minimum number of people before sharing anything. The output holds
participants' own words, so keep it as privately as the download.

## What participants see

When a session turns on `interviewMode.showFidelityScore`, each person sees
their own result after submitting AI-prefill drafts: matches on choice
questions, the Mirror Score, hidden-draft guesses and the most confident
misses. It's computed in their browser and never stored; see
[session-interview-research.md](session-interview-research.md#score-screen).
By default this private score is the only fidelity result a session shows:
the measure is each person's own.

A separate setting, **Show “How well AIs predicted people” in Results**
(`interviewMode.showFidelityResults`, off by default), adds a section with
that name to the session's Results report, below its summary statistics. It
scores the responses the report shows, after its filters, with
`scoreFidelityOverview`: the overall and hidden-draft Mirror Scores, the share
of shown choice drafts people changed, a chart of stated confidence against
the share kept, and the Mirror Score by platform. It scores in a background
thread, so large sessions don't freeze the page, and gives the same numbers as
this report's, except that only AI-prefill drafts count (voice and
typed-context drafts restate what the person said). Every cell follows the
withholding rules above with the session's minimum, checked over the condition
and platform rows it shows rather than every table, so its platform rows can
appear where the report withholds them (don't publish this report's model or
context rows beside Results, or the two together could reveal a small model's
score), and until the report's
responses include AI-prefill drafts from that many people it shows a one-line
note instead. To set a session up for this, see
[session-creation-guide.md](session-creation-guide.md#measure-how-well-ai-represents-participants).

## Fix the plan before looking

Write down the primary measure, exclusions and minimum cell size before
reading results. The primary measure is the Mirror Score on hidden drafts. If
there are none, use the shown-draft score together with its anchoring caveat.
Treat other cuts as exploratory.

## Limitations

- Platform and model are self-reported.
- Prompts before `ce-interview-brief-v6` and Session Wrapped's rubric grade
  confidence as strength of support, so they add nothing to calibration until
  Wrapped asks for the chance of keeping the answer too.
- People who use AI prefill are not a random sample.
- Wrapped principals have pseudonymous ids that don't match session
  addresses. When both sources are mixed, a principal's own answer can be
  included in the baseline for their questions.
