# Session interview research metadata

Imported and voice-assisted session interviews can optionally attach AI provenance and draft-comparison metadata to the submitted response JSON. The metadata is meant to answer practical research questions such as: which AI draft was shown, which final value was submitted, which fields changed by the time of submission, whether answer/comment text had to be redacted, and which platform/model the workflow self-reported.

The ordinary submitted answer remains the normal response fields: `answer`, `additional`, `importance`, `conviction`, question id, responder, and timestamps/storage metadata. Interview research is a sidecar on that submitted response, not a second answer. A final submitted snapshot in `interviewProvenance` should be read as a copy of the ordinary submitted values after review, with protected answer/comment text and locked ratings redacted when field encryption requires it.

Final research ratings include the ordinary response's legacy fallback from missing importance to conviction. This can mark importance as changed even when the reviewer never touched its control; it does not imply an explicit importance choice. Older exports can contain a null research importance beside a non-null ordinary response importance; use the ordinary submitted field to resolve that historical discrepancy.

When a session URL includes a valid `src` query parameter, the browser keeps the first source token seen for that session in session storage and attaches it to submitted response entries as `recruitment: { "source": "<token>" }`. This recruitment metadata is independent of AI provenance consent and can appear on ordinary manual responses, AI prefill responses, and responses where all interview research checkboxes are off. The client stores only the normalized source token for the current browser session; it does not store the full URL, hash, account, or additional navigation history.

`changedFields` is a net comparison between the original AI draft and the final submitted values. `userEditedFields` is a narrower signal from instrumented review-modal interactions; it can be empty even when a final value differs from the original draft, and it is not a complete event log. Neither field means the participant scientifically agreed or disagreed with the model.

Encrypted answer or comment fields are redacted before this metadata is written, and imported conversation history is not attached; a voice interview's transcript is attached only when the person ticks **Let admins read this interview's transcript** (off by default). Saved AI draft changes appear in exportable data only after a selected draft is submitted and the relevant research controls allow the metadata; in-memory review state that is closed or discarded without submission is not a stored research record.

The Session Worker sends this metadata (`interviewProvenance`) only to the session's admins and to the person who answered, for their own answers. Everyone else reading answers, signed in or not, through Results, the MCP or Agent HTTP, gets them without it; the stored answers are not rewritten. Admin backups keep it. AI Views, the atlas, the risk matrix and the Session Agent never read it. Sessions that store answers on Arweave publish the whole answer there, outside the Worker's control.

For a visual overview, see the [interview research diagrams](assets/interview-research/README.md). Click either diagram there to open the full-size image.

## Consent Controls

Open **Interview settings** → **AI drafts and research**. New sessions
start with **Enable AI draft research** off. While off, the session accepts no
new comparisons and the sharing option stays hidden. People can still use
AI drafts and disclose AI assistance. Existing submissions stay intact.
Older sessions without an explicit switch retain their earlier behaviour.

Enabling research reveals separate controls for the sharing default, hidden
drafts, private scores and admin results. Sharing begins unchecked unless the
organiser changes that setting. See [the session setup guide](session-creation-guide.md#measure-how-well-ai-represents-participants).

When research is enabled, interview review offers two independent choices with the initially collapsed
**AI submission info** dropdown. It also contains the metadata disclosure and,
when available, the optional responder-name checkbox. Expanding it does not
change consent.

| Control | Initial default | Submitted effect |
| --- | --- | --- |
| Include platform/model provenance | On when AI prefill provenance is available | Adds `source`, `promptVersion`, `questionSetHash`, and available `source.researchCoverage` details to `interviewProvenance`. |
| Share for research | Off in new sessions. Existing sessions keep their default. | Adds the draft comparison, at the session's research detail (below): `originalPrediction`, `predictionRevisions`, `finalSubmitted`, `changedFields`, `userEditedFields`, `redactedFields`, `predictionComparison`, and, at full detail only, `unselectedPredictions`. |

Owners set **Share AI draft changes for research by default** under **Interview
settings** on the setup page or the session's settings page. New sessions set
`interviewMode.shareDraftChangesByDefault` to `false`. Existing sessions
without the field still use `true`. The setting determines the
initial **Share for research** checkbox for new responses, including imported
and voice-generated drafts. The checkbox sits beside **AI submission info**, so
the choice is visible before submitting without opening it. **What’s this?**
beside it says, on a tap, hover or focus, what sharing keeps; its tooltip's link,
and a **How it works** link on the hidden-drafts line, open [research data in interviews](research-data.md)
on GitHub, a plain-language summary with a diagram. Participants can change it before submitting. Saved per-question choices
take precedence over this default; a session-config refresh does not overwrite
an explicit choice made during review, including while logging in to submit.
Existing answers retain the choices their authors made.

Owners also choose the **AI draft research detail**, `interviewMode.researchDetail`:

- `minimal` (the default) keeps the AI's predicted answers, importance,
  conviction and confidence, its revisions, and which fields changed. It keeps
  none of the AI's notes (`evidence`), drafted comments, drafted freeform
  answers or drafts for questions the person skipped. A freeform prediction or
  final value is recorded as `null`.
- `full` keeps everything described in the field reference below.

Settings save `researchDetail` only when it is `full`, for the same reason as
the sharing default: choosing `full` needs a Session Worker newer than 0.8.0.

### AI draft text for admins

At minimal detail an owner can also turn on **Keep AI draft text for admins**
(`interviewMode.keepDraftTextForAdmins`, off by default; Session Workers from
0.9.6, which advertise `draft_text_v1`). Settings show "Needs a newer Session
Worker" on an older one, and save the key only while it is on.

- **Consent.** Inside the expanded **AI submission info**, under the research
  details, people see **Let admins read the AI's draft text**, ticked for new
  drafts, with a sentence saying the session's admins can read the text of the
  AI's drafts and what they changed, and nobody else can, and that it can be
  turned off on its own. Unticking it keeps the minimal record and keeps no
  text; unticking **Share for research** keeps neither. The choice is held with
  the other consent choices, so it survives signing in to submit. The public
  record carries only `draftTextConsent: true`, never the text.
- **What is kept.** Per person and question: the AI's drafted freeform answer
  (free-text questions only), its drafted comment, and the draft's origin and
  shown-or-hidden condition. Not its notes, revisions, skipped-question drafts,
  the transcript or times. Nothing is kept for a question whose answer or
  comment is encrypted. The person's final text is not copied: it is their
  saved response, which the report script joins.
- **Where.** In the Session Worker under its own prefix (`ce-draft-text:`), one
  row per person and question, overwritten by a later draft. Only the signed-in
  person can write their row, only while the setting is on, only for a
  question the session has, and each field is capped at 8,000 characters. No
  response reader, AI feature, Session Agent, MCP tool, Results view or export
  reads that prefix.
- **Who can read it.** Only the session's admins (its admin address, its
  co-admins or its admin hat), through **Download AI draft text** on the Admin
  page. Results admins, members and signed-out readers are refused.
- **Withdrawal.** At each submit, after the answers are saved, the browser
  deletes the stored text for every uploaded question without draft-text
  consent (unticked, research unticked, or now encrypted), then stores the
  text for the rest. A consent change on saved answers is uploaded as a
  resubmission, so it deletes at that submit. Deleting works even after the
  setting is turned off or the session has ended, and it runs even if the
  person moves to another session while the upload finishes (but not if
  someone else signs in meanwhile: rows belong to the signer). The Worker also
  takes a delete from someone removed from the session's gate, since it needs
  only a sign-in, but the app deletes only after a submit, which they can no
  longer make; they can still call `POST /storage/draft-text/delete` with
  `{"all": true}` while signed in. If a deletion
  fails, the person is told their answers were saved but the text could not be
  updated; the text stays in the admin download until they next submit that
  question while the session keeps draft text. The report script's `--clio`
  output ignores any stored text whose latest saved response no longer carries
  `draftTextConsent`, so check the raw download against the responses before
  using it directly.
- **Turning it off** stops collecting; stored text stays until each person
  withdraws it. Session backups leave the prefix out, so an admin must download
  it before deleting the session or restoring it from a backup.

The report script turns the download into pseudonymous clustering input; see
[agent-fidelity.md](agent-fidelity.md#running-it).

Either way the record carries `version: 2`, `researchTier` and `draftOrigin`.
Records submitted before research detail existed keep `version: 1` and their
original shape. When a minimal record is resubmitted later, its drafted text is
no longer known, so text fields keep the changed-or-not decision made at review.
While sharing is on, a line beside the submit button says so without opening
the panel.

### Hidden drafts

`interviewMode.hiddenDraftShare` (0 to 0.5; 0, off, by default) hides that
share of each person's AI-prefill drafts, so a session can measure how much
seeing a draft sways answers. Settings save it only above 0, which needs a
Session Worker newer than 0.8.0. Only drafts from a ChatGPT or Claude prefill
packet can be hidden, on agree/disagree, choice, rating and quadratic
questions the person hasn't already answered. Voice and typed-context drafts,
freeform questions and anything shown with research sharing off are never
hidden.

On the review page, a line under "Your AI drafted N answers" says how many are
hidden and why, with a "?" that says untick **Share for research** to see every
draft. The session's optional `interviewMode.dataNote` (**Where the data
goes**, up to 300 characters) follows in that tooltip and in the **Share for
research** one, as text with only `https://` addresses as links.

- **Choice.** When review starts with research sharing on, the drafts are
  ranked by a hash of `sessionSlug|participant|questionId` and the first
  `round(count × share)` are hidden, at least one of three or more.
  Participant is the signed-in account, or this browser's local id before
  login, so a reload hides the same drafts.
- **Hidden.** One line says "Your AI's predicted response is hidden until you
  answer.", with a keyboard-accessible question-mark tooltip explaining why, above
  a grey answer area. Your answer controls remain available
  below it. The AI answer, comment, ratings and notes are absent from the
  rendered markup and accessible text; the grey area contains only placeholders.
- **Reveal.** Agree/disagree and single-choice questions show "Your AI guessed:
  Agree · 70% sure" right after the answer. Ratings, multi-select and
  quadratic questions show it once the person edits another card or submits,
  so a slider isn't revealed mid-drag. The answer at that moment is the blind
  answer; later changes are submitted but not scored.
- **Opting out.** Unticking research sharing reveals every answered guess and
  turns unanswered hidden drafts back into ordinary drafts. They are never
  hidden again.
- **Unanswered.** A hidden draft the person leaves blank isn't submitted, and
  full-detail records don't list it among skipped-question drafts.
- **Elsewhere.** Until its guess is shown, a hidden draft is left out of what
  the voice interviewer, the drafting request and group suggestions see. If a
  saved answer for its question loads after review starts, it becomes an
  ordinary draft.

### Score screen

With `interviewMode.showFidelityScore` (off by default), a successful submit
that included the person's own AI-prefill drafts replaces the review list with
a private score: how many choice answers their AI matched, its Mirror Score,
how many hidden drafts it guessed, and up to three of its most confident
misses. It is worked out in the browser from the submitted drafts and answers
(`summarizeParticipantFidelity` in `shared/agentFidelity.mjs`); nothing new is
stored or sent. Voice drafts restate what the person just said, so they aren't
scored. The modal keeps its height while the score shows, so the button that
becomes **View results** stays in place, and folds the AI submission info away
to give the score room.

The disclosure panel stays within the interview footer width and wraps its text,
including long model identifiers and question-set hashes.

The draft-comparison checkbox does not control whether an AI provider processed the interview, transcript, or imported text to create drafts. It controls whether Context Engine saves the comparison metadata alongside the submitted response.

These controls are component state. Their values can persist while the same interview component remains mounted, including continued interview work or reopening review UI that does not remount the component.

An interview writes no name into answers: it sends no `responderName`, and a name an earlier answer carried is withdrawn when the interview replaces that answer. Where the session keeps names, an optional **Username** box under the drafts sets the person's name for the session, the same name and rules as **Set username**; it is saved only on **Save** and is never part of `interviewProvenance`.

## Submission and Storage Shape

Interview submissions use the ordinary response payload shape. A single-question or single-response storage payload can be one response object with top-level `interviewProvenance`. A multi-response submit is a JSON object with a `responses` array, where each entry can include its own `interviewProvenance`.

For Cloudflare-backed sessions, response payloads are uploaded to the `responses` storage resource through `/storage/upload`. The Worker stores an opaque storage reference and metadata row; response metadata may include the lowercased responder address for `responses` resources, but the storage ref itself does not expose that address. `/storage/read` returns the stored payload bytes when the requester is authorized. If the session uses Arweave-backed response storage instead, the payload is read by its Arweave transaction id rather than the Cloudflare storage routes.

Cloudflare encrypted-envelope export is a different route: `/storage/export-envelopes?resource=responses` returns ciphertext and envelope metadata for archival continuity. It does not decrypt response JSON and is not the right interface for inspecting `interviewProvenance`.

## Field Reference

| Field | Included when | Meaning |
| --- | --- | --- |
| `recruitment.source` | A valid first `src` URL token was captured for the session before submission | Session recruitment source attached to the submitted response entry. It is separate from `interviewProvenance`, does not depend on AI research consent, and is normalized to a bounded token rather than a URL. |
| `version` | AI provenance or draft-comparison sharing is included | Schema version for the submitted `interviewProvenance` object: `2` for draft comparisons that record `researchTier`, `1` otherwise and for older records. |
| `researchTier` | Draft-comparison sharing is included (version 2) | `minimal` or `full`, from the session's `interviewMode.researchDetail` at review time. |
| `draftOrigin` | Draft-comparison sharing is included (version 2) | Where the first prediction came from: `external_prefill` (a ChatGPT or Claude prefill packet), `voice_interview`, `typed_context`, or `group_recording` (made after the person claimed their part of a group recording; the claim's transcript joins the interview's, so a draft first made after a claim counts as from the recording). |
| `mappingPromptVersion` | Draft-comparison sharing is included (version 2), on drafts the session's AI wrote (`voice_interview`, `typed_context`, `group_recording`) | The version of the in-app drafting prompt, such as `ce-interview-mapping-v4`, so a site change to it shows in the records. Version 3 no longer drafts questions an AI prefill drafted. Version 4 asks for fewer suggested questions, only new ones in the session's own style. A prefill's prompt version stays with the AI provenance choice. |
| `interviewId` | Not sent in this release: the box to share a transcript is held back and not offered. Once offered: draft-comparison sharing is included and the person ticked to share the transcript, on the drafts submitted after their interview | Ties that interview's answers together, so the one carrying the transcript can be found. |
| `transcript` | As `interviewId`, on the first of that interview's answers this upload sends, never on one left as saved; none while any answer or comment is encrypted, as the conversation may repeat it; only on sessions whose answers the Session Worker keeps | The voice interview's transcript, up to 64 KiB as stored (a longer one keeps its first part, and the page says so), for research on how AI voice interviewers read people. Off unless ticked; like the rest of this record, only the person and the session's admins read it, and withdrawing research sharing withdraws it. A group recording's transcript is never offered. |
| `voiceModel` | Draft-comparison sharing is included (version 2), on `voice_interview` drafts | The voice model the session's settings name for the interview, such as `gpt-live-1.1`, which its Worker runs. The drafting model is each revision's `modelId`. |
| `voiceBriefRevision` | As `voiceModel` | The revision of the voice interviewer's instructions, which the site writes: `ce-voice-brief-6` drops or shortens more fixed lines (no line against repeating answered questions or reading out instructions, a shorter wrap-up line, a bank-order line that doesn't say how the bank is sorted, shorter answered and drafted lines, no product name, and the missing-history sentences only when the earlier transcript is cut) and answers a hand-off with a silent note and an empty spoken part instead of a line about tasks; it is otherwise `ce-voice-brief-5`, which drops one fixed line (not to invent answers, press the responder or claim a submission) and is otherwise `ce-voice-brief-4`, which shortens each question to its number, kind and prompt (question ids only where an AI prefill's drafts name them, and one options line for agree/disagree statements) and gives the voice none of the session's context; `+context` after any of them (`ce-voice-brief-6+context`) is the same with the session's context, where the session's "Interviewer reads the session context" setting is on when the answers are submitted. `+arranged` (after `+context` when both apply) means the session's "Question order" setting was "As the session lists them" when the answers were submitted: the interviewer took the questions in the question pile's order (highlighted first, then the most answered), not newest first. `ce-voice-brief-3` leaves questions an AI prefill drafted unasked and opens from those drafts by saying it has seen them; `ce-voice-brief-2` opened from them without saying so. Records without it came from the first revision. |
| `confidenceMeaning` | Draft-comparison sharing is included (version 2) | What the AI's `confidence` means: `keep`, the chance the person keeps the answer unchanged (prompt `ce-interview-brief-v6` and in-app drafting), or `support`, strength of support (earlier prompts). Kept with the research data, so calibration doesn't depend on the AI provenance choice. |
| `predictionCondition` | Draft-comparison sharing is included (version 2) | `shown` when the AI's draft was in review, `blind` when it was hidden until the person answered ([Hidden drafts](#hidden-drafts)). |
| `blindAnswer` | A hidden draft was answered (version 2) | The answer given before the AI's guess was shown; redacted like the answer when the answer is encrypted. |
| `revealedAt` | A hidden draft was answered (version 2) | When the AI's guess was shown, in milliseconds since 1970. |
| `source.platform` | AI provenance is included | Self-reported platform label from the import or voice workflow, normalized to a short string such as `chatgpt`, `claude`, or `other`. |
| `source.modelId` | AI provenance is included | Self-reported model identifier, capped before submission. |
| `source.verification` | AI provenance is included | Always written as `self_reported`; the app does not independently verify provider/model identity. |
| `source.researchCoverage` | AI provenance is included and coverage details exist | Optional counts for searched/used chat history, memory items, connected sources, and user statements. Counts are normalized and capped; an optional search-scope note is trimmed. |
| `promptVersion` | AI provenance is included | Interview prompt/schema version supplied by the prefill packet. |
| `promptRevision` | Draft-comparison sharing is included (version 2), on `external_prefill` drafts whose packet names one | The copied prompt's wording, such as `ce-prefill-prompt-2`; `+arranged` after it (`ce-prefill-prompt-2+arranged`) means the prompt listed the questions in the question pile's order, as the session's "Question order" setting "As the session lists them" gives, not newest first. The catalog's version, set by the Worker, doesn't change with it; a record without one came from the wording before revision 2. |
| `questionSetHash` | AI provenance is included | Hash of the question set shown to the model, when available. |
| `originalPrediction` | Draft-comparison sharing is included | Redacted-safe snapshot of the selected AI draft before review: answer, additional comments, importance, conviction, confidence, and evidence. At minimal detail, only the answer (or `null` for freeform), importance, conviction and confidence. |
| `predictionRevisions` | Draft-comparison sharing is included and saved revisions exist | Up to 100 saved AI draft versions with revision number, model ID, answer/comment text when unencrypted, ratings, confidence, and evidence. This is record truncation for saved AI versions, not a complete history of every human edit. |
| `finalSubmitted` | Draft-comparison sharing is included | Redacted-safe final values submitted for the selected question. |
| `changedFields` | Draft-comparison sharing is included | Net fields whose final submitted value differs from the original AI prediction. Possible values are `answer`, `additionalComments`, `importance`, and `conviction`. |
| `userEditedFields` | Draft-comparison sharing is included and instrumented review interactions were captured | Fields touched through the review modal instrumentation, even when the final value was restored to the original. It is not a keystroke log or a complete edit history. |
| `redactedFields`          | Draft-comparison sharing is included                                                    | Fields withheld from research snapshots because the submitted answer/comment field was encrypted or followed an encrypted answer; this includes importance and conviction when ratings are protected.                                                                                                                                                               |
| `predictionComparison` | Draft-comparison sharing is included | Nested versioned copy of original, revisions, submitted values, changed fields, touched fields, and redaction fields for downstream consumers that prefer a single comparison object. |
| `unselectedPredictions` | Draft-comparison sharing is included and there were excluded drafts | Up to 100 excluded draft records attached under the selected anchor response. They include selection status, original/reviewed/submitted snapshots where applicable, changed/touched fields, and redaction fields. A reviewed comment is the AI's own unless the person touched it, and never holds a comment of theirs from the page that they haven't submitted. They are metadata, not submitted answers. This is a submitted-record cap, not a promise that every possible excluded draft was retained forever. |
| `appliedAt` | AI provenance or draft-comparison sharing is included | Timestamp from when drafts are applied to the response draft state during submission preparation, or `null` when unavailable. |

## Touched Versus Changed

`changedFields` and `userEditedFields` answer different questions. If the AI draft answer was "Unsure", the reviewer changed it to "Agree", and then restored it to "Unsure" before submitting through an instrumented review control, `changedFields` is empty while `userEditedFields` can contain `answer`.

That distinction is intentional. An unchanged final value means only that the submitted value matched the original draft. It is not an agreement score and should not be interpreted as proof that the participant endorsed the AI's reasoning.

The reverse can also happen: `changedFields` can list a field while `userEditedFields` is empty. That means the final submitted value differs from the original AI draft, but the captured review-state touch markers did not record a modal interaction for that field. Treat touched fields as sparse UI instrumentation, not as proof that no edit, replacement, or upstream change occurred.

The nested `predictionComparison` object repeats the top-level comparison snapshot in a versioned shape for downstream consumers. Treat it as the same observation represented in a second schema shape, not as a second independent measurement.

For external imports, `promptVersion` records the catalog version used to make
that packet, not the current frontend version. New requests accept v4, v5 or v6
catalogs; older v1–v5 imports keep their original fingerprints. V5 and v6 bind
selection mode to the question hash; v4 does not and its generation contract
allows only one choice string. A missing v4 draft may reflect an
unrepresentable multiple-choice answer, not lack of evidence. Ratings follow
each question's scale; importance and conviction are separate 0–100 fields in AI
requests and imported packets. The client converts them once into 0–10 review
and stored response values, and converts local predictions back to 0–100 when
continuing an AI interview. Readers map a stored rating above 10 and at most 100
onto 0–10 by dividing it by 10, then clamp the result to 0–10
(`readStoredRating` in `shared/questions/storedRating.mjs`, used by the client,
the Worker results analysis and the agent fidelity report). A
legacy rating of 10 or less cannot be told apart from a 0–10
rating, so it reads as given. See [the interview contract](session-listening-mode.md).

Voice context can omit whole question/history/background/review rows to fit the
realtime request limit. This does not truncate the full local transcript used
for final mapping or turn the research record into a transcript export. It also
does not make draft revisions a complete record of what the voice model saw.

## Redaction, Identifiers, and Visibility

When answer text is encrypted, the research snapshot writes `{ "redacted": true, "reason": "encrypted_field" }` instead of plaintext answer text. When additional comments are encrypted, or when comments follow an encrypted answer rather than an explicit plaintext audience, the comment text is redacted too. Importance and conviction are redacted in original, revision, reviewed, and submitted snapshots whenever either response field is protected or the submitted rating remains encrypted in a rating envelope. Evidence/basis strings are removed whenever answer or comment text is redacted, because evidence can repeat or reveal the protected text.

Redaction does not remove the whole record. Field names, changed/touched indicators, confidence, unencrypted importance and conviction, revision numbers, model IDs, and timestamps can remain. The ordinary submitted response still carries its normal question and responder identifiers, including the responder wallet field written by the response payload. Interview research follows the response's normal session storage and visibility path; it is not automatically anonymous. Only the optional [AI draft text for admins](#ai-draft-text-for-admins) is kept apart from it.

Answers and comments the session's AI drafts are written in English. Where the person spoke another language, the English text ends with "(translated from <language>)", and review shows their own words beside it; those words stay in the page’s memory only: they are not kept with an unfinished review, submitted, or kept for research, except inside the interview transcript when the person ticks to share it.

Imported conversation history, keystrokes, cursor history, edit timing, time-to-review, and semantic agreement score are not attached to this record, nor is the interview transcript unless the person ticks to share it. Unencrypted draft answers, comments, and evidence can still quote or summarize transcript-derived or import-derived content because those fields are the AI-generated draft and reviewed response content. Confidence, evidence, platform/model identity, and provenance details are reported by the workflow/model path; they are not independently validated research truth.

## Reading and Exporting Stored Records

The most direct read-only procedure for Cloudflare response storage is:

1. List response payload refs with `GET <session-worker>/storage/list?resource=responses`. The browser storage client calls this through `listSessionStorageRefsPage()` with anonymous-first fetch and authenticated fallback.
2. For each returned `storageRef.id`, read the raw payload with `GET <session-worker>/storage/read?id=<storageRef.id>`. The browser storage client calls this through `readSessionStorageBlob()`.
3. Parse the returned JSON. If the payload has a `responses` array, inspect `responses[].interviewProvenance` on each response entry. If the payload is a single response object, inspect its top-level `interviewProvenance`.

Access depends on the session's storage and results policy. Public-result sessions may allow anonymous reads. In nonpublic Worker-canonical sessions, authentication alone does not grant access to other participants' raw responses: ownership or current admin authority is required, and per-item conditions still apply. In the browser client, `fetchWorkerWithAuth()` first tries anonymous read/list when requested, then retries with `Authorization: Bearer <worker-token>` and `X-Group-Slug: <slug>` if the Worker requires authentication.

The Results screen has separate browser downloads for `CSV: Questions`, `CSV: Questions + Responses`, `JSON: Questions`, and `JSON: Questions + Responses`. The CSV response export intentionally flattens response rows to question id, prompt, type, options, responder address, importance, answer value/hash, additional value/hash, encryption flags, timestamp, voice credits, and a raw conviction column after voice credits; it does not include `interviewProvenance`. The JSON questions-and-responses export includes the filtered response rows as held by the results view. Depending on the view and hydration path, each row's raw `response` can be an object or a JSON string; inspect and parse that nested `response` value, then check either `response.interviewProvenance` or `response.responses[].interviewProvenance`. For full-fidelity research review, use the raw storage read path above.

In browser CSV exports, `options` cells contain JSON arrays, and array-valued `answer` cells contain JSON arrays too (multi-select labels or quadratic vote numbers). Parse the CSV first, then JSON-parse these cells; do not split them on semicolons or commas. For example, the decoded cell `["Transit; buses","Parks"]` represents two exact option names. CSV quoting escapes the JSON quotes, while JSON preserves punctuation and newlines inside labels. Scalar answers remain scalar text; tags retain their existing semicolon-separated representation.


```json
{
  "responses": [
    {
      "questionID": "q-ai-safety-1",
      "answer": { "value": "I worry that evaluations can miss deployment risks." },
      "additional": { "value": "The strongest evidence was about monitoring after launch." },
      "interviewProvenance": {
        "version": 2,
        "researchTier": "full",
        "draftOrigin": "external_prefill",
        "predictionCondition": "shown",
        "confidenceMeaning": "keep",
        "source": {
          "platform": "chatgpt",
          "modelId": "gpt-example",
          "verification": "self_reported"
        },
        "promptVersion": "ce-interview-brief-v6",
        "questionSetHash": "8b7f...",
        "originalPrediction": {
          "answer": "I expect model evaluations to miss deployment risks.",
          "additionalComments": "The source mentioned monitoring after launch.",
          "importance": 7,
          "conviction": 6,
          "confidence": 0.74,
          "evidence": "Grounded in the imported summary."
        },
        "predictionRevisions": [
          {
            "revision": 1,
            "modelId": "gpt-example",
            "answer": "I expect model evaluations to miss deployment risks.",
            "additionalComments": "The source mentioned monitoring after launch.",
            "importance": 7,
            "conviction": 6,
            "confidence": 0.74,
            "evidence": "Grounded in the imported summary."
          }
        ],
        "finalSubmitted": {
          "answer": "I worry that evaluations can miss deployment risks.",
          "additionalComments": "The strongest evidence was about monitoring after launch.",
          "importance": 8,
          "conviction": 6
        },
        "changedFields": ["answer", "additionalComments", "importance"],
        "userEditedFields": ["answer", "additionalComments", "importance"],
        "redactedFields": [],
        "predictionComparison": {
          "version": 1,
          "original": {
            "answer": "I expect model evaluations to miss deployment risks.",
            "additionalComments": "The source mentioned monitoring after launch.",
            "importance": 7,
            "conviction": 6,
            "confidence": 0.74,
            "evidence": "Grounded in the imported summary."
          },
          "revisions": [
            {
              "revision": 1,
              "modelId": "gpt-example",
              "answer": "I expect model evaluations to miss deployment risks.",
              "additionalComments": "The source mentioned monitoring after launch.",
              "importance": 7,
              "conviction": 6,
              "confidence": 0.74,
              "evidence": "Grounded in the imported summary."
            }
          ],
          "submitted": {
            "answer": "I worry that evaluations can miss deployment risks.",
            "additionalComments": "The strongest evidence was about monitoring after launch.",
            "importance": 8,
            "conviction": 6
          },
          "changedFields": ["answer", "additionalComments", "importance"],
          "userEditedFields": ["answer", "additionalComments", "importance"],
          "redactedFields": []
        },
        "unselectedPredictions": [
          {
            "questionId": "q-ai-safety-2",
            "selection": "not_selected",
            "revisions": [],
            "original": {
              "answer": { "redacted": true, "reason": "encrypted_field" },
              "additionalComments": { "redacted": true, "reason": "encrypted_field" },
              "importance": { "redacted": true, "reason": "encrypted_field" },
              "conviction": { "redacted": true, "reason": "encrypted_field" },
              "confidence": 0.52,
              "evidence": ""
            },
            "reviewed": {
              "answer": { "redacted": true, "reason": "encrypted_field" },
              "additionalComments": { "redacted": true, "reason": "encrypted_field" },
              "importance": { "redacted": true, "reason": "encrypted_field" },
              "conviction": { "redacted": true, "reason": "encrypted_field" }
            },
            "submitted": null,
            "changedFields": [],
            "userEditedFields": [],
            "redactedFields": ["answer", "additionalComments", "importance", "conviction"]
          }
        ],
        "appliedAt": 1789776000000
      }
    }
  ]
}
```

`source` is self-reported by the import or voice workflow. `questionSetHash` records which question bank was shown to the model when available. `unselectedPredictions` are retained only as consented research metadata; they are never submitted answers. `redactedFields` lists answer/comment fields whose text was withheld because the participant locked or encrypted that field.

The in-memory draft-review state is keyed by question id while the modal is open. Excluded draft metadata is attached to one research-anchor response: the first pending selected draft when one exists, otherwise the first draft. That internal state is converted to the submitted wire format by `client/src/components/SurveyTool/surveyToolResponsePayloadController.ts`, where final redaction also happens.

## Compatibility with Agent Mirror Evaluation

The record is compatible with an agent-mirror or model-quality evaluation only as ordinary raw response JSON that a downstream evaluator explicitly knows how to read. The useful fields for that evaluator are the selected draft snapshot, final submitted snapshot, saved draft revisions, selected/unselected status, confidence, self-reported platform/model provenance, redaction flags, and changed/touched field lists.

It is not automatically in the Edge2026 agent-only export schema, and it does not by itself provide an explicit human confirm/edit event, semantic fingerprint, calibration bucket, edit timing, or agent run/request lifecycle. A downstream mirror eval must treat `changedFields` and `userEditedFields` as field-level review signals, not as a direct agree/disagree label.

`scripts/agent-fidelity-report.mjs` is that evaluator. It compares `originalPrediction` with the submitted answer and can add Session Wrapped export rows; see [agent-fidelity.md](agent-fidelity.md).

## Comparison with Edge2026 agent-village agent-only research

The Edge2026 agent-village experiment is implemented by `workers/sessionCorsWorker/agent/agentOnlyMode.mjs`. It stores a separate agent-only event/state stream under retained legacy agent-only KV prefixes and can export dedicated research views through `exportAgentOnlyData()`.

Agent-only records include agent answer events with `source: "agent_autofill"`, `eventKind`, answer payload, required confidence, optional rationale, model/scaffold/instructions metadata, run/request ids, token-usage metadata when available, privacy-protective skips, and a semantic fingerprint produced by `semanticFingerprintForAgentOnlyAnswer()`. Historical verified Mini App human review is preserved as separate explicit `confirm` or `edit` sidecars. Current HTTP routes cannot create those review records; `humanApproved` is a caller assertion authorizing a normal response submission, not verified review evidence. The export path derives `review_status` values such as `human_confirm`, `human_edit`, or `human_stale_confirm`; calibration exports bucket agent confidence into 10-point bands and count predictions, confirms, edits, and edit rate. Wide/gold exports can join current normal answers, prior submitted answers, agent predictions, confidence, eval type, and review status.

Gold and wide exports load the canonical submitted-answer history once per export,
so expired operational indexes do not remove human answers. Current answers use
revision order, then timestamp; gold applies that order only to answers saved
before the prediction.

Research summaries count distinct stored answers and privacy-protective skips for
each run using the same coverage rule as the Wrapped image gate. Attempts remain
operational records, with replays marked explicitly; retries and edits add no
coverage. A successful run has full coverage or a successful Wrapped image.

Session interview research is narrower and persists with ordinary submitted response data. When the responder opts in, `interviewProvenance` records the original AI draft, saved draft revisions, reviewed final values, net changed fields, sparse touched-field markers, redacted fields, and rejected draft metadata for that submitted response. It does not create the agent-only KV event stream, does not feed `exportAgentOnlyData()`, and is not automatically exported to the Edge2026 calibration/gold/wide files.

An interview submission sends only the selected questions that actually changed.
The same set limits preflight checks, encryption, uploaded rows and draft cleanup;
unselected manual drafts remain pending. The ordinary Submit button still sends
every changed answer.

The semantics are also different. Edge2026 distinguishes explicit confirm, edit, stale confirm, skips, agent reruns, and prior human answers with semantic fingerprints. Interview research distinguishes selected versus unselected drafts, final submitted values, fields whose final values changed, and instrumented fields the reviewer touched. It does not record keystrokes, edit timing, time-to-review, cursor history, or a semantic agreement score. A no-change submitted value is documented as unchanged, not as scientific agreement with the AI. When a touched marker is captured for a field that is later restored to the original, that field remains in `userEditedFields` but drops out of `changedFields`.

Interview research follows the submitted response's normal visibility and storage path. If answer or additional-comment text is encrypted or locked, the comparison metadata redacts that text and the associated evidence rather than creating a separate plaintext research backend.

## Source Map

The current implementation path is:

- `client/src/components/SurveyTool/SessionInterviewResearchConsent.tsx` renders the research and provenance disclosure.
- `client/src/components/SurveyTool/sessionInterviewDraftSubmit.ts` applies selected drafts and passes the consent flags into the submit path.
- `client/src/components/SurveyTool/SurveyPileViewMode.tsx` records review-state provenance by question id in the active response draft.
- `client/src/components/SurveyTool/surveyQuestionsSubmitRuntime.ts` keeps that provenance while encrypting answer/comment fields.
- `client/src/components/SurveyTool/surveyToolResponsePayloadController.ts` builds the final response payload and writes `interviewProvenance` on submitted response objects.
- `client/src/components/SurveyTool/sessionInterviewResearch.ts` redacts encrypted text and formats selected/unselected draft comparison records.
- `client/src/utilities/web3/contractScripts.impl.ts` uploads the final JSON payload to the configured response storage resource.
- `client/src/utilities/storage/storageClient.ts` and `workers/sessionCorsWorker/storageRouteExecution.js` implement Cloudflare `/storage/upload`, `/storage/list`, and `/storage/read` for sessions using Cloudflare response storage.

An unanswered rating displays “–”. Selecting zero is a real answer and is saved
as a change from an empty response. Interview comparison metadata retains exact
JSON value equality, while the form accepts equivalent numeric strings.

Closing an unsubmitted interview review through its close button, backdrop, or
Escape keeps the transcript, prefill, and review edits in memory; no transcript is
persisted for reload. The trash button beside the microphone discards them after
a confirmation, and its tooltip says what is cleared.

Quadratic comment-only responses do not count as invalid allocations. An explicit
all-zero allocation counts as an allocation; undecrypted or invalid vote vectors
remain excluded. Decrypted vectors count even when their stored encryption flag
remains set.

Cluster-summary caches include the filtered participant roster in assignment order, so summaries from a different subset are not reused merely because cluster counts match.

Report refreshes preserve expanded clusters while those cluster identifiers remain present. A two-participant report uses its existing PCA coordinates for the graph because UMAP cannot fit that cohort size.

Before displaying or copying an external-interview kickoff, the browser checks that the session’s public catalog uses a supported v4, v5 or v6 contract. Incompatible catalogs show an update message; unavailable catalogs show a retry message. This check does not change packet import validation or relabel catalog hashes.


Saved-answer checks are scoped to the signed-in participant and the current
interview questions, independently of public results loading. The review remains
blocked on incomplete or failed saved-answer reads and offers a retry. Existing
answers discovered during a queued submission are deselected for explicit review;
local draft edits are retained. See [the Worker guide](session-cors-worker.md#interview-saved-answer-readiness)
for Hosted and chain-authoritative lookup behavior.

### Draft review presentation

The voice-mode chooser describes the interview; AI prompt-copy guidance stays inside the interview. Draft prose opens for editing by click, Enter, or Space. Edits update immediately; leaving the editor or pressing Escape returns to the readable answer without a separate Done button. AI confidence and its support meter appear only inside the collapsed Basis disclosure alongside the evidence.

Consent choices count as response edits even when the answer, comment and ratings
are unchanged. Submitting can remove an earlier responder name and add or remove AI attribution or
prediction comparison on the selected responses. Repeating the saved choices
does not create another pending edit. Changes to research content alone, including
new predictions, revisions and recording timestamps, are not submitted when
answers, comments, ratings and consent remain unchanged.

Saved consent is retained separately for each question until the participant
changes a choice. The review controls show a mixed state when selected questions
have different saved choices; changing a control applies that choice to the
selected responses. Selected AI drafts use the current interview’s model, prompt
version and question-set hash whenever provenance is included. Unchanged consent
does not attach an earlier interview’s source to a replacement draft.

After an upload fails, a pending consent choice takes precedence over the saved
response in both the review controls and the next submission. This also applies
after restoring a local draft and when the Worker reloads the saved answers.

An untouched name control lists the saved names that will be submitted. When an
import provides a different name, changing the control explicitly selects or
removes that imported name; its label updates to match.

The survey view retains consent from the saved per-question responses. A later
pile withdrawal therefore overrides an earlier survey payload, including after
Decrypt & edit or Exit Editing. Editing one question does not change another
question’s consent timestamp.

Changing included attribution's platform, model, prompt version or question-set
hash is a pending consent change, even if answer values and research content are
unchanged. Withdrawing a name or research consent updates the latest submitted
payload; it does not erase earlier stored response versions or copies already
exported by other readers.
