// KAN-128 item 3: preassigned allocation for the offline study prototype (PLACEHOLDER fixtures only).
//
// Pool: 8 correct (c1-c8) and 8 incorrect (w1-w8) placeholder patches; cN and wN share a task, so no participant
// is ever shown both versions of one task. Row k (the k-th issued code, 0-based) gets eight distinct patches in two
// rounds of four, two correct and two incorrect per round:
//   no-panel round: w(i), w(i+1), c(i+4), c(i+5)        panel round: w(i+2), w(i+3), c(i+6), c(i+7)
// with i taken from SCHEDULE (indices mod 8, 1-based). The first eight codes use the cyclic design; codes 9-16 use
// complementary pairs (i, i+4) so that every two extra codes expose each patch exactly once more. Round order
// alternates by code (even k: no panel first), so consecutive codes counterbalance panel order. Within a round the
// presentation order rotates by k so that position does not cue correctness.
//
// Incomplete panels are preassigned only on an INCORRECT item in the panel round, one per code for every other code
// (so about one in four incorrect panel items is incomplete). KAN-128 11558: the omitting codes are chosen so that
// the incomplete exposures fall in round 1 and round 2 equally often (panel-first and panel-second codes alternate),
// and so that no patch is omitted twice within 16 codes. Round 1 vs round 2: 2/2 at N=8, 3/2 at N=10, 3/3 at N=12,
// 4/4 at N=16; one dropout without replacement stays within 2, and a replacement on the dropout's row restores it.
// H4 (incomplete vs no panel) stays exploratory.
//
// Balance tolerance (tested): with 8, 10 or 12 completers, each patch's exposures per arm differ by at most 1 across
// patches, and |panel - no_panel| <= 1 per patch (8 and 12 are exactly balanced). With one dropout and no
// replacement the spread is at most 2; issuing a replacement code on the dropout's row restores the full balance.
export const CORRECT = Object.freeze(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8']);
export const INCORRECT = Object.freeze(['w1', 'w2', 'w3', 'w4', 'w5', 'w6', 'w7', 'w8']);
export const PRACTICE = Object.freeze([
  Object.freeze({ fixture: 'practice-1', panel: 'complete' }),
  Object.freeze({ fixture: 'practice-2', panel: 'absent' }),
]);
const SCHEDULE = Object.freeze([0, 1, 2, 3, 4, 5, 6, 7, 0, 4, 2, 6, 1, 5, 3, 7]);
// KAN-128 11558: row (mod 16) -> which incorrect panel item is incomplete (0 = w(i+2), 3 = w(i+3)). Rows 3, 7, 9, 15
// are panel-first (round 1); rows 4, 6, 10, 12 are panel-second (round 2). Omitted patches: w6, w7, w1, w2, w8, w5,
// w4, w3, each exactly once in 16 codes.
const INCOMPLETE_PLAN = new Map([[3, 0], [4, 0], [6, 0], [7, 0], [9, 3], [10, 0], [12, 0], [15, 3]]);
const m8 = n => ((n - 1) % 8 + 8) % 8 + 1;
const rotate = (a, r) => a.slice(r % a.length).concat(a.slice(0, r % a.length));

export function allocationRow(k) {
  if (!Number.isInteger(k) || k < 0) throw new Error(`bad allocation row ${k}`);
  const i = SCHEDULE[k % SCHEDULE.length] + 1;
  const noPanel = [`w${m8(i)}`, `c${m8(i + 4)}`, `c${m8(i + 5)}`, `w${m8(i + 1)}`];
  const panel = [`w${m8(i + 2)}`, `c${m8(i + 6)}`, `c${m8(i + 7)}`, `w${m8(i + 3)}`];
  const pick = INCOMPLETE_PLAN.get(k % SCHEDULE.length);
  const incomplete = pick === undefined ? null : panel[pick];
  const rounds = {
    no_panel: { arm: 'no_panel', items: rotate(noPanel, k).map(fixture => ({ fixture, panel: 'absent' })) },
    panel: { arm: 'panel', items: rotate(panel, k + 1).map(fixture => ({ fixture, panel: fixture === incomplete ? 'incomplete' : 'complete' })) },
  };
  const order = k % 2 === 0 ? ['no_panel', 'panel'] : ['panel', 'no_panel'];
  return { row: k, round_order: order, rounds: order.map(a => rounds[a]) };
}

export const allocate = n => Array.from({ length: n }, (_, k) => allocationRow(k));

// Per-patch exposure counts by arm, for a set of allocation rows (e.g. the completers).
export function exposures(rows) {
  const e = {};
  for (const id of [...CORRECT, ...INCORRECT]) e[id] = { panel: 0, no_panel: 0 };
  for (const r of rows) for (const rd of r.rounds) for (const x of rd.items) e[x.fixture][rd.arm]++;
  return e;
}

// The ten slots a study code works through: two unscored practice items, then the two rounds with labels A-H.
export function slotsFor(k) {
  const r = allocationRow(k);
  const labels = 'ABCDEFGH';
  let n = 0;
  return [
    ...PRACTICE.map((p, j) => ({ ...p, round: 'practice', practice: true, label: `Practice ${j + 1}` })),
    ...r.rounds.flatMap((rd, ri) => rd.items.map(x => ({ ...x, round: ri + 1, arm: rd.arm, practice: false, label: `Patch ${labels[n++]}` }))),
  ];
}
