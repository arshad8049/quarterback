// KAN-128: data-handling settings for the offline prototype. Every value is a PLACEHOLDER to be set by the PI and
// ORIA (KAN-121 11527); the defaults exist only so the code paths that enforce them can be exercised with synthetic
// data. Nothing here is a commitment to participants.
export const PLACEHOLDER_LABEL = 'to be set by PI/ORIA';
export const DEFAULT_CONFIG = Object.freeze({
  withdrawal_deadline_days: 30, // after the session started; afterwards the lab is refused and the linkage is gone
  retention_days: 1825,         // coded data kept this long after the session started, then purged on a lab call
  backup_expiry_days: 35,       // backups are not edited individually; copies expire after this many days
  replacement_rule: 'same_row', // proposal: a dropout's replacement code inherits its allocation row ('none' = off)
});
export const REPLACEMENT_RULES = Object.freeze(['same_row', 'none']);

export function resolveConfig(overrides = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...overrides };
  for (const k of ['withdrawal_deadline_days', 'retention_days', 'backup_expiry_days']) {
    if (!Number.isFinite(cfg[k]) || cfg[k] < 0) throw new Error(`study config: ${k} must be a non-negative number of days`);
  }
  if (!REPLACEMENT_RULES.includes(cfg.replacement_rule)) throw new Error(`study config: replacement_rule must be one of ${REPLACEMENT_RULES.join(', ')}`);
  return Object.freeze(cfg);
}

export const describeConfig = cfg => Object.fromEntries(Object.keys(DEFAULT_CONFIG).map(k => [k, { value: cfg[k], placeholder: true, label: PLACEHOLDER_LABEL }]));
