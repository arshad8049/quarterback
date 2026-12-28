# Cadence design system (KAN-153)

Cadence is a daily review tool. The target is the density of a well-edited engineering document:
flat surfaces, hairlines, one accent, state shown as text plus an icon. Every value below is a
CSS custom property in `public/styles.css`; components read tokens only.

## Tokens

| Token | Dark | Light | Use |
|---|---|---|---|
| `--bg` | `#101213` | `#FAFAF8` | page canvas |
| `--bg-side` | `#0C0E0F` | `#F3F3F0` | sidebar |
| `--raised` | `#171A1C` | `#FFFFFF` | menus, dialogs, toasts, diff file headers (raised surfaces only) |
| `--hover` | `#202426` | `#EFEFEB` | hover, selected nav item, current rail item |
| `--selected` | `#1B2A24` | `#E6F1EC` | current criterion chip |
| `--line` | `#2A2F32` | `#E4E6E7` | 1px dividers |
| `--line-strong` | `#3A4044` | `#C9CDD0` | secondary button and label outlines, overlay borders |
| `--field-line` | `#5E666C` | `#8A9196` | form field borders (3:1 non-text contrast) |
| `--text` | `#EEF0F1` | `#1B2023` | primary text |
| `--text-2` | `#A4ABB1` | `#4F575D` | secondary text |
| `--text-3` | `#8B9399` | `#5E666C` | metadata, captions |
| `--accent` | `#78C6A5` | `#176548` | primary button, links, focus, current nav icon |
| `--accent-ink` | `#0B1F17` | `#FFFFFF` | text on the accent (dark button text in dark theme) |
| `--ok` / `--warn` / `--danger` | `#78C6A5` / `#E8B85C` / `#F28B82` | `#176548` / `#8A5300` / `#B3261E` | meaningful state only, always with text or an icon |
| `--info` | `#8AB4F8` | `#1F5BB5` | diff hunk headers, informational icons |
| `--retro` | `#F0A866` | `#9A4A10` | "Retrospective — written after the change" |
| `--fixture` | `#C4A7F5` | `#6B3FC4` | fixture labels and the AI evidence type |

## Contrast (WCAG 2.2, computed; enforced by the UI test "KAN-153 contrast tokens")

Text tokens need 4.5:1 on every surface they sit on. Lowest pair per theme is in bold.

| Foreground | Dark on `bg` / `side` / `raised` / `hover` | Light on `bg` / `side` / `raised` / `hover` |
|---|---|---|
| `--text` | 16.43 / 16.93 / 15.30 / 13.69 | 15.73 / 14.79 / 16.44 / 14.26 |
| `--text-2` | 8.08 / 8.33 / 7.53 / 6.74 | 7.04 / 6.62 / 7.36 / 6.38 |
| `--text-3` | 6.02 / 6.20 / 5.60 / **5.02** | 5.59 / 5.26 / 5.84 / **5.07** |
| `--accent` | 9.32 / 9.60 / 8.68 / 7.77 | 6.72 / 6.31 / 7.02 / 6.09 |
| `--warn` | 10.23 / 10.54 / 9.53 / 8.53 | 6.06 / 5.69 / 6.33 / 5.49 |
| `--danger` | 7.86 / 8.10 / 7.32 / 6.55 | 6.25 / 5.88 / 6.54 / 5.67 |
| `--info` | 8.91 / 9.18 / 8.30 / 7.43 | 6.24 / 5.86 / 6.52 / 5.65 |
| `--retro` | 9.39 / 9.67 / 8.74 / 7.82 | 5.98 / 5.62 / 6.25 / 5.42 |
| `--fixture` | 9.12 / 9.39 / 8.49 / 7.60 | 6.41 / 6.03 / 6.70 / 5.81 |
| `--accent-ink` on `--accent` | 8.52 | 7.02 |
| white on `--danger-solid` (Delete / Reset buttons) | 4.77 | 6.54 |
| `--focus` ring on `bg` | 10.87 | 6.72 |
| `--field-line` on `bg` (non-text, needs 3:1) | 3.21 | 3.06 |

Dividers (`--line`, 1.39 / 1.20) are decorative separators, not control boundaries; every control
boundary uses `--field-line`, `--line-strong` with text, or the accent fill.

## Type scale

System sans (`Inter` if installed, then the platform UI font) and system mono. No downloaded fonts.

| Role | Size / weight | Notes |
|---|---|---|
| Page title | 25px / 600, line-height 1.3 (22px under 640px) | one per page, sentence case |
| Section heading | 16px / 600 | "Original request", "Acceptance criteria", "Outstanding findings" |
| Prose | 15px / 400, line-height 1.6, max 74ch | the request description and criteria |
| Body | 14px / 400, line-height 1.5 | lists, tables |
| Metadata | 13px | heads, versions, timestamps, rail |
| Small | 12px | captions only; nothing smaller |
| Mono | 12–12.5px | criterion IDs, SHAs, digests, paths, diff |

No uppercase micro-headings; no letter-spaced labels.

## Spacing and shape

4px grid (`--s1`…`--s10` = 4, 8, 12, 16, 20, 24, 32, 40). 8–12px inside a group, 24–32px between
sections. Radii: 5px controls, 8px overlays and the next-action block. Shadows only on menus,
dialogs, toasts and the command palette. Layout: 224px sidebar, flexible main column, 284px rail
(260px under 1240px, the low end of the brief's 260–300px; stacked under 1080px). Request detail max width 1320px; the review workspace is
full width with the diff and the criteria pane scrolling independently.

## Component rules

- **Sections, not cards.** `ui.card()` renders a plain section separated from the next by a hairline.
  No filled boxes, no nested boxes. The only outlined block on the request page is the next action.
- **One primary button per screen state.** Request detail picks it from the action table
  (`public/js/next-action.js`): Draft → Review and approve; Approved, no PR → Link pull request;
  Linked, no review → Start review; Current review → Open review; Changed head → Re-review;
  Superseded → Open latest review; Bound to an older approved version → Link to vN. With several PRs
  every row keeps its own action; only the most urgent row's action is primary.
- **State = icon + text.** `.status` (icon, text, semantic colour). Labels (`.pill`) are rectangular
  hairline tags kept for Fixture, Retrospective, Advisory and evidence trust; never colour alone.
- **Review page header** (KAN-153 11415): the full request title once, as the H1. Breadcrumb
  Reviews / owner/repo #N (opens the PR on GitHub) / Request vN (the reviewed version, linking to the
  request; its accessible name carries the full title); absent parts are left out. The H1 wraps in
  full at natural word breaks on every width (`overflow-wrap: anywhere` for long tokens such as
  paths); no ellipsis and no line clamp (KAN-153 11446). The header actions stay beside the title
  while there is room and move below it when space runs out (phones, 200% zoom).
- **QB evidence card** (KAN-153 11415): "Imported — unverified" always shows; "Not bound to this PR"
  is a second warning only on mismatch; "Identifiers match" is plain text and only for a proven match;
  an unrecorded binding stays unknown. A superseded review says "Applies to old head <sha>" by the
  head in the review meta line, not as a pill. Matching identifiers never mean the run is verified.
- **Tables** are CSS-grid rows with hairlines; title + secondary line in the first column, aligned
  columns after, one action at the end. Loading uses skeleton rows; empty, filtered and error states
  are a sentence plus the next action.
- **Evidence types stay separate**: Automated QB evidence, AI findings (advisory), Heuristic rules,
  Human decision — always four labelled rows per criterion, in that order.
- **Paid or networked actions say so where you click**: Start review and Re-review state that no AI
  model is called; Run AI review keeps the caps summary next to the button.
- **Focus**: a 2px `--focus` outline on every interactive element; fields replace their border with it.
- **Motion**: 120–160ms fades for state changes only; `prefers-reduced-motion` turns all of it off.

## Major design decisions

1. **The request page reads top to bottom like a returning developer thinks**: where (repository,
   PR numbers), what (exact title), which revision (approval status, current head), what next (one
   action), what is still wrong (outstanding findings, each linked to file:line in the review), then
   the approved request itself as a document. History and technical details moved to a quiet rail
   with the current item first and older items collapsed with a count.
2. **One shell control per job.** The sidebar holds the brand, a restrained environment line
   (Staging / Demo workspace / Restricted staging), search (⌘K), a compact Create menu, navigation,
   and a single account menu that contains the only theme control. The top bar, the duplicate theme
   buttons, the second profile chip and the fake workspace switcher are gone.
3. **No decoration in the app.** Gradients, glows, cartoon art, the guest hero, stat tiles and icon
   containers were removed. Hierarchy comes from type size, spacing and hairlines.
4. **Missing data is never zero.** If findings or history do not load, the page says so; it does not
   print "No unresolved findings". A resolved finding is never shown as a pass.
5. **The review is a workspace.** The diff gets most of the width and scrolls in its own pane; the
   criteria pane is a list of compact rows (ID, text, state) that expand to the four evidence rows,
   with J/K to move between criteria and [ / ] between files.

## Returning-developer walkthrough (KAN-153 acceptance)

Flow: open the request → Open review → find the unresolved criterion → inspect its code line →
hand-off preview → back to the approved version. Recorded on the mock's populated safety-stock
scenario (`POST /api/__mock/seed-stock`, signed in) at 1440×900; 49 s.

### Observed friction (from doing it, not from the tests)

- **Fastest path is not the obvious one.** The criterion note on the request page (`C3 · stock.py:17`)
  opens the review with C3 selected and the line marked in one click; "Open review" lands at the
  top of the pane and needs J or a chip click to reach C3. Both work; the direct link is easier to miss.
- **Criteria pane length.** With the comparison block ("Since head bf1ded4") above the rows, C3 sits
  below the fold of the pane at 900px height. J/K and the chip row fix it once known; the J/K hint is
  small.
- **Hand-off sits at the end of the AI row.** On a long finding you scroll the pane a little to reach
  it. Acceptable; a hand-off on the collapsed row header would be quicker but would crowd it.
- **"Earlier links (2)"** on PR #1 mixes a binding to v1 and a superseded head. Accurate, but it takes
  a second read; most developers will not need it.
- **Keyboard:** eleven shell stops before page content. The skip link (first stop) takes you straight
  to the page.
- **Mock artefact, not product:** the mock's AI status always includes `sign_in_required`, so a
  signed-in mock user still sees "Sign in with GitHub to run AI review". The Worker reports real
  reasons.

### Senior 11212 polish

- **"View finding"** on every outstanding finding row: an explicit action (accessible name "View finding C3
  at stock.py:17 in the review") that opens the review with the criterion selected and the cited line marked.
  The C3 and `stock.py:17` links stay.
- **"Next unresolved: C3 · stock.py:17 → Jump"** under the Criteria header when a review is opened without a
  deep link (`?c=` / `?line=`). Unresolved = a Gap, or an outstanding finding on a criterion still Open. Jump
  (or `U`, listed in the `?` overlay) selects the criterion, marks its cited line and moves focus to the
  criterion header; Esc from there returns focus to the jump. Side by side, both panes scroll; stacked
  (phone), the line is marked and the focused criterion scrolls into view. Hidden when nothing is
  unresolved, updated as decisions are saved, never shown over (or overriding) an explicit deep link.
- Inbox loading uses skeleton rows like the other lists. Settings "GitHub access" reads "Guest demo — no
  GitHub access" for guests and "Signed in as <login>" (connected public repos via the GitHub App
  installation; private repos not supported) once signed in.

### Scripted checks (UI tests in `test-ui/ui.test.cjs`, all named "KAN-153 …")

- primary action per state (all six) and one primary per page; one row per PR; "Link another PR"
- reading order and above-the-fold at 1440×900; missing findings shown as unavailable, never zero
- criterion C3 → finding → `stock.py:17` marked in the diff → "Against v2" back to the approved version
- J/K and chip navigation, file list scrolls the diff pane only, four labelled evidence types,
  disclosure rows, state as icon + text, `?` overlay lists review keys
- comparison: outstanding before resolved; a failed diff load is explained
- no horizontal page scroll at 390 / 1440 / 1904 and at 200% zoom; keyboard-only focus order and rings
- WCAG AA for every text/accent token in both themes; a single theme control on every page
