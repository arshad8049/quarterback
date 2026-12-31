# Cadence study edition: offline prototype (KAN-128)

**Synthetic data only. Not a study session, not study material.** Every fixture is labelled PLACEHOLDER. Real stimuli are prepared and validated independently by lab staff.

This is an isolated local prototype for senior ruling KAN-131 11534 item 2: one practice patch from a lab-issued dummy session code through decision, confidence 1–5, a one-line reason, elapsed time and a local export. The same patch is shown with a complete panel, an intentionally incomplete all-green panel, or no panel.

## Run it

```
cd cadence
node study/codes.mjs study/study-data study 4                      # lab: four full-session codes (allocation rows 0-3)
node study/codes.mjs study/study-data complete incomplete absent   # optional: single-patch demo codes, one per panel condition
node study/server.mjs                                             # http://127.0.0.1:8799/ (loopback only)
```

A replacement for a dropout reuses the dropout's allocation row: `node study/codes.mjs study/study-data study 1 --replaces <CODE>`.

Lab endpoints take the lab key only in the `X-Lab-Key` header, never in a URL (KAN-128 11558): a `?key=` query is refused with 400 and logged without the key. The server prints no key and no key-carrying link. It reads the key from `STUDY_LAB_KEY`, or generates one and writes it to `<data>/lab-key` (owner-only file). Example: `curl -H "X-Lab-Key: $STUDY_LAB_KEY" -H "X-Lab-Actor: lab-1" http://127.0.0.1:8799/lab/export?format=csv`.

## What it guarantees (tested in `test/kan128-study-prototype.test.js`)

- The participant browser receives a whitelisted item (`payload.mjs`). Truth labels, omitted-check ids and scoring keys stay server-side, and the payload never names its condition.
- The patch, task and wording are identical across conditions; only the panel differs. The incomplete panel omits one requirement and is all green.
- A refresh resumes the same item with the same server-side start time. A repeated submission never creates a second answer; the first answer stands.
- A fresh code starts clean and cannot read or answer another code's session. Session files are named by a hash of the code.
- Time over the 6-minute soft limit is recorded as an overrun. The decision is never forced or rejected.
- No GitHub login, shared storage, live model, tracking or external network. Assets are local (Cadence's diff view and styles), with a same-origin CSP. During full simulated sessions, outbound connections, DNS lookups and fetches are recorded and must stay at zero.

## Full synthetic session (item 3, tested in `test/kan128-study-rounds.test.js`)

A study code works through ten slots and then the end of the session:

1. **Two practice patches, not scored:** one with a panel and one without.
2. **Round 1:** four patches, labelled Patch A–D.
3. **Break:** it cannot be skipped by answering ahead.
4. **Round 2:** four patches, Patch E–H.
5. **Mock survey:** NASA-TLX per round, four trust items and which round was easier. Scales only, no free text.
6. **Debrief.** It has two variants: one names the participant's own patch with the incomplete panel, the other says none of their panels were incomplete. Both restate the financial interest and the withdrawal route.
7. **Keep or withdraw choice.**

**Pool and allocation (`allocation.mjs`).**
- The pool is 16 PLACEHOLDER patches: `c1`–`c8` are correct and `w1`–`w8` incorrect. `cN` and `wN` share a task, and no participant sees both.
- **Rounds:** each has two correct and two incorrect patches. The panel appears in one round only, and the panel round comes first for every other code.
- **Incomplete panels:** preassigned only on an incorrect panel item, at most one per code, for every other code. KAN-128 11558: they fall in round 1 and round 2 equally often (2/2 at N=8, 3/2 at N=10, 3/3 at N=12, 4/4 at N=16), each patch is omitted at most once in 16 codes, a replacement on a dropout's row restores the balance, and one unreplaced dropout stays within 2. H4 stays exploratory.
- **Balance tolerance:**
  - with 8, 10 or 12 completers, each patch's exposures per arm differ by at most 1 across patches, and by at most 1 between arms (8 and 12 are exact);
  - one dropout without replacement keeps the spread within 2;
  - a replacement on the dropout's row restores the full balance.

**Interruption.** A refresh or a server restart resumes the same patch with the same server-side start time. The resume is counted (`resumes` in the export).

**Duplicates.** A repeated submission for an answered patch returns `duplicate: true`; the first answer stands. Going over 6 minutes is recorded as an overrun and never forced.

**Lab endpoints.** All need the local lab key in the `X-Lab-Key` header; `X-Lab-Actor` names the lab person for the audit log.

| Endpoint | What it does |
|---|---|
| `GET /lab/export?format=json\|csv[&include=survey]` | Redacted coded decisions, with the panel condition as lab metadata. Truth labels, correct answers and fixture ids are excluded. Survey answers are joined by session code. |
| `GET /lab/analysis` | The only place truth joins decisions: lab-side analysis, never participant-facing. |
| `GET /lab/reconcile` | Per-code recorded vs allocated counts, completers and per-patch exposures. |
| `POST /lab/withdraw {code}` | Places a withdrawal hold if none exists, then deletes the code's session, survey hand-off and survey answers from active storage, marks the code withdrawn (refused with 410 afterwards) and logs a hashed entry with the backup note: backups expire on the institutional schedule, to be confirmed. If a delete fails it answers 500 `cleanup_failed`; the hold and the exclusion stay, and the call can be retried. |
| `GET /lab/holds` | Withdrawal holds with their state: `pending_cleanup` (data still in active storage, already excluded) or `cleaned`. |
| `POST /lab/reset {code}` | Clears a session after a technical failure so the code starts again, and logs a hashed entry. |

**Survey boundary (mock).** The hand-off writes `out/survey-handoff-<code>.json` with only `session_code`, `round_order` and `survey_version`. The answers go to `out/survey-<code>.json`. No truth, omissions or scoring keys cross.

## Controls added without an institutional decision (tested in `test/kan128-study-controls.test.js`)

- **Mock consent (DRAFT).** Study codes open on a consent screen whose wording comes from the v2.1 draft (`consent.mjs`, version `draft-v2.1-mock-1`). Nothing is stored before consent. Agreeing records only `consent.at` and `consent.version` against the code. Declining ends the session, keeps no session, survey or hand-off data, and closes the code (410). Single-patch demo codes skip consent.
- **Withdrawal hold (KAN-128 11558).** When a participant chooses "withdraw", a hold is written to `withdrawal-holds.json` before anything else. From that moment the session is excluded from `/lab/export` (JSON and CSV), `/lab/analysis`, survey answers, `/lab/reconcile`, completer and replacement counts, even before `/lab/withdraw` deletes its files. The hold survives a restart, repeated requests record one hold, and a held code may be replaced on its allocation row. JSON exports list held codes (`withdrawal_holds`, codes only) with an instruction to delete them from any earlier export. Raw session codes remain in local files and audit entries until the data are purged; a deadline does not remove the link between a code and its records.
- **Lab-key access log.** Every `/lab/*` call appends `{at, action, actor, code, outcome}` to `lab-audit.log.jsonl`, including refused calls with a wrong key or a key in the URL. `actor` is the `X-Lab-Actor` identifier (`unidentified` if absent), never the key. Answers, reasons and truth are never logged. The lab reads it at `GET /lab/audit`.
- **Dropout replacement (proposal for the PI).** `POST /lab/replace {code}` marks an unfinished study code `dropped` and issues one replacement code on the same allocation row. A completed code is never replaced (`not_a_dropout`), and a code is replaced at most once. `replacement_rule: 'none'` turns this off (`replacement_disabled`).
- **Retention, backups and withdrawal deadline** (`config.mjs`; every value is a placeholder, *to be set by PI/ORIA*, shown at `GET /lab/config`):
  - `withdrawal_deadline_days` (30): `POST /lab/withdraw` after the deadline is refused (`withdrawal_deadline_passed`) with a clear message and deletes nothing.
  - `retention_days` (1825): `GET /lab/retention` lists expired codes (dry run). `POST /lab/purge-expired` deletes their coded data and marks them `purged`.
  - `backup_expiry_days` (35): the backup note on withdrawal and purge states it.
  - `replacement_rule` (`same_row`).
- **Accessibility basics.**
  - Each screen moves focus to its heading.
  - Radio rows and buttons show a visible focus ring.
  - Every control is labelled, and errors are tied to their forms with `aria-describedby`.
  - Light-theme text tokens meet WCAG AA (static test).
  - `study/tools/keyboard-run.mjs` completes a full session keyboard-only in a headless browser with outbound requests blocked, and reports invisible focus and low-contrast text: `PLAYWRIGHT_CORE=<playwright-core> CHROME=<headless shell> node study/tools/keyboard-run.mjs <outDir>`.

## Missing controls (not in this prototype)

- **Lab-staff stimuli:** real study stimuli and their independent validation by lab staff. The placeholders are not study materials.
- **Study deployment:** a separate study deployment under lab control (preferably Mason-hosted), with primary records and an auditable copy in approved Mason storage.
- **Survey tool:** a real survey tool and its export, mapped end to end, plus a decision on where the survey answers live (PI/ORIA).
- **Real values:** the real retention period, withdrawal deadline and backup schedule (PI/ORIA). The code enforces placeholders only.
- **Lab roles:** lab-staff accounts and a role split. There is one local lab key here; the audit log records the self-declared `X-Lab-Actor`, not an authenticated identity.
- **Consent:** the final consent wording and any withholding (Mason determination). The consent here is a mock and is not a record.
- **Completers:** whether replacement is used at all, and the target number of completers (PI decision).
- **Accessibility:** a full review with screen readers (VoiceOver/NVDA) and by an accessibility specialist. Only automated basics are covered.
