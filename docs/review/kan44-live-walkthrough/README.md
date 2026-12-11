# KAN-44 gate 1: bounded real-auth walkthrough (Mode K), 2026-12-11

Plan 11060, approved 11062. Operator: the owner, in a 4-core GitHub Codespace (Ubuntu 24.04.3, x86_64),
kit `scripts/qb31-walkthrough.sh` from main after PR #67 (`89d01ad`), QB checked out at the accepted
candidate `3a44664c3e7f9e72a846d8e8c8072fb97d3c6cd5`. Login route: Mode K (`ANTHROPIC_API_KEY`, dedicated
Console workspace with a $10 cap, stop at $5). Spend reported by the owner: about $0.20.
Real runs: 2 (cap 3), plus 1 invalid-key drill with a dummy key.

Files here are the kit's output, unedited (`evidence.md`, `steps.tsv`, `run-ids.txt`, `logs/`). The kit
redacts the key in its logs (`ANTHROPIC_API_KEY=[REDACTED]`); a scan for `sk-ant-` and GitHub token
prefixes found nothing. Paths under `/home/vscode` are the Codespace's generic user.

## Result: 10 of 12 steps PASS; steps 7 and 9 marked FAIL by the kit's strict host check

| Run | Outcome | Proxy (INFERENCE) |
|---|---|---|
| 1d0e3fad (step 7) | VERIFIED, 1 attempt, 4/4 ACs; replay reproduced; patch applied, `0 10 7` | 3 × `TCP_TUNNEL/200 api.anthropic.com`; 1 × `TCP_DENIED/403 registry.npmjs.org` |
| 4ddb1471 (step 9 rerun after Docker stop/start) | VERIFIED, 1 attempt | 3 × `TCP_TUNNEL/200 api.anthropic.com`; 1 × `TCP_DENIED/403 registry.npmjs.org` |
| fe3239df (step 9b, dummy key) | ERROR, 1 attempt, no exportable patch | not captured (see F3) |

The DEPS proxies of both runs logged no CONNECT at all.

## Findings (for the senior; none is fixed here)

- **F1 (kit strictness, not an egress leak).** Every non-Anthropic CONNECT was refused by the proxy
  (`TCP_DENIED/403`); the only tunnels opened were to `api.anthropic.com`. The kit counts any other host as
  BAD, even a denied one, which is why steps 7 and 9 read FAIL. The refused request to `registry.npmjs.org`
  comes from inside the agent sandbox about 5 s after the first API calls; its cause is not shown in these
  logs (a likely but unconfirmed source is Claude Code's own update/version check). Ruling needed: is a
  denied attempt acceptable for T-POLICY Mode K, or must the agent make none?
- **F2 (kit: step 9 counts step 7 again).** Step 9's host list ("6 / 2") is the sum over both runs, because
  the logs directory keeps step 7's proxy logs. Per run it is 3 / 1, as above.
- **F3 (drill evidence is thin).** Step 9b's expectation says "with a sign-in hint". The run shows only
  `agent execution failed (failed)`, `outcome_reason` is null, and the user is not told the key was
  rejected. The kit passed the step on outcome ≠ VERIFIED and no patch alone. The drill also ran outside
  the proxy watcher, so there is no log showing the API refused the key; the ERROR's cause is not proven.
- **F4 (time).** The L2 context step took about 180 s in every run (180051, 180070, 180055 ms), which looks
  like a timeout with the local `deepseek-r1:7b` on CPU, not real work. Wall time per run was 195–325 s.

A pass here is an internal engineering result for gate 1 only. It is not beta readiness, and it says nothing
about research effectiveness.
