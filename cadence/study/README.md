# Cadence study edition: offline prototype (KAN-128)

**Synthetic data only. Not a study session, not study material.** Every fixture is labelled PLACEHOLDER. Real stimuli are prepared and validated independently by lab staff.

This is an isolated local prototype for senior ruling KAN-131 11534 item 2: one practice patch from a lab-issued dummy session code through decision, confidence 1–5, a one-line reason, elapsed time and a local export. The same patch is shown with a complete panel, an intentionally incomplete all-green panel, or no panel.

## Run it

```
cd cadence
node study/codes.mjs study/study-data complete incomplete absent   # lab: prints three codes, one per panel condition
node study/server.mjs                                             # http://127.0.0.1:8799/ (loopback only)
```

The server prints the lab export link, which carries a random local lab key: `/lab/export?format=csv&key=…` (JSON with `format=json`).

## What it guarantees (tested in `test/kan128-study-prototype.test.js`)

- The participant browser receives a whitelisted item (`payload.mjs`). Truth labels, omitted-check ids and scoring keys stay server-side, and the payload never names its condition.
- The patch, task and wording are identical across conditions; only the panel differs. The incomplete panel omits one requirement and is all green.
- A refresh resumes the same item with the same server-side start time. A repeated submission never creates a second answer; the first answer stands.
- A fresh code starts clean and cannot read or answer another code's session. Session files are named by a hash of the code.
- Time over the 6-minute soft limit is recorded as an overrun. The decision is never forced or rejected.
- No GitHub login, shared storage, live model, tracking or external network. Assets are local (Cadence's diff view and styles), with a same-origin CSP. During full simulated sessions, outbound connections, DNS lookups and fetches are recorded and must stay at zero.

## Not yet here

See the KAN-128 card for the list of missing controls: 16 placeholder fixtures, rounds and counterbalancing, preassigned omissions, debrief variants, withdrawal and reset, allocation checks and survey boundary mock.
