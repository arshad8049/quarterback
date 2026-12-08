# KAN-96: OOM miss history (maintained)

**History last searched 2026-11-28.** Nothing after that date has been searched; the omissions and unverified entries below are kept as recorded.

This is the maintained record of CI runs in which a real OOM kill was **not** reported, plus the red runs that are part of the KAN-96 evidence. Add new rows here; a success summary on Jira or a PR does not replace a row. Design and the decision rule are in `docs/design/kan96-oom-evidence.md`.

## Accepted scope (senior, KAN-96)

* The cgroup observer is **supplementary, fallible, positive** evidence. It can add an `oom`; it cannot prove there was none.
* `unavailable` is never "no OOM".
* Exit 137 alone is not proof of OOM.
* A recurrence is reported from **ordinary main CI**, with the first failing logs and the exact SHA, **without rerunning**.

## The test

`test/integration/qb02-sandbox-docker.test.js`, suite "sandbox docker foundation", test **"OOM-killed child under a main process that exits 0 is classified oom"**. Before #40 the assertion required Docker's own flag. Every miss below failed with the same text:

```
OOM-killed child under a main process that exits 0 is classified oom — OOMKilled reported —
{"state":"completed","reason":"exit 0","exit_code":0,"oom_killed":false,"stdout":"child exit 137\n","stderr":"Killed\n"}
```

The child was killed (exit 137, "Killed"), the main process exited 0, and Docker reported `OOMKilled: false`, so the stage read `completed`.

## Misses of that test (workflow `ci`, job `integration`, attempt 1, none rerun)

Found by reading the failed-job logs (`gh run view --log-failed`) of every failed run among the 200 most recent `ci` runs, on 2026-11-28. In each, this was the **only** failing test in the job. Times are run creation, UTC.

| # | Date (UTC) | Branch | SHA | Run | Integration |
|---|---|---|---|---|---|
| 1 | 2026-11-13 18:30 | kan113-runner-prep | 138eb07 | [43483310406](https://github.com/arshad8049/quarterback/actions/runs/43483310406) | 80/81 |
| 2 | 2026-11-13 19:30 | kan113-runner-prep | 1dae71e | [43492886694](https://github.com/arshad8049/quarterback/actions/runs/43492886694) | 80/81 |
| 3 | 2026-11-14 15:33 | kan117-handoff | f8a19ea | [43610841066](https://github.com/arshad8049/quarterback/actions/runs/43610841066) | 80/81 |
| 4 | 2026-11-15 06:03 | opus-arm-a | 78fc49e | [43683705884](https://github.com/arshad8049/quarterback/actions/runs/43683705884) | 80/81 |
| 5 | 2026-11-15 06:05 | opus-arm-a | def6dff | [43683856620](https://github.com/arshad8049/quarterback/actions/runs/43683856620) | 80/81 |
| 6 | 2026-11-15 06:06 | opus-arm-a | 56784c1 | [43683909325](https://github.com/arshad8049/quarterback/actions/runs/43683909325) | 80/81 |
| 7 | 2026-11-15 06:47 | opus-arm-a | 3ac1800 | [43687005643](https://github.com/arshad8049/quarterback/actions/runs/43687005643) | 80/81 |
| 8 | 2026-11-15 06:48 | opus-arm-a | 0c5418e | [43687144013](https://github.com/arshad8049/quarterback/actions/runs/43687144013) | 80/81 |
| 9 | 2026-11-15 18:51 | kan117-axios-mocha | 3c22fa1 | [43749074650](https://github.com/arshad8049/quarterback/actions/runs/43749074650) | 80/81 |
| 10 | 2026-11-15 19:00 | kan117-axios-mocha | d5c7564 | [43749903411](https://github.com/arshad8049/quarterback/actions/runs/43749903411) | 80/81 |
| 11 | 2026-11-15 20:34 | kan117-axios-mocha | e4a4839 | [43758877774](https://github.com/arshad8049/quarterback/actions/runs/43758877774) | 80/81 |
| 12 | 2026-11-16 01:39 | kan117-axios-mocha | 48b3e53 | [43787530813](https://github.com/arshad8049/quarterback/actions/runs/43787530813) | 80/81 |
| 13 | 2026-11-16 22:50 | kan117-axios-mocha | c762d98 | [43973903114](https://github.com/arshad8049/quarterback/actions/runs/43973903114) | 80/81 |
| 14 | 2026-11-17 04:14 | kan117-axios-mocha | de2822b | [44015796954](https://github.com/arshad8049/quarterback/actions/runs/44015796954) | 80/81 |
| 15 | 2026-11-17 04:28 | kan117-axios-mocha | 55469f9 | [44017454553](https://github.com/arshad8049/quarterback/actions/runs/44017454553) | 80/81 |
| 16 | 2026-11-17 18:17 | kan117-axios-mocha | 6d6c8b7 | [44146278955](https://github.com/arshad8049/quarterback/actions/runs/44146278955) | 80/81 |
| 17 | 2026-11-17 18:57 | kan106-l1-passage-ids | cc83670 | [44153441086](https://github.com/arshad8049/quarterback/actions/runs/44153441086) | 80/81 |
| 18 | 2026-11-17 22:44 | kan117-axios-mocha | 8034415 | [44193044221](https://github.com/arshad8049/quarterback/actions/runs/44193044221) | 80/81 |
| 19 | 2026-11-18 19:40 | kan114-u2 | f33843a | [44382781990](https://github.com/arshad8049/quarterback/actions/runs/44382781990) | 80/81 |
| 20 | 2026-11-18 20:54 | kan67-progress-2026-11-19 | f1331a8 | [44395962546](https://github.com/arshad8049/quarterback/actions/runs/44395962546) | 80/81 |
| 21 | 2026-11-24 23:14 | kan44-dryrun-metrics | b22608b | [45508221643](https://github.com/arshad8049/quarterback/actions/runs/45508221643) | 80/81 |
| 22 | **2026-11-26 23:48** | **main** | **59abda9** | [**45913096363**](https://github.com/arshad8049/quarterback/actions/runs/45913096363) | **80/81** |
| 23 | 2026-11-27 03:13 | kan44-dryrun-metrics | d6475b5 | [45932889393](https://github.com/arshad8049/quarterback/actions/runs/45932889393) | 80/81 |
| 24 | 2026-11-28 03:54 | kan107-consistency | 1a09fc9 | [46105033130](https://github.com/arshad8049/quarterback/actions/runs/46105033130) | 81/82 |
| 25 | 2026-11-28 04:31 | kan107-consistency | bcdfe01 | [46107904576](https://github.com/arshad8049/quarterback/actions/runs/46107904576) | 81/82 |

**Row 22, main 59abda9 (omitted at the time).** Commit 59abda9 is KAN-67 website photos (`landing_page/` files): the commit changed website files only; the OOM-test failure's cause is not established by that diff. It was on ordinary main CI, before the fix in #40. The junior did not report it when it happened; it was disclosed late in KAN-96 10874, and the senior asked in 10877 for it to be recorded here, not only in a success summary.

**Rows 24 and 25** are on `kan107-consistency` commits that did not yet contain the #40 fix.

The design file's diagnostic runs (45503431684: 4 of 50 Docker misses; 45509067778: 3 observer misses, row 16 a joint miss) are deliberate experiments, not ordinary CI, and are recorded there.

## Other KAN-96 red runs kept in the evidence

| Date (UTC) | Branch | SHA | Run | What failed |
|---|---|---|---|---|
| 2026-11-24 22:46 | kan96-oom-classify | 0cf27f2 | [45504050360](https://github.com/arshad8049/quarterback/actions/runs/45504050360) | unit 20/22/24, 13 failing each: the planned red phase of the decision part (for example "exit 137 alone is not OOM evidence") |
| 2026-11-27 03:19 | kan96-oom-producer | d179d71 | [45933453765](https://github.com/arshad8049/quarterback/actions/runs/45933453765) | integration 39/83: "KAN-96: every recorded stage carries its OOM evidence from the real producer (gated and armed on a Linux cgroup v2 host)" |
| 2026-11-27 16:09 | kan96-oom-producer | 0761bb3 | [46031239493](https://github.com/arshad8049/quarterback/actions/runs/46031239493) | **fixture race:** unit (20) 1020/1032 and unit (24) 1118/1120, one failure each, "KAN-96 run record: the stage evidence is kept (pipeline stageOom)". Cause: the stand-in Docker test fixture wrote fake cgroup files with `writeFileSync`, so a reader could see a truncated file. Test-only |

**Fix of the fixture race:** 1d30d72 ("the stand-in Docker writes fake cgroup files atomically"), test-only. CI at 1d30d72: run [46033621424](https://github.com/arshad8049/quarterback/actions/runs/46033621424), every job green (verified from the run's job logs on 2026-11-27, reported in KAN-96 10841/10853). The senior accepted 1d30d72 as a new candidate run in 10866.

Not an OOM miss: run 45934553518 (d0529bf, kan96-oom-producer, 2026-11-27 03:30) failed integration 82/83 on the G5c test "Docker unavailable past the deadline → nothing claimed, retried, infra_error, cleaned up when it returns (G5c)". G5c is tracked separately and is listed here only so nobody counts it as an OOM miss.

## Fix

#40 (`kan96-oom-producer`, head 1d30d72) merged to main as **824d41f**. ci run [46168360769](https://github.com/arshad8049/quarterback/actions/runs/46168360769): integration 91/91 (verified from the job logs on 2026-11-28: unit 20 1130/1141, 22 and 24 1228/1229, integration 91/91 plus T-LIFE 1/1; KAN-44 10873).

After #40 a miss of this test is a failing integration test only when **both** Docker and the observer miss the kill (a joint miss). Any new row here is reported from ordinary main CI with the first failing logs and exact SHA, without rerunning.

## How this was gathered, and its limits

* Window: the 200 most recent `ci` runs, read on 2026-11-28. Older runs were not searched. The oldest run in the window was not recorded before GitHub became unavailable, so where the window starts is **unverified: GitHub unavailable**. The earliest miss found is 2026-11-13.
* After the logs were downloaded, the GitHub account stopped answering (403 "account was suspended", later 404/401). Every row in the misses table comes from a failed-job log that was downloaded before that happened.
* Only runs whose latest attempt failed were read. One run in the window had a second attempt (45505323679, success); its first attempt's logs were not read, so a miss there is possible and not recorded (**unverified: GitHub unavailable**).
* A miss is counted only when the failed-job log shows the `✖` line for this test. Runs that failed for other reasons and passed this test are not counted.
