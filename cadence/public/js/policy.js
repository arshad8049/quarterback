// KAN-148: repository rule policy, shared by the Worker (worker/insights.js), the local mock and the browser. Pure.
// Only the noisy heuristics can be muted. A disabled or focused test ("disabled-test") and the owner's declared scope
// ("outside-scope") are never mutable, so a policy cannot hide a removed or skipped test.
export const MUTABLE_RULES = Object.freeze(['no-tests', 'sensitive-path', 'deleted']);
export const RULE_LABELS = Object.freeze({ 'no-tests': 'No test changes', 'sensitive-path': 'CI or configuration path', deleted: 'File deleted' });

// Splits a list into what the page shows and what the repository's policy hides by default. `kindOf` reads the rule
// kind (rule findings carry flag_kind; diff-wide flags carry kind). Kinds outside MUTABLE_RULES are always shown.
export function splitMuted(list, muted, kindOf = (f) => (f && f.kind === 'rule' ? f.flag_kind : null)) {
  const set = new Set((muted || []).filter((k) => MUTABLE_RULES.includes(k)));
  const shown = []; const hidden = [];
  for (const f of list || []) (set.has(kindOf(f)) ? hidden : shown).push(f);
  return { shown, muted: hidden };
}
