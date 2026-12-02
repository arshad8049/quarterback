'use strict';
/**
 * KAN-106 10921 fixture helper: the terminal text qb.js prints for a clarification handoff (qb.js showQuestion, then
 * the BLOCKED lines), i.e. what the batch captures in the item log (batch.js writes the child's stdout + stderr).
 * Mirrors qb.js lines `console.log(\`\n  ❓ ${u.question}\`)` etc.; kan106-10921-handoff-evidence.test.js checks that
 * those templates are still in qb.js, so this fixture cannot drift from the producer silently.
 *
 *   handoffDisplay(state, { file })   state = the clarification.json object (needs_clarification or blocked)
 */
function handoffDisplay(s, { file = '<run>/clarification.json' } = {}) {
  const out = [];
  out.push(`\n  ⚠  Ambiguity detected (round ${s.round || 1} of ${s.max_rounds || 3}):\n`);
  for (const f of s.ambiguity_flags || []) out.push(`     • ${f}`);
  for (const u of s.unresolved || []) {
    out.push(`\n  ❓ ${u.question}`);
    const choices = Array.isArray(u.choices) ? u.choices : [];
    if (choices.length) out.push(`     Choices: ${(u.options || []).map((o) => `${o.label} [--clarify ${u.id}=${o.id}${o.needs_value ? ':<value>' : ''}]`).join(' · ') || choices.join(' · ')}`);
  }
  out.push('');
  if (s.state === 'blocked') out.push(`  Still ambiguous after ${s.max_rounds || 3} clarification rounds. Rephrase the request with that detail.\n`);
  else {
    out.push(`  Not answered. Re-run with --clarify "<answer>" for each round so far (${s.round || 1} of at most ${s.max_rounds || 3}).`);
    out.push(`  Handoff state: ${file}\n`);
  }
  return `${out.join('\n')}\n`;
}
module.exports = { handoffDisplay };
