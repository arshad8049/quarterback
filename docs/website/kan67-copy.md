# KAN-67 redesign: proposed copy, logo-strip audit and stale-status list

Prepared 2026-12-08 for the KAN-67 redesign (senior brief 10995). This file proposes text only; the layout engineer
owns `landing_page/src/*.html` and styles. Every number below comes from
`landing_page/src/data/evidence-manifest.json` (see `docs/website/kan67-evidence-manifest.md`).

Copy rules applied: no em dashes, no "revolutionary AI", no internal ticket labels in visible copy, counts always
with their denominator, missing values read "not measured", limitations sit beside results, dates are spelled out.
Ticket labels appear below only in reviewer notes (marked **Note**), never in the proposed visible text.

## 1. Hero (both landing pages share the message; home page first)

- **Heading:** Review AI-written changes with evidence.
- **Explanation:** Approve the requirements. Quarterback runs Claude Code, checks the change, and gives you a patch to review.
- **Primary CTA:** See a real run (links to the real-run story, `#run`)
- **Secondary CTA:** Request a demo (links to `#beta`)
- **Illustration caption (if the hero animation is illustrative):** Workflow illustration
- Remove the "Supervised demos" status pill (owner request). The pre-release limits stay near signup and next to the evidence (section 5).

**Note:** if the hero animation uses the November 18 rehearsal data, keep its real order: the checklist sign-off happened after the run, so it must not be animated as advance approval.

## 2. Real-run story (stage labels)

Stages, in order: Request, Reviewed checklist, Isolated run, Checks, Patch.

- **Section heading:** One real run, step by step.
- **Intro:** A recorded rehearsal on November 18, 2026, on a Mac with a hand-written checklist. Each step shows a redacted excerpt from that run's record.
- **Limit (always visible):** One run, not a reliability figure. Setup was assisted, the sandbox was already installed, and the checklist was signed off after the run.
- **Static fallback heading:** The same run as text.
- **History link (archived Oct 15 run):** Earlier sample run, October 15, 2026 (history).

## 3. What we have tested

**Heading:** What we have tested

**Observed:** Observed: both setups solved one previously seen task; the independent grader accepted both patches.

**Still unknown:** Still unknown: whether Quarterback improves success, reduces review work or saves money on fresh tasks.

### Paired result cards (interactive; tap or focus reveals details)

**Note (11002 item 1):** the denominator is tasks evaluated (1 of 1 tasks evaluated); one attempt per setup is stated separately.

| Card | Visible result | Visible limit (not in a tooltip) |
| --- | --- | --- |
| Claude Code alone | 1 of 1 solved | One previously seen task, one attempt each. |
| Claude Code with Quarterback | 1 of 1 solved | Same task, same grader. No advantage shown. |

Revealed on tap or focus (both cards):

- **Task:** axios-5892, an open-source JavaScript task we had already worked on.
- **Outcome:** The independent grader accepted the patch from each setup. November 18, 2026.
- **How the checklist was made:** Written by a model and reviewed by an AI reviewer, not by a person. Automatic checklist drafting was skipped. Time and cost to prepare it were not measured.
- **Evidence:** [Run record on GitHub](https://github.com/arshad8049/quarterback/actions/runs/44211149405)
- **What it does not show:** Any reliability figure, or any advantage for Quarterback. Both setups solved it.

### Calibration strip (separate from the cards; six marks)

- **Heading:** Grader checks on the same task
- **Marks:** 3 of 3 empty patches rejected. 3 of 3 reference patches accepted.
- **Limit (visible):** These test the grader with known answers. They are not agent tasks or customer results. No model ran. November 15, 2026.
- **Evidence:** [Calibration run on GitHub](https://github.com/arshad8049/quarterback/actions/runs/43750792626)

### Paused and not started (text, no chart)

- **Six fresh tasks:** Paused before any task ran. No results.
- **Planned 12-item check of the local drafting model:** Not started. No results. This is not a failure; nothing ran.

### Planned measurements (tab or list; every value reads "not measured", no bars)

| Measurement | Value |
| --- | --- |
| Fresh tasks independently graded solved | not measured |
| False approvals (Quarterback passed, independent grader rejected) | not measured |
| Human interventions during a run | not measured |
| Active review time | not measured |
| Total time, including checklist preparation | not measured |
| Recorded usage and cost | not measured |

Footnote under the table: Planned measurement. Nothing has been recorded yet. We will not convert subscription usage into dollar savings without comparable cost records.

### Engineering tests (small print beside the progress strip, not in the results section)

On the main commit that added the approval safeguards (86ddb82, December 8, 2026): 91 of 91 integration tests passed, and unit tests passed on Node 20, 22 and 24 with 0 failures. These are engineering tests on that exact version, not product accuracy. [Test run](https://github.com/arshad8049/quarterback/actions/runs/48158962075)

## 4. Engineering-progress strip (compact, dated)

**Heading:** Engineering progress
**Sub:** "Merged" means merged into Quarterback's main branch. It is not a packaged release and not private-beta qualification.

| Item | Date | Status (visible) | One line | Public sources |
| --- | --- | --- | --- | --- |
| Approval safeguards | December 8, 2026 | Merged, accepted after review | Rejects a checklist whose checks contradict a call example in your request. | [PR #36](https://github.com/arshad8049/quarterback/pull/36) ([344218d](https://github.com/arshad8049/quarterback/commit/344218d7552d6b25c05f480ed840ff719c98ec10)), [PR #37](https://github.com/arshad8049/quarterback/pull/37) ([86ddb82](https://github.com/arshad8049/quarterback/commit/86ddb82fdbeecab06d5ef1170b070eff128da5e0)) |
| Cleanup | November 28, 2026 | Merged, accepted after review | A run is recorded as finished only after Docker confirms the run's own managed containers are gone. | [PR #35](https://github.com/arshad8049/quarterback/pull/35) ([bb56ff6](https://github.com/arshad8049/quarterback/commit/bb56ff6db870c8e2195e73f740796212c807611c)) |
| Memory failure detection | November 28, 2026 | Merged, accepted after review | Detects an out-of-memory failure even when Docker does not flag it. | [PR #40](https://github.com/arshad8049/quarterback/pull/40) ([824d41f](https://github.com/arshad8049/quarterback/commit/824d41fd306af969006a53ab296e9c4d65efed9d)) |
| Failure diagnostics | December 8, 2026 | Merged, accepted after review | Setup and infrastructure failures now record a category, exit code and signal. | [PR #46](https://github.com/arshad8049/quarterback/pull/46) ([be2f07e](https://github.com/arshad8049/quarterback/commit/be2f07efeca1db9a0815e40dbb6034afeaa7b1d2)) |
| Beta safety controls | November 28, 2026 | Merged; beta qualification still in progress | Blocks runs when Docker's live-restore setting is on; a limited credential scan can hold a patch. | [PR #38](https://github.com/arshad8049/quarterback/pull/38) ([3e31f2f](https://github.com/arshad8049/quarterback/commit/3e31f2f35afa6a3805f9d855135c5ffcde6d75c5)) |

**Note (verification):** merge dates and SHAs read on 2026-12-08 with `~/.local/bin/gh pr list --state merged` (mergedAt, UTC) and `git show -s` on each merge commit. Jira status on the same day: approval safeguards, cleanup, memory detection and diagnostics are Accepted; beta safety (KAN-44) is In Progress. KAN-118 and KAN-96 merged 2026-11-28 UTC; in America/Chicago, #35 merged late on November 27. Use UTC dates consistently, or state the zone.

**Note (categories):** keep "Run artifacts" (request, checklist, checks, patch, run log) separate from these engineering items. None of these changes existed at the November 18 rehearsal or the November 17/18 paired run.

## 5. Progress cards (replaces the stale November 24 "nothing shipped" section in `home-progress.html`)

- **Eyebrow:** Progress · December 8, 2026
- **Heading:** Where Quarterback stands.
- **Sub:** Each card links to the public record it describes. Merged work is on the main branch; it is not a packaged release, and the beta is not yet qualified.

**Card 1: Approval safeguards**
- Status: Merged, accepted after review
- Text: Quarterback now rejects a checklist whose checks contradict a call example written in the request. Automatic checklist drafting is still not reliable enough for self-service use.
- Date: December 8, 2026
- Scope: These consistency checks only. Not general understanding of requests or beta readiness.
- Evidence: [PR #36](https://github.com/arshad8049/quarterback/pull/36), [PR #37](https://github.com/arshad8049/quarterback/pull/37), [test run](https://github.com/arshad8049/quarterback/actions/runs/48158962075)

**Card 2: Memory failures**
- Status: Merged, accepted after review
- Text: We reproduced a case where Docker misses a memory-killed process. Quarterback now detects it from evidence tied to that container.
- Date: November 28, 2026
- Scope: The November diagnostic found 4 of 50 iterations unreported by Docker within five seconds. That is a diagnostic sample, not a customer failure rate.
- Evidence: [PR #40](https://github.com/arshad8049/quarterback/pull/40), [diagnostic run](https://github.com/arshad8049/quarterback/actions/runs/45503431684), [recorded results](https://github.com/arshad8049/quarterback/blob/277de6588baf7f481489af44c7ed2c504b033c56/bench/kan96-oom-diagnostic/evidence/run-45503431684-annotations.json)

**Card 3: Beta safety**
- Status: Merged; beta qualification in progress
- Text: Runs are blocked when Docker's live-restore setting is on or unreadable. A limited scan for copied credentials can hold a patch, and a held patch is never reported as a pass. Private-code use is not qualified.
- Date: November 28, 2026
- Scope: Merged safety controls are not private-beta qualification. The scan is not proof a patch contains no secrets.
- Evidence: [PR #38](https://github.com/arshad8049/quarterback/pull/38), [merge commit 3e31f2f](https://github.com/arshad8049/quarterback/commit/3e31f2f35afa6a3805f9d855135c5ffcde6d75c5)

**Note:** `docs/security/agent-sandbox.md` on main (b51e7e1) has no "Current status" heading; that section is on the unmerged sandbox-status branch (old card link, e7a6a69). Link it only once it is on main, or keep the pinned e7a6a69 link labelled "draft documentation".

Earlier evidence (keep, as history): the November 18 rehearsal and the November 17/18 side-by-side comparison entries stay. Change "Research on new tasks is paused." to "Research on new tasks is paused; no new-task results exist."

## 6. Signup: eligibility and privacy (concise; keep the approved scope sentences verbatim)

These four sentences are the approved scope copy (KAN-44 10970 F2, PR #56; enforced by `test/unit/site-scope-copy.test.js`). Keep them word for word wherever they appear today:

1. "Public, disposable JavaScript/Node projects only. No confidential code or production secrets. Current beta validation is still in progress." (`beta-cta.html` line 10, `supported.html` line 7)
2. "A walkthrough passed on Ubuntu 24.04 x86_64 at 54c2f24. The current version has not completed beta validation." (`beta-cta.html` line 11, `supported.html` line 14)
3. "No general security audit; a limited credential scan can hold a patch and is not proof that it contains no secrets." (`supported.html` line 13)
4. "qb doctor checks prerequisites, not beta readiness." (`supported.html` line 7, as `<code>qb doctor</code> checks prerequisites, not beta readiness.`)

Proposed signup block (home page):

- **Eyebrow:** Pre-release
- **Heading:** Request a demo.
- **Sub:** Sign up and we email you the setup guide. Reply at any step and we will help you try it on a real task.
- **Who it is for (three short rows, keep existing structure):**
  - Assistant: Claude Code, with your own Claude subscription or API key.
  - Projects: Public, disposable JavaScript/Node projects only. No confidential code or production secrets. Current beta validation is still in progress. Tests use node:test.
  - Computer: Ubuntu 24.04 (x86_64) with Docker Engine and 16 GB of memory. A walkthrough passed on Ubuntu 24.04 x86_64 at 54c2f24. The current version has not completed beta validation. macOS is unvalidated. No Windows.
- **Privacy line under the button (unchanged):** Quarterback runs on your machine. During a run, Claude Code sends your task and the code it reads to Anthropic under your account. Data and privacy (link to `./privacy.html`)
- **Field labels (visible, not placeholder-only):** Work email; Which coding assistant do you use most?
- **Button states:** Send me the setup guide / Sending… / Registered. Check your inbox for the setup guide. / Error text keeps the input.
- **Note:** a registered signup is not proof the email arrived. The success text must not claim delivery; keep the existing registered vs email-status distinction in `interactions.js`.

## 7. "Research collaborations" strip audit

> **Superseded (KAN-67 senior 11002, item 6):** the removal proposal below is superseded by the owner's recorded
> decision to keep the strip as it is (10996). That decision is not verification of institutional endorsement
> (10999). The audit is kept as a record; nothing in this section is to be implemented.

**What the site claims today** (`landing_page/src/home-logos.html`, built into `landing_page/index.html` lines 138 to 139):

| Line | Claim |
| --- | --- |
| `home-logos.html:9` | Section accessible name: "Coding agents, the validated profile, and research collaborations" |
| `home-logos.html:32` | Visible group label: "Research collaborations" |
| `home-logos.html:34` | Item: "George Mason University" |
| `home-logos.html:35` | Item: "Harvard University" |

Placed in a logo strip next to tool and platform logos, under the label "Research collaborations", the two names
read as institutional research partners.

**Documented basis in the repository:**

- `landing_page/media/logos/SOURCES.md:5`: "the owner stated on 2026-11-10 that George Mason University and Harvard University have authorized use of their logos. We hold no written approval in the repo." This is an owner statement about logo use, not a record of a collaboration, and it is not written approval.
- `docs/website/redesign-2026-11.md:322, 334, 335, 340, 354, 382`: layout and asset notes only (text wordmarks because official files need a login or returned 403). No collaboration record.
- `docs/research/` contains only `kan107/red-evidence.md`. No collaboration notes, agreements or named individual collaborators for either institution were found in `docs/` or `landing_page/`.
- Outside the repository: the private project record (KAN-69, per the project notes) describes founder-reported conversations with individual George Mason University faculty and a PhD student, with no written agreement. Nothing was found for Harvard. Private Jira notes are not a public basis and cannot be cited on the site.

**Result:** there is no documented individual-collaboration wording in the repository for either institution, and nothing at all for Harvard University.

**Proposal:**

1. Remove the "Research collaborations" group (both institution names) from the logo strip, and change the section's accessible name to "Coding agents and the validated profile".
2. Do not show any institution name until the owner adds a written record to the repository (for example `docs/research/collaborations.md`) with the individual's consent to be named and the exact wording they approve.
3. If that record exists for an individual, use only individual wording in body text, not in the logo strip, for example: "Quarterback's evaluation design has been discussed with a researcher at George Mason University. This is an individual research conversation, not an institutional partnership or endorsement." Harvard University should not appear unless an equivalent record exists.
4. Update `landing_page/media/logos/SOURCES.md` to say the two text wordmarks were removed pending documentation.

## 8. Stale status statements in `landing_page/src`

| File:line | Current text | Why it is stale | Proposed text |
| --- | --- | --- | --- |
| `home-progress.html:1-7` (comment) | "PROGRESS, dated 2026-11-24 … branch kan107-consistency-design @ 2150ab6 (not merged …) … (branch kan44-sandbox-status, not merged). The credential scan and the live-restore check do not exist." | KAN-107 merged (#36/#37, Dec 8); safety controls merged (#38, Nov 28). Comment only, but misleads the next editor. | Rewrite to cite the manifest ids and PRs #36, #37, #38, #40. |
| `home-progress.html:11` | "Progress · November 24, 2026" | Superseded | "Progress · December 8, 2026" |
| `home-progress.html:13` | "Nothing on these three cards has shipped." | All three areas now have merged work | "Each card links to the public record it describes. Merged work is on the main branch; it is not a packaged release, and the beta is not yet qualified." |
| `home-progress.html:18` | "Status: In review" | KAN-107 merged and accepted | "Status: Merged, accepted after review" |
| `home-progress.html:20` | "… Integration testing continues. …" | Final main has 91 of 91 integration tests | "Quarterback now rejects a checklist whose checks contradict a call example written in the request. Automatic checklist drafting is still not reliable enough for self-service use." |
| `home-progress.html:22` | `November 24, 2026` | Date of an outdated state | `December 8, 2026` |
| `home-progress.html:23` | "On a review branch. Not merged into main." | Merged #36 344218d, #37 86ddb82 | "These consistency checks only. Not general understanding of requests or beta readiness." |
| `home-progress.html:24` | Links to branch commit 2150ab6 and `compare/main...kan107-consistency-design` | Points at a pre-merge branch | PR #36, PR #37, ci run 48158962075 |
| `home-progress.html:29` | "Status: Diagnosed" | Fix merged (#40) and accepted | "Status: Merged, accepted after review" |
| `home-progress.html:31` | "A more direct check is being tested." | Merged | "Quarterback now detects it from evidence tied to that container." |
| `home-progress.html:33` | `November 24, 2026` | Outdated | `November 28, 2026` |
| `home-progress.html:34` | "A diagnostic, not a shipped fix and not a customer failure rate." | The fix is merged | "The 4 of 50 diagnostic sample is not a customer failure rate." |
| `home-progress.html:44` | "Status: In preparation" | Controls merged (#38) | "Status: Merged; beta qualification in progress" |
| `home-progress.html:46` | "We documented current sandbox limits and identified remaining credential-output and cleanup checks. Private-code beta qualification is still open." | The credential scan, live-restore gate and cleanup ordering are merged | Card 3 text in section 5 |
| `home-progress.html:48` | `November 24, 2026` | Outdated | `November 28, 2026` |
| `home-progress.html:49` | "Documentation on a review branch. The remaining checks are not in Quarterback yet." | They are in main | "Merged safety controls are not private-beta qualification. The scan is not proof a patch contains no secrets." |
| `home-progress.html:50` | Links pinned to branch commit e7a6a69 | Pre-merge branch | PR #38 and its merge commit (see the note in section 5 about the sandbox-status doc) |
| `home-hero.html:6` | "Supervised demos" pill | Owner asked to remove it (10995) | Remove; keep limits near signup |
| `home-result.html:6` | "What it tells you, and what it doesn't." | 10995 replaces this section | "What we have tested" (section 3) |
| `home-result.html:7`, `:14` | Oct 15 run presented as the result | 10995: archive as history, not the latest headline | Move under "Earlier sample run, October 15, 2026 (history)" |
| `home-run.html:10` | "… A run on the current version will replace it after the next rehearsal." | The November 18 rehearsal already exists (`home-blueprint.html`) | "A historical sample from October 15, 2026, at Quarterback commit 3fc08fd. The November 18 rehearsal above is more recent." (or drop the section if the real-run story replaces it) |
| `home-blueprint.html:25` | "Interaction prototype; recording pending." | Check with the layout owner whether a recording now exists | If none: "Interaction prototype. Text version of the recorded terminal." |
| `hero.html:13` | "Where it stands, November 7, 2026. In supervised evaluation; …" | Dated a month back | "Where it stands, December 8, 2026. Pre-release, in supervised evaluation; not ready for self-service installation. Automatic checklist drafting is not yet reliable, so evaluations start from a checklist a person has written or reviewed. A benefit over Claude Code alone is not established." |
| `progress.html:4` | "Progress update · November 7, 2026" | Outdated | "Progress update · December 8, 2026", with the strip from section 4 |
| `progress.html:17-21` | "In review, not merged": README/setup guide, signup reliability | Both merged November 8 (#24 f5e5140, #25 609ef88) | Move both to "Merged into main" with PR links #24 and #25, November 8 |
| `progress.html:28` | "Contradictions can get through. A draft can pass validation while contradicting the request, and validation doesn't reliably catch that yet." | Partly addressed: contradictions with a written call example are now rejected (#37) | "Some contradictions can still get through. Quarterback now rejects checks that contradict a call example in the request, but other contradictions are not reliably caught." |
| `evidence.html:44-45` | "Two exploratory comparisons … A controlled evaluation with independently checked tasks is planned." | The accepted comparison is now the axios-5892 pair, and the six-task follow-up is paused | Result: "Not yet established". Method: "One accepted comparison on one previously seen task: 1 of 1 solved by each setup (evidence)." Limits: "No advantage shown. Research on fresh tasks is paused; planned measurements are listed as not measured." |
| `evidence.html:37-38` | "36 of 38 fixed and accepted … As of November 7, 2026" | Dated snapshot; `docs/review/issue-register.md` says its own status column was last refreshed 2026-10-16 | Re-check in Jira before publishing; keep the "as of" date matching the source |

Not stale (checked, keep): `evidence.html:27` "Qualifying a current commit is pending." (KAN-44 is still in progress); `home-progress.html:64` "Research on new tasks is paused." (halted; see section 5 for a clearer version).

## 9. Notes for the layout engineer

- Read numbers from `landing_page/src/data/evidence-manifest.json` by `id`; do not retype them.
- Render `value_text` and `limitation` together. A `null` value is shown as "not measured".
- The manifest's `jira_ref` is internal and must not be rendered.
- Keep the calibration strip visually separate from the paired cards; they measure different things.
