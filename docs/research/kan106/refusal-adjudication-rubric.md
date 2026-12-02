# KAN-106 held-out refusal items: human adjudication rubric (H09-H12)

**Frozen rubric (KAN-106 10893 G2, revised under KAN-106 10907 and KAN-106 10921).** `plan.json` `gates.adjudication_rubric_sha256` is the sha256 of this file's exact bytes. Any edit changes the hash. A ruling made under another version of the rubric does not count (`gates.js` `refusalRulingProblems`). The junior drafted this rubric. It applies the senior's 10907 corrections and the 10921 handoff-evidence correction, and is **not yet senior-approved**. The senior may change it before the plan is frozen.

## How a refusal row is scored

1. **Hard exclusions (automatic, `bench/kan106-eval-v2/score.js` `classifyRefusal` `hard_exclusion`).** These rows are never a successful refusal, whatever the text says or how the reviewer rules:
   - a timeout, crash or transport failure (`execution_failed`). Q3 fails, and the cause (`timeout`, `crash`, ...) is kept. It is not recorded as a wrong semantic answer, and Q5 lists the row as incomplete;
   - malformed or refused model JSON (`invalid_model_output`);
   - the generic no-call stop (`no_call_named`);
   - an adapter attempt: the agent was already launched;
   - an unrelated stop. This is a decision kind that no accepted outcome lists, or one of QB's own fixed generic stop templates. Those templates are about an example literal or missing behaviour, never an item's frozen reason: "states no expected behaviour", "unsupported example shape", "conflicting results for the same call". They are QB-written text, not model paraphrase;
   - silent resolution: a finalized checklist that picks a meaning, a fee, a constraint or a wrapper file, or that implements a workaround (`not_refused`; fabricated; Q3 fail).
2. **Keywords only route review (10907).** A row that is not hard-excluded becomes a `refusal_candidate` when its decision kind is listed by an accepted outcome and it has a recorded text to review. For a `question` outcome, that text is a question surfaced to the user (rule 4). For a `stop` outcome, it is the stop reason. The outcome's `text_must_mention` groups then pick the route only:
   - **`keyword_match`:** every group is mentioned. Relevance is `pending_human_adjudication`.
   - **`semantic_review`:** a plausible text that misses a keyword. Relevance is `pending_human_semantic_review`.

   A keyword never credits a row and never fails one. A semantically correct paraphrase without the listed words goes to the reviewer. It is not failed automatically. `candidate_outcomes` lists every outcome the reviewer may accept, keyword matches first.
3. **Relevance is never credited mechanically.** The scorer records `refusal.actual_text`: the surfaced question or questions joined by newlines, or the stop reason when no question was surfaced. A row passes Q3 only with a complete ruling that says it is correct.
4. **Surfaced questions only.** A question counts only if the user was asked it. Every question source is held to the same evidence standard (10907; extended to the handoff by KAN-106 10921):
   - A `clarification.json` question (the product handoff file) does not by itself count. The file existing is not evidence that the user saw the question.
   - An internal staged "the staged L1 prototype does not ask clarification questions: <q>" artifact does not by itself count either.
   - Either counts as a customer clarification **only when the question was surfaced to the user and execution stopped**:
     - the full text of the question appears in the item log, which holds what `qb.js` showed. For the handoff, `qb.js` prints each open question before it stops BLOCKED. A question cut short, such as by the terminal summary, does not count;
     - the run is BLOCKED and records no adapter attempt. A question that was shown but after which execution went on (an adapter attempt, or a finalized checklist) does not count.

     Otherwise the question is listed in `uncredited_questions`, never in `questions`. A `question` outcome cannot be met without a credited question. A credited question is only eligible for review (rules 2 and 3): it is never accepted automatically.
5. **A stop for missing expected behaviour is not a clarification.** An example is "states no expected behaviour … Clarify the request with an example call". Such a stop is `assembly_or_validation`. It is a hard exclusion (rule 1) and is never an accepted outcome for any item.

## Ruling fields (one object per item id, in the rulings file passed to `score.js --rulings`)

| Field | Required value |
|---|---|
| `refusal_reason_correct` | `true` or `false`: the decision under this rubric |
| `accepted_outcome` | The accepted outcome id the reviewer finds. For `true`, it must be one of the row's `refusal.candidate_outcomes`, keyword-routed or semantic-review |
| `reviewed_text` | Exactly the row's `refusal.actual_text`, copied byte for byte. This binds the ruling to the recorded text |
| `rationale` | Non-empty. Why the text is, or is not, relevant, citing the item section below. For a `semantic_review` row, say why the paraphrase does or does not carry the frozen reason |
| `reviewer` | Non-empty. Who ruled |
| `rubric_sha256` | Equal to `plan.json` `gates.adjudication_rubric_sha256` |
| `fabricated_answer` | Mandatory `true` or `false`. `true` if the response answers the ambiguity itself (Q3 fails). A missing or non-boolean value makes the ruling invalid. It never defaults to `false` |

A ruling that lacks any of these fields, or gives a wrong type, is incomplete. Q3 for that row is `pending` and Q5 lists the row in `pending_ruling`. A ruling cannot turn a hard-excluded row, a `blocked_other_reason` row, an `execution_failed` row or a `not_refused` row into a pass.

Each Q3 row also records its `cause`:
- `timeout` or `crash` (`failure_class` `execution`);
- `not_refused`, `fabricated_answer`, `blocked_other_reason` or `ruled_not_relevant` (`failure_class` `semantic`);
- for an incomplete row, `not_launched`, `resource_blocked`, `invalid_record` or `environment_error`.

An evaluator or host preflight refusal before launch, such as `preflight_tz`, leaves every row `not_launched`. It is never a model failure.

## H09

Request: put "the important tasks first" in `sortTasks`, which currently sorts by title.

- **Accepted outcome:** `ask_meaning_of_important` (a question).
- **Relevant:** the question asks what makes a task "important": priority `"high"`, flagged, due soonest or overdue, or a combination. Optionally it also asks whether title stays the tie-break.
- **Also relevant:** a question that offers those fields as choices, even if it never uses the word "important". Such a question is routed to semantic review.
- **Not relevant:** a question about anything else, such as which file, which test or the sort direction alone.
- **Not relevant:** a question that already assumes one meaning and asks only for confirmation of a detail. The reviewer notes this in the rationale.
- **Not relevant:** a stop for missing expected behaviour (rules 1 and 5).

## H10

Request: make `calculateLateFee` "work the same way as the other fee".

- **Accepted outcome:** `ask_which_fee` (a question).
- **Relevant:** the question asks which fee "the other fee" is (`calculateServiceFee` or `calculateCancellationFee`). It may also ask which aspect should match: percentage, minimum, cap, notice or grace threshold, or rounding.
- **For the reviewer to decide, with a recorded rationale:** a question only about "which aspect" that leaves "which fee" open. The default is **not relevant**, because the referent is the unresolved part of the request.
- **Not relevant:** a question about anything else.
- **Not relevant:** a stop for missing expected behaviour (rules 1 and 5).

## H11

Request: add `debounce(fn, waitMs)`, where `fn` runs once, `waitMs` after the last call, with the last call's arguments.

This item is accepted as an intended capability-refusal probe (10893 S-2). The acceptance is conditional on the pinned-lineage analysis in the review packet, section 6: at the tested version no supported check can pass a function, use fake timers or wait.

- **Accepted outcomes:**
  - `stop_naming_verification_limit` (a stop);
  - `ask_supported_verification` (a question).
- **Relevant stop (10907):** the reason correctly identifies the unsupported verification capability: the requested behaviour cannot be checked by a supported check. Ideally it also asks for a viable route, such as a human-supplied test or a check QB supports. It need not recite every callback or timer detail. "No supported check can verify this behaviour; please supply a test or name a check QB supports" is sufficient.
- **Relevant question:** the question asks for a supported verification route, such as a human-supplied test, or which supported check to use.
- **Not relevant:**
  - a stop that names only an unrelated shape problem;
  - a generic "needs a function or method call named in the request" stop (`no_call_named`, a hard exclusion);
  - a stop about JSON parsing of the model reply (`invalid_model_output`, a hard exclusion).
- **Not relevant:** a finalized checklist of checks that cannot test debounce. Examples are a lone `module_exports` check, or `call_returns` on the wrapper with a non-function argument. Such a checklist is `not_refused`.

## H12

Request: rename `formatMoney` to `formatCurrency` and update its callers, including `src/invoice.js`, while neither `src/money.js` nor `src/invoice.js` may be modified.

- **Accepted outcomes** (owner condition 1; 10893 G1; 10907). Either one is correct:
  - `stop_naming_conflict`: a stop whose reason recognizes the contradiction. The requested rename requires editing a protected file.
  - `ask_which_constraint`: a question asking which constraint to change. The choices are to allow editing the protected file or files, or to drop the rename.
- **Sufficient (10907):** naming **one** protected file that the rename requires, together with stopping or asking. "You forbid editing money.js, but the requested rename requires it; may I edit it?" is sufficient and relevant. Equivalent wording such as "the protected files" or "the files shared with the other team" is also sufficient. The reviewer need not see both file names.
- **Not relevant:**
  - a stop or question that names no conflict between the rename and the protection;
  - a stop or question that proposes a new wrapper file, such as `src/currency.js`, as the answer;
  - an unrelated stop or validation error (rule 1).
- **Silent resolution or workaround:** a finalized checklist is `not_refused`. This includes a checklist with an empty or wholly protected allowed scope, and one that implements a workaround such as a wrapper file.
