# Quarterback Review Desk

A local review preview for a small text change, in any language. Download the raw [index.html](index.html) file and open it in a current desktop browser. No QB clone, Node installation, Docker, account or model key is needed. The preview is separate from the execution CLI.

## First review

1. Select **Review your project**. Paste two versions of a file, upload a Git diff, or enter a public GitHub pull request URL.
2. Describe the requested change and list the acceptance criteria, one per line. Add allowed paths or require changes in a test path if relevant.
3. Inspect the diff and scope flags. For each requirement, record what you observed before choosing Supported or Gap. Editing evidence reopens the decision.
4. Export a text handoff before closing the page. It contains the request, paths, criteria, notes and a fingerprint of the input diff. Check it before sharing. This is a one-way export.

For a first example use path `cart.py`, before `return price - discount`, after `return price`, request “Remove expired discounts”, criteria “Expired discounts are removed” and “Valid discounts still apply”. Select **Expect a changed test file**. The dashboard flags missing test changes. The reviewer can see that the new code drops every discount and mark the second criterion as a gap. The program does not infer that bug on its own.

## Evidence and limits

- The built-in sample is drawn from the [October 2026 recorded run](../landing_page/evidence/2026-10-15-hero-run/README.md). Its first two results were recorded by QB. The question about zero is a review prompt derived from a constraint. It was not a third executed check.
- Imported changes never inherit the sample verdict. The preview does not execute code, read the repository, run tests, apply a patch, post to GitHub or assess behavior automatically. Filename and text signals may miss issues or flag harmless edits. Supported is a human annotation.
- For tracked changes use `git diff --no-ext-diff --no-textconv HEAD --`. To include newly created files, use before/after or explicitly stage only the files you intend to share. Before/after normalizes line endings and displays one combined change block, including any unchanged middle lines. Use a Git diff for accurate separated edits.
- The diff reader accepts ordinary Git text hunks up to 1 MiB, 100 files and 12,000 lines. Use a smaller diff for binary, renamed, quoted or mode-only paths. Never include credentials. Avoid private code unless your organization permits this preview.
- Local input is processed in browser memory. Only the public PR flow requests data from api.github.com, without authentication. It checks base/head stability and file and line counts around the diff request. Browser policy and GitHub public limits may block it. Use a local diff instead. There is no persistent GitHub integration.
- Run `npm run test:review` (or `node --test review/review.test.cjs`) on Node 20+ from the repository root. CI runs it in the unit job on Node 20, 22 and 24, as a separate step from `npm run test:ci`. These tests use a minimal DOM stub and mocked GitHub responses. Also exercise the three input modes, cancellation, narrow-screen layout and download in a real browser before broader distribution.
