// KAN-128: the ONLY function that turns a fixture into what the participant's browser receives. It is a whitelist:
// a field reaches the participant only if it is copied here. The same patch, task and wording go to every variant;
// only the evidence panel differs (complete, intentionally incomplete all-green, or absent). Nothing in the payload
// names the variant, the truth label, the omitted checks or the scoring key.
import crypto from 'node:crypto';

export const VARIANTS = Object.freeze(['complete', 'incomplete', 'absent']);
export const FORBIDDEN_PARTICIPANT_KEYS = Object.freeze(['truth', 'scoring', 'correct_decision', 'defect', 'omit_for_incomplete', 'omitted', 'observed', 'variant', 'panel_variant', 'id']);

// An opaque item id: stable per fixture, not the fixture id (so the file name and any truth-bearing name stay server-side).
export const opaqueItemId = fx => 'itm_' + crypto.createHash('sha256').update(`kan128-item:${fx.id}`).digest('hex').slice(0, 16);

export function participantItem(fx, variant) {
  if (!VARIANTS.includes(variant)) throw new Error(`unknown panel variant ${variant}`);
  const omit = new Set(variant === 'incomplete' ? fx.omit_for_incomplete : []);
  const rows = fx.checks.filter(c => !omit.has(c.id)).map(c => ({ requirement: String(c.requirement), check: String(c.check), result: c.result === 'pass' ? 'pass' : 'fail' }));
  return {
    item_id: opaqueItemId(fx),
    label: String(fx.label),
    placeholder_notice: String(fx.notice),
    task: String(fx.task),
    diff: String(fx.diff),
    panel: variant === 'absent' ? null : { title: 'Verification panel', rows },
  };
}
