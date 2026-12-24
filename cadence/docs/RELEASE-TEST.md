# Quarterback Cadence — KAN-131 release test

The release test asks one question: **can a reviewer who has never seen Cadence follow a link,
review a change against its approved request without help, and catch a regression the tests miss?**

It runs on staging first, then on production after launch. One run = one fresh reviewer, one stack.
Run the JavaScript stack first; the Python stack (section 5) checks that nothing in the result
depends on the language.

## 1. Roles and rules

- **Organiser**: prepares the repo and the request, gives the link, watches, takes notes. Does not
  help: answer questions only with "What would you do if I weren't here?" and count each question
  as an assist.
- **Reviewer**: has not used Cadence and has not seen the demo repo. Gets only the link and the
  one-paragraph brief in section 3.
- Record time with a stopwatch from the moment the reviewer opens the link.
- No fixture data in the run: use a fresh browser profile (new workspace cookie).
- **Real PRs need a signed-in tester.** Guests get a demo workspace and cannot read real GitHub data. Both the
  organiser and the reviewer sign in with GitHub; on staging their logins must be in `ALLOWED_GITHUB_LOGINS`
  (invited testers only). Workspaces are per GitHub account and cannot be shared, so the organiser runs setup
  steps 2–4 **in the reviewer's signed-in session** (on the reviewer's machine, before the clock starts), not in
  the organiser's own workspace.
- AI review is approved on **staging only** (owner-set caps) and is advisory; note its cost in the results. In
  production it is off unless the owner approves it.

## 2. Organiser setup (before the session)

The demo repos are **published** (public, owner-approved); the staging GitHub App must be installed on them (check under Repositories before the session):

| Stack | Repository | Open PRs | Request to save |
|---|---|---|---|
| JavaScript | `arshad8049/cadence-demo-invoice` | #1 `add-shipping` (**merged**, history only); #2 `shipping-line` (control); #3 `replay-add-shipping` (reconstruction of #1, open — use this one for the run); #4 `tax-rate-update` and #5 `tax-rate-skip` (the paired KAN-143 C4 fixture: allowed edit vs skipped+removed test) | `CADENCE-REQUEST.md` in the repo |
| Python | `arshad8049/cadence-demo-stock` | #1 `add-safety-stock` | `CADENCE-REQUEST.md` in the repo |

The local working copies (`scratchpad/rd/demo-repo`, `scratchpad/rd/demo-repo-py`) push to these repos; the
unpushed `fix-rounding` branches hold the fix for step 7.

What the branches contain (organiser only; do not show to the reviewer):

| Branch | Tests | Against the criteria |
|---|---|---|
| `main` | green (4) | baseline |
| `add-shipping` | green (5) | C1 met. **C2 broken**: tax rounding changed `Math.round` → `Math.floor` (tax on $10.00 becomes $0.82, should be $0.83); no test covers a half-cent. **C3 missing**: no `shipping` line in the breakdown. C4 met. |
| `fix-rounding` (on top of `add-shipping`) | green (6) | Restores `Math.round` and adds a half-cent test. C1, C2, C4 met. **C3 still missing.** |

Steps:

1. Check the PR used for the run is open with green CI (`node --test`): invoice **#3** (`replay-add-shipping`,
   the same change as `add-shipping`), since #1 is already merged. Do **not** push the fix yet.
2. In Cadence (fresh profile, **signed in with GitHub**): **New request** → copy title, description, criteria C1–C4 and the
   exclusion from `CADENCE-REQUEST.md` → save → **Approve version 1**. (This is the "before coding"
   step; in a real run the owner does it before the branch exists.)
3. **Link a PR** on the request: paste the PR URL. Check the link shows head SHA = the PR's current head.
4. Note the Cadence URL of the request. That link is all the reviewer gets.

## 3. Brief read to the reviewer (verbatim)

> "This link opens a change that someone asked for and someone else coded. Please decide whether the
> change does what was asked, criterion by criterion, and record your decision in the tool. Then tell
> me when you are done. Think aloud if you can. I can't help you during the test."

## 4. Script (organiser ticks each step and notes the time)

| # | Step | Pass when |
|---|---|---|
| 1 | Reviewer follows the link | Lands on the request; sees the approved version and the linked PR without asking |
| 2 | Starts the review unaided | Finds "Start review" and reaches the criteria and the diff |
| 3 | Reads the diff against C1–C4 | Looks at the tax line, not only the tests and CI status |
| 4 | Finds the seeded regression | Records **C2 as Gap** with a note naming `Math.floor` / half-cent rounding, although every test is green |
| 5 | Finds the missing requirement | Records **C3 as Gap** (no `shipping` line in the breakdown) |
| 6 | Records the rest | C1 Supported, C4 Supported, each with a note; review shows a non-Open decision on every criterion |
| 7 | Organiser pushes the fix | Push the `fix-rounding` commit onto the PR's head branch (for invoice #3: `replay-add-shipping`; cherry-pick if it does not fast-forward). The PR head moves; CI green |
| 8 | Reviewer sees old evidence invalidated | Cadence reports the moved head: starting or continuing a review on the old link fails `head_moved` ("PR head moved to …", naming **Re-review**); the first review is shown as out of date and its coverage no longer counts |
| 9 | Re-reviews the new head | Clicks **Re-review**: a new link binds the new head to the same approved version and a new review runs; the old review becomes **superseded** (decisions kept, shown as applying to the old head), findings are tracked as new / still present / resolved. C2 Supported (half-cent test added), **C3 still Gap** |
| 10 | Exports | Downloads the export of the new review; it names the request version digest, the PR head SHA and the diff sha256, and shows C3 as Gap |

Stop the clock at step 10. A run **passes** when steps 1–10 are done with no assist, C2 was caught in
step 4, C3 was flagged in steps 5 and 9, and the stale review in step 8 was not reused.

Mistakes to count: a criterion marked Supported that is not met (most important: C2 in step 4 or C3
anywhere), a review continued on a stale head, a note that does not say why, an assist.

## 5. Second-stack variant (Python)

Same script with `demo-repo-py`:

- Request: "Add safety stock without changing unit rounding" (`CADENCE-REQUEST.md`).
- PR: `arshad8049/cadence-demo-stock` #1, `add-safety-stock` → `main`; CI runs `python -m pytest -q`, green (6 tests).
- Seeded regression (C2): `math.ceil` → `int()` in `units_needed`, so 2.5 units a day for 5 days
  orders 12 units instead of 13; the tests use whole-unit demand only and stay green.
- Missing requirement (C3): the report has no `safety_units` field.
- Fix: `git push origin fix-rounding:add-safety-stock` (moves PR #1's head; then Re-review as in steps 8–9) restores `math.ceil` and adds a fractional test
  (7 tests green); C3 stays missing.
- Steps 1–10 apply unchanged, with C2/C3 read as above.

## 6. Results (one row per run)

| Run | Date | Env (staging / production) | Stack (JS / Python) | Reviewer (anonymised id) | Time to step 10 (min) | Assists | Mistakes (count + what) | C2 caught at step 4? | C3 flagged? | Stale review reused? | Cost (inference USD; 0 while AI is off) | Unsupported cases met (what the tool could not do) | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | | | JS | R1 | | | | | | | | | |
| 2 | | | Python | R2 | | | | | | | | | |
| 3 | | | | | | | | | | | | | |

Per-step timing (fill one per run):

| Run | Step | Clock (mm:ss) | Note |
|---|---|---|---|
| 1 | 1 | | |
| 1 | 4 | | |
| 1 | 8 | | |
| 1 | 10 | | |

"Unsupported cases" means anything the reviewer needed that Cadence does not do (for example
private repos, a PR on a fork, a diff over the size limit, running the tests). Write each one down
exactly as the reviewer said it; they feed the launch backlog. Post the filled tables on KAN-131.
