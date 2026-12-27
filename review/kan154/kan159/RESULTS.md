# KAN-159 verification: PR #99 at `234e589`

- **Candidate:** site/cadence-home-v3 @ 234e589.
- **Baseline:** main @ 2f4f46a. It was built locally in a throwaway worktree, which was then removed.
- **Date:** 2026-12-26.
- **How it was served:** local static server. Off-host requests were blocked.
- **Scripts:** `qb-worktrees/_tools/matrix159.cjs`, `perf159.cjs`, `contrast159.cjs`, `probe159.cjs`, `wkkbd.cjs`.
- **Raw results:** `chromium-results.json`, `webkit-results.json`, `perf-raw.jsonl`.

## Browsers

| Browser | Build | Status |
|---|---|---|
| Chromium | 1217, playwright-core 1.57 | Full matrix passed. |
| WebKit | 2272, local Playwright build, not a real Safari | Full matrix passed. One note on keyboard, below. |
| Firefox | 1511 | **Not tested.** The bundled build timed out at launch (sandbox error, revision differs from what playwright-core expects). |
| Real Safari, iOS devices, Lighthouse | — | **Not tested.** Lighthouse is not installed, so CDP/PerformanceObserver metrics stand in for it below. |

**WebKit keyboard note.** Plain Tab skips links in WebKit; this is Safari's default. With Option+Tab, the Tab order, the menu, Escape and the focus return all pass.

## Viewport matrix (Chromium and WebKit, identical results)

**Checks run at every viewport:**
- no horizontal overflow, both at load and after scrolling the whole page;
- zero console or page errors;
- zero duplicate IDs;
- zero focusable elements in aria-hidden layers (the inert logo clone is excluded);
- the story is in 3D mode only at 900 px wide and 620 px tall or larger;
- on phones, every tap target is at least 44 px tall.

| Viewport | Story mode | Overflow | H1 + Open Cadence above the fold | Tap targets | Result |
|---|---|---|---|---|---|
| 320×568 | flow (static, no transform) | 0 | yes | nav CTA and toggle 44 px, hero buttons 48 px, Skip 44 px | PASS |
| 390×844 | flow | 0 | yes | 44 / 44 / 48 / 44 px | PASS |
| 844×390 landscape phone | flow | 0 | yes | all 44 px | PASS |
| 768×1024 | flow | 0 | yes | all 44 px | PASS |
| 1024×768 | 3d (sticky) | 0 | yes | — | PASS |
| 1440×900 | 3d | 0 | yes | — | PASS |
| 1920×1080 | 3d | 0 | yes | — | PASS |
| 1280×600 short desktop | flow (height under 620) | 0 | yes | — | PASS |
| 720×450 (200% zoom of 1440) | flow | 0 | — | — | PASS |

## Behaviour checks

| Check | Result |
|---|---|
| Reduced motion | PASS. Set at load, the story stays in flow. Turned off mid-session, it switches to 3d; turned back on, it returns to flow. Zero rAF calls in 1.5 s while reduced. |
| `qb-motion-off` class | PASS. 3d, then flow, then 3d as the class is added and removed. |
| JavaScript disabled | PASS. The story still shows the C3 text, line 17, the reviewer note, the "See the proposed change" disclosure and Open Cadence. Position is static, overflow is 0. |
| Phone keyboard (390 px) | PASS. Tab order: Skip to content, Quarterback, Open Cadence, menu toggle, then hero CTAs. The menu opens with `aria-expanded=true` and 5 links, and the first Tab lands on "Cadence". Escape closes it and returns focus to the toggle. "Skip example" is focusable, has a visible ring and lands on `#cadence-workflow`. |
| Anchors (1440×900 and 390×844) | PASS. `#cadence`, `#cadence-workflow`, `#open-run`, `#inspect`, `#result`, `#progress` and `#beta` each land below the sticky header (target top 84–211 px). Back restores the previous hash. Scrolling is smooth, so each check waited 2.5 s. |
| Refresh halfway | PASS. Progress was 0.608 before the reload and 0.608 after it, still in 3d. |
| Resize across 900 px | PASS. Widths 1200, 880, 1100, 700 and 1440 give 3d, flow, 3d, flow and 3d. Overflow 0, no errors. |
| rAF off screen | PASS. Hero visible: about 240 calls/s (coil plus tile ring). Idle in the middle of the story after settling: 0. Story and hero off screen (at `#result`): 0. At `#inspect`, the only callers are the existing `evidence.js` tick, whose section is on screen, and the `interactions.js` popUpdate tail. |
| Contrast (computed, 1440 and 390) | PASS. Kicker 12.3, lead 12.3, beta note 8.2, hero-family 8.2 (its link 18.4), story caption text 12.3, story body 16.9, walkthrough text 9.7, nav links 9.7, title-block labels 6.6. All at or above 4.5:1. |
| Third-party scripts, remote fonts, video, autoplay | None. |

## Performance

**Mobile setup:** Chromium at 390×844, DPR 3, 4× CPU throttle, 150 ms latency, 1.6 Mbps down, cache disabled. Three runs each, medians shown.

| Metric | main 2f4f46a | candidate 234e589 | Target |
|---|---|---|---|
| FCP = LCP | 1736 ms (runs: 1736, 1688, 1744) | 1848 ms (1836, 1896, 1848) | LCP ≤ 2500 ms ✔ |
| CLS | 0 (0, 0, 0) | 0 (0, 0, 0) | ≤ 0.1 ✔ |
| TBT (long tasks after FCP) | 7 ms (0, 16, 7) | 0 ms (0, 0, 0) | ≤ 200 ms ✔ |
| Load event | 2698 ms | 3070 ms | — |
| Bytes transferred, uncompressed static server | 497,531 | 560,644 | — |

**Desktop scroll trace.** 1440×900, unthrottled, forward and then reverse through the story.

| Measure | main | candidate |
|---|---|---|
| Frames | 128 | 450 |
| Worst frame | 10 ms | 9 ms |
| Long tasks | 0 | 0 |
| Layouts | 93 | 448 |

The candidate does about one layout per frame, so there are no repeated forced layouts within a frame. The track is 500svh, which accounts for the higher frame count.

## Compressed asset deltas (gzip -9, homepage only)

| File | main | candidate | Δ |
|---|---|---|---|
| index.html | 15,767 | 20,112 | +4,345 |
| src/scripts/cadence-blueprint.js | — | 6,342 | +6,342 |
| src/scripts/hero-tiles.js | — | 1,756 | +1,756 |
| src/scripts/interactions.js | 10,186 | 10,507 | +321 |
| src/styles/cadence-blueprint.css | — | 3,869 | +3,869 |
| src/styles/home-v3.css | — | 1,578 | +1,578 |
| src/styles/home.css | 10,277 | 9,930 | −347 |
| src/scripts/cadence.js (dropped from the homepage) | 472 | — | −472 |
| **Total** | | | **+17,392 B (about 17 KB gz)** |

## Defects

- **New defects found:** none.
- **Pre-existing, also on main:** one heading-level skip, h2 to h4 ("Request" inside `#inspect`). It is outside the scope of #99.

## Evidence files

All are in this folder:

- `chromium-*-top.png` and `webkit-*-top.png`: the top of the page at each viewport;
- `*-nojs-story.png`: the story with JavaScript disabled.
