# UI test matrix (KAN-153 senior 11212)

Every UI test in `test-ui/ui.test.cjs` runs in all four mock scenarios. None is skipped there: a test that checks guest-only behaviour keeps those assertions in guest runs and makes the matching signed-in assertions in signed-in runs (marked "paired" below); tests that need a specific state set it themselves (mock cookie / `POST /api/__mock/ai`, mock only).

| Mode | How to run | Detected as | Result on bf971f9 (#82 after main 7d4c29e + integration) |
|---|---|---|---|
| guest-off | `node cadence/test-ui/ui.test.cjs` | `# mode guest-off` | 103 passed, 0 failed |
| guest-on | `MOCK_AUTH=on node cadence/test-ui/ui.test.cjs` | `# mode guest-on` | 103 passed, 0 failed |
| signed-in-ai-off | `MOCK_AUTH=signed_in node cadence/test-ui/ui.test.cjs` | `# mode signed-in-ai-off` | 103 passed, 0 failed |
| signed-in-ai-on | `MOCK_AUTH=signed_in MOCK_AI=on node cadence/test-ui/ui.test.cjs` | `# mode signed-in-ai-on` | 103 passed, 0 failed |

The mock's `GET /api/ai` now has three states like the Worker: guest (`sign_in_required` plus the server's reasons; the mock switch never enables AI for a guest), signed in with AI off (server reasons only), signed in with AI on (no reasons). `MOCK_AI=on` enables AI for every new signed-in workspace.

#82 final (KAN-131 senior 11222): main 7d4c29e (#81 merged at 31a9c38) and kan153-c4-integration merged into kan153-redesign; the tree equals the integration branch plus the 11222 wording fix. The senior 11220 same-file duplicate-title case (fixture s11) is covered through the Worker, request list, both exports and the hand-off brief in `cadence/test/integration-nhr.test.js` (rows 7-9 there); the UI rows below cover the cross-file case.

Integrated tree (kan153-c4-integration, KAN-131 senior 11213): the redesign plus #81 (KAN-143 C4 gate, needs-human-review) adds 8 UI tests (rows 27 and 97-103). They sign in first and turn AI on through the mock switch (`{gate:true}`, or `{gate:'dup', claim}` for the senior 11216 duplicate-name repro, which runs the Worker's real analyzeTestChanges + gateTestFindings), so they run with the same assertions in all four modes.

The 15 signed-in failures reported earlier were guest assertions running in a signed-in workspace (12 of them also failed on the untouched integration branch) plus three onboarding tests that loaded demo data through the guest-only "Load sample demo" row. Each now makes the signed-in assertion instead: signed-in users are led to connect or open a repository, never to demo data (`KAN-153 11212 onboarding`); data for other checks is created through the API, not the UI.

| # | Test | Scenario handling | guest-off | guest-on | signed-in AI-off | signed-in AI-on |
|---|---|---|---|---|---|---|
| 1 | shell: title, wordmark, staging badge, nav, primary actions | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 2 | routes: nav clicks and deep-link reloads | same assertions in every mode | pass | pass | pass | pass |
| 3 | request: create with no PR, persists across reload, approve, link refused then linked, review | AI-off / AI-on assertions | pass | pass | pass | pass |
| 4 | fixture demo: labelled seed, fixture finding pill, highlighted lines, export | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 5 | retrospective import is labelled everywhere; PR description kept separate | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 6 | retrospective loop: add criteria, approve (imported PR linked automatically), review; unbound QB evidence stays Unknown | same assertions in every mode | pass | pass | pass | pass |
| 7 | repositories (guest): "Add repository" shows the sign-in requirement instead of a form; fixture repo can be removed | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 8 | settings: usage card, typed-confirmation reset in an in-page modal | AI-off / AI-on assertions | pass | pass | pass | pass |
| 9 | keyboard shortcuts, help overlay, search focus, theme persistence | same assertions in every mode | pass | pass | pass | pass |
| 10 | 390px: no horizontal overflow on every screen; sidebar collapses to a menu | same assertions in every mode | pass | pass | pass | pass |
| 11 | guest: the Import page shows the sign-in requirement (no URL form); real PR imports are refused with sign_in_required | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 12 | link errors stay inline next to the field with the API message; input kept (guest real PR: sign-in required; rate limit) | same assertions in every mode | pass | pass | pass | pass |
| 13 | PR description renders as safe plain text in the collapsed box | same assertions in every mode | pass | pass | pass | pass |
| 14 | naming: "New request" creates a request; "Start review" opens a review | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 15 | steps agree: "What happens next" matches the 5-step checklist; complete needs a decision that is not Open | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 16 | fixture review: C3 gets the test.skip rule finding; AI row says not enabled, then a separate fixture example | AI-off / AI-on assertions | pass | pass | pass | pass |
| 17 | review page: lines wrap by default with a "Wrap lines" toggle; decision notes grow to fit | same assertions in every mode | pass | pass | pass | pass |
| 18 | reviews list at 1440: columns align across rows; the outstanding text does not overlap the action | same assertions in every mode | pass | pass | pass | pass |
| 19 | copy: singular criterion, Edit (creates v2), no toast carried onto the review page | same assertions in every mode | pass | pass | pass | pass |
| 20 | security headers on HTML and static responses | same assertions in every mode | pass | pass | pass | pass |
| 21 | sign-in: "Sign in with GitHub — coming soon" is shown disabled while sign-in is off (a live link when on); guest mode unchanged | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 22 | inbox: nav + empty state; fixture PR after Refresh shows head and link; throttled refresh; link and import from the inbox | same assertions in every mode | pass | pass | pass | pass |
| 23 | repositories: manually added repos are listed under the public list for guests (coming soon while sign-in is off) | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 24 | repositories (signed in, KAN-143): manual add of a repo without the App shows "Install Quarterback Cadence on this repository to connect it" with the install link next to the field | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 25 | AI while disabled: one plain notice per review, "AI review off" per criterion, no config names; details only in Settings | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 26 | AI enabled (mock): Run AI review, advisory label, citation chip scrolls the diff to the cited line | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 27 | KAN-143 (mock): a gated test-removal finding reads "Needs human review" in text (not colour alone), with the reason and "Model said: at-risk" | signs in first (AI runs only for signed-in users), AI on via the mock switch {gate:true}; same assertions in every mode; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 28 | AI failure (mock): ai_failed shows the reason and a Retry AI review button | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 29 | settings: Usage & limits shows proposed caps, usage today/month and the free allowance placeholder | same assertions in every mode | pass | pass | pass | pass |
| 30 | Delete this review: confirmation, then the review and its diff are gone | same assertions in every mode | pass | pass | pass | pass |
| 31 | re-review: fixture fix push, new review on the new head, findings resolved, decisions as hints; Unresolved + history on the request | same assertions in every mode | pass | pass | pass | pass |
| 32 | export: text and JSON links; the text footer digest verifies; tampering is detectable | same assertions in every mode | pass | pass | pass | pass |
| 33 | QB evidence binding problems are explained in plain language | same assertions in every mode | pass | pass | pass | pass |
| 34 | copy: "1 referenced line" is singular and file counts pluralise | same assertions in every mode | pass | pass | pass | pass |
| 35 | wrapped diff lines hang under the code column, not under the +/− sign | same assertions in every mode | pass | pass | pass | pass |
| 36 | review header at 1440: one-line title with a title attribute; Export menu; Delete in a separate More menu | same assertions in every mode | pass | pass | pass | pass |
| 37 | 390px: request with a superseded head: card actions wrap inside the card; toasts sit at the bottom clear of the action row and auto-dismiss | same assertions in every mode | pass | pass | pass | pass |
| 38 | toast on a plain page sits at the bottom at 390 | same assertions in every mode | pass | pass | pass | pass |
| 39 | 11175 A: uploaded QB evidence is "Imported — unverified"; status stays Unknown; the file result is shown as reported by the file; rejected mapping explained | same assertions in every mode | pass | pass | pass | pass |
| 40 | 11175 A: a matching head with a conflicting patch digest is shown as not matching | same assertions in every mode | pass | pass | pass | pass |
| 41 | 11175 allowed paths: editor field, per-file scope on the review (in/out of scope), and "Scope not declared — unknown" without it | same assertions in every mode | pass | pass | pass | pass |
| 42 | 11175 C: keyword rule links are labelled advisory hints; the diff-wide flag stays visible; coverage unchanged | same assertions in every mode | pass | pass | pass | pass |
| 43 | 11175 B: a retrospective import whose PR moved shows the new revision on approval and links it only after "Link new head" | same assertions in every mode | pass | pass | pass | pass |
| 44 | brand: Crescendo C mark in the wordmark, SVG + 32px PNG favicons, apple-touch icon; the mark never animates | same assertions in every mode | pass | pass | pass | pass |
| 45 | guest Overview (KAN-153): no hero; one compact "Load sample demo" row in demo workspaces; it goes once sample data exists | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 46 | sign-in (auth on, guest): a primary "Sign in with GitHub" in the sidebar and top bar; no coming-soon text | pins guest with sign-in on; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 47 | signed in: avatar menu (login, Install on repositories, Sign out via POST /auth/logout) and the "Connect a repository" first run | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 48 | signed in without an install link (KAN-146 D6): no "Install on repositories" item and no install link to any GitHub App page | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 49 | repositories (signed in, KAN-146 D6): an install hint without install_url shows the message and no link | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 50 | env badge (KAN-146 D15): a failed health call shows no environment badge | same assertions in every mode | pass | pass | pass | pass |
| 51 | env badge (KAN-146 D15): health env production shows no badge; dev shows "Dev", never "Staging" | same assertions in every mode | pass | pass | pass | pass |
| 52 | command palette: Ctrl+K / Cmd+K opens an in-page dialog; searches requests and reviews; runs actions | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 53 | command palette (auth on): "Sign in with GitHub" runs the sign-in | pins guest with sign-in on; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 54 | reduced motion: animations and transitions are effectively off; normal motion is restrained | same assertions in every mode | pass | pass | pass | pass |
| 55 | QA4 AI copy: guests see the sign-in notice; signed-in users with AI enabled get "Run AI review" and a caps summary | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 56 | QA4 QB evidence card: the file outcome is not a bold lead; "Reported by the file: verified" sits muted under the badge | same assertions in every mode | pass | pass | pass | pass |
| 57 | QA4 review header at 1440: a typical title fits on one line; Attach QB evidence lives in More | same assertions in every mode | pass | pass | pass | pass |
| 58 | QA4 toasts on a wide review page stay clear of the criteria panel | same assertions in every mode | pass | pass | pass | pass |
| 59 | QA4 versions: an older requirement version reads "Replaced by v2"; "Superseded" is kept for PR heads | same assertions in every mode | pass | pass | pass | pass |
| 60 | 390px: the Demo workspace pill keeps a short "Demo" label | guest assertions in guest runs, paired signed-in assertions in signed-in runs | pass | pass | pass | pass |
| 61 | QA4 allowed paths use a neutral folder icon, not the red exclusion icon | same assertions in every mode | pass | pass | pass | pass |
| 62 | hand-off (G): a mapped rule finding opens an in-page advisory preview with head, version, criterion, location, cited line, exclusions and a regression test | same assertions in every mode | pass | pass | pass | pass |
| 63 | hand-off (G): Copy writes exactly the preview to the clipboard, makes no request, and the finding stays unresolved | same assertions in every mode | pass | pass | pass | pass |
| 64 | hand-off (G): clipboard denied (or unavailable) shows the manual-copy fallback and selects the preview | same assertions in every mode | pass | pass | pass | pass |
| 65 | hand-off (G): the fixture AI-format finding carries C2; an AI unrequested change is marked MISSING (not mapped) | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 66 | hand-off (G): a superseded review (PR head moved, re-reviewed) disables every hand-off with the reason | same assertions in every mode | pass | pass | pass | pass |
| 67 | hand-off (G): a review made stale by a new requirement version disables hand-off | same assertions in every mode | pass | pass | pass | pass |
| 68 | hand-off (11192): the text Copy puts on the clipboard has no PEM body, API_KEY value or link; a benign control survives | same assertions in every mode | pass | pass | pass | pass |
| 69 | 390px hand-off (G): the preview modal fits the screen; Copy and Close stay reachable | same assertions in every mode | pass | pass | pass | pass |
| 70 | restricted staging (KAN-132): guests see the restricted notice in the top bar and on the sign-in tooltip; not_allowed bounce explains it | pins a signed-in workspace | pass | pass | pass | pass |
| 71 | KAN-153 primary action per state: draft, approved without PR, linked without review, current review, changed head, superseded | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 72 | KAN-153 multiple PRs: one compact row each with its own head and action; Link another PR once linked | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 73 | KAN-153 desktop: the active PR, revision, next action and first outstanding finding are above the fold at 1440x900 | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 74 | KAN-153 missing findings are shown as unavailable, never as zero | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 75 | KAN-153 no horizontal page scroll at 390, 1440 and 1904 on the populated request and review | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 76 | KAN-153 contrast tokens: text and accents meet WCAG AA in dark and light | same assertions in every mode | pass | pass | pass | pass |
| 77 | KAN-153 one theme control: a single [data-theme-toggle] in the account menu on every page; T still toggles | same assertions in every mode | pass | pass | pass | pass |
| 78 | KAN-153 returning developer: criterion C3 -> finding -> code line in the review -> back to the approved version | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 79 | KAN-153 review workspace: criterion navigation (J/K, chips), files list, four labelled evidence types, diff in its own pane | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 80 | KAN-153 review: outstanding comparison findings come before resolved; resolved never reads as a pass; unavailable diff is explained | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 81 | KAN-153 keyboard only: skip link first, shell then page in reading order, visible focus ring on every stop; 200% zoom does not scroll sideways | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 82 | KAN-153 senior 11204: compact rail wordmark, digest only in Details, PR numbers beside titles, aligned PR actions, direct C3 links, short help | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 83 | KAN-153 phase 3 overview: what needs attention (in urgency order), where you left off, what changed since the last visit | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 84 | KAN-153 phase 3 lists: aligned columns, status as icon + text, one action per row, filters with a filtered-empty state, errors with retry | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 85 | KAN-153 phase 3 repositories: Connected via GitHub (read-only permissions, install link from auth.install_url), Added manually, Removed or revoked | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 86 | KAN-153 phase 3 settings: Account, Workspace, AI usage and limits, Appearance, Data and privacy; plain reasons, no second theme control | pins a signed-in workspace; AI-off / AI-on assertions; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 87 | KAN-153 phase 3 copy: no marketing words or uppercase micro-headings on the redesigned pages | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 88 | KAN-153 senior 11212: each outstanding finding has an explicit "View finding" action to the review at the criterion and cited line; C3 and path links still work | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 89 | KAN-153 senior 11212: a review opened without a deep link shows "Next unresolved: C3 · stock.py:17"; Enter and U focus the criterion and show its line; Esc returns focus | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 90 | KAN-153 senior 11212: no "Next unresolved" jump when nothing is unresolved; it hides once the last one is decided | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 91 | KAN-153 senior 11212: an explicit deep link is honoured and never overridden by the unresolved jump | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 92 | KAN-153 senior 11212: Inbox loading shows skeleton rows, like the other lists | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 93 | 390px KAN-153 senior 11212: no empty band under the phone top bar on short pages | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 94 | KAN-153 senior 11212: Settings "GitHub access" states the truth per mode (guest: no GitHub access; signed in: login, connected public repos via the installation, no private repos) | pins a signed-in workspace; guest assertions in guest runs, paired signed-in assertions in signed-in runs; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 95 | KAN-153 11212 AI states: guest sees the sign-in notice; signed-in with AI off sees the limits notice (no sign-in text); signed-in with AI on gets Run AI review and no notice | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 96 | KAN-153 11212 onboarding (signed in): Overview leads to connecting or opening a repository, never to demo data | pins a signed-in workspace; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 97 | 11213 review page: the compact criterion row and the AI row read "Needs human review" (icon + text), with the reason, the separate other-evidence line and "Model said: at-risk"; never at-risk, never passed | signs in first (AI runs only for signed-in users), AI on via the mock switch {gate:true}; same assertions in every mode; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 98 | 11213 hand-off preview from the needs-human-review AI row states its status and asks to verify coverage first | signs in first (AI runs only for signed-in users), AI on via the mock switch {gate:true}; same assertions in every mode; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 99 | 11213 request page: the outstanding list labels the gated finding "Needs human review" with "Model said: at-risk" and a "View finding" link; at-risk rows stay unlabelled; lists and Overview count it as undecided only | signs in first (AI runs only for signed-in users), AI on via the mock switch {gate:true}; same assertions in every mode; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 100 | 11213 + 11212: "Next unresolved" counts an open criterion whose only outstanding finding is needs-human-review (needs attention), and drops it once a person decides it | signs in first (AI runs only for signed-in users), AI on via the mock switch {gate:true}; same assertions in every mode; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 101 | 11216 dup (UI): invoice claim citing test/invoice.test.js:13 -> needs human review; the math skip shows only as separate other evidence on the review page, request page, hand-off (status line, no math) and both exports | signs in first (AI runs only for signed-in users), AI on via the mock switch {gate:'dup', claim} (runs the Worker's real gate on the duplicate-name diff); same assertions in every mode; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 102 | 11216 dup (UI): the same name citing test/math.test.js:14 -> at-risk with the math evidence (no other-evidence line, no needs-human-review anywhere, no hand-off status line); exports say kept at-risk | signs in first (AI runs only for signed-in users), AI on via the mock switch {gate:'dup', claim} (runs the Worker's real gate on the duplicate-name diff); same assertions in every mode; mock only (skipped against a real Worker) | pass | pass | pass | pass |
| 103 | 11216 dup (UI): no citation -> needs human review (ambiguous name); math listed separately; hand-off names the ambiguity; exports keep it distinct | signs in first (AI runs only for signed-in users), AI on via the mock switch {gate:'dup', claim} (runs the Worker's real gate on the duplicate-name diff); same assertions in every mode; mock only (skipped against a real Worker) | pass | pass | pass | pass |
