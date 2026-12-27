# KAN-153 acceptance evidence — Cadence UI redesign

- **After:** main `e333a4b` (includes #82 and #83; #95 login is a separate pending PR).
- **Before:** `7d4c29e`, the first parent of the #82 merge `81e24ff`.
- **Data:** both are served by the current Cadence mock server with the same populated scenario: the owner's safety-stock request, seeded through the mock-only `seed-stock`.
  - `seed-stock` did not exist at `7d4c29e`, so the current mock server was copied into the throwaway before-tree. The before frontend is unchanged.
  - The data is synthetic mock data; there are no real accounts.
- **Browser:** Chromium 1217 (headless). WebKit and Firefox were not run for this card.

## Captures (before-* and after-*)
- **Variants:** dark 1440×900, light 1440×900, dark 1904×954 and dark 390×844.
- **Pages in each variant:**
  - `request-multi-pr`: the main request, with 2 PRs, a current review, a superseded review and a stale v1 review.
  - `request-long-title-head-moved`: a long title, with the PR head moved after its review.
  - `request-no-pr`: approved, with no PR.
  - `request-draft`: the latest version not approved.
  - `review-current`: unavailable evidence shown as "None attached".
  - `review-stale-v1`.
- **Plus:**
  - `request-loading-dark-1440` (the request API held for 4 s);
  - `request-zoom200-dark` (720×450 CSS px at DPR 2);
  - `after-review-nowrap-*` (code wrap turned off).

## Acceptance clauses (after)
| Clause | Result | Measured |
|---|---|---|
| No horizontal page scroll | **Met** | `scrollWidth > clientWidth` is false on all 24 page/variant captures and both 200% zoom pages. |
| Code scrolls within its own pane | **Met** | With "Wrap lines" off, the page does not overflow at 390 or 1440; the 2 `.diff-scroll` panes scroll instead. |
| Desktop: active PR, revision, next action and first outstanding issue visible without scrolling | **Met** | At 1440×900 and 1904×954, the linked PR row is at about y 169, the next action at about 152, and the first unresolved item at about 492–545. All are inside the first viewport. |
| Mobile: action and current state ahead of history | **Met** | At 390×844, the next action (y 249) and first unresolved item (y 736) come before the version timeline (y 1682) and review history (y 1840). |
| Contrast, both themes | **Met** | 63 distinct text/background pairs per theme across the request, review, requests list and overview. 0 below AA. The minimum is 5.02:1 (dark) and 5.07:1 (light), for 12 px metadata. |
| 200% zoom | **Met** | No page overflow. The next action is still in the first viewport. |
| Keyboard-only returning-developer task | **Met** | 78 key presses in total; every focused control has a visible focus ring. Starting on the request page: 17 Tab presses to "Open review", then Enter (review page). 18 Tab presses to the C3 citation `stock.py:17`, then Enter (the cited code line scrolls into view). 40 Tab presses to "Against v2", then Enter (ends on `/requests/:id?v=2`). The `U` shortcut on the review jumps straight to the unresolved C3. |
| Loading, unavailable evidence, stale, no PR, multiple PRs, long title states | **Met** | Captured. See the files above. |
| Focus order | **Met** | The tab order follows the visual order: skip link, sidebar, header, main column, side rail. |

## Observed friction (not scripted pass/fail)
1. 17 Tab presses to reach "Open review" from a fresh load: the sidebar and header come first. "Skip to content" exists as the first Tab stop and shortens this, but it is easy to miss.
2. Returning from a citation to the approved version takes 40 forward Tab presses, because "Against v2" sits in the header above the diff. Shift+Tab or the breadcrumb is faster. There is no keyboard shortcut for "approved version" (`U` exists for the next unresolved item).
3. The loading state is a visual skeleton with no visible text. Screen-reader announcement was not tested here.
4. Before → after: the permanent "Link a pull request" form became a compact "Link another PR" row once a PR is linked, as the brief asked. The versions and history rail is quieter and collapses older entries.

## Not covered
- Real Safari and Firefox.
- Screen readers.
- A real signed-in production workspace (mock data only).
