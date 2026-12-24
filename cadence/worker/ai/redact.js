// Model-bound redaction (KAN-142, KAN-131 comment 11192). The rules live in ONE module shared with the browser's
// hand-off brief: public/js/redact.js (plain ES module; wrangler bundles it into the Worker from this import).
// review.js applies redactDiff to the diff and redactText to every other field sent to the model.
export { REDACTED, PATH_MARK, LINK_REMOVED, redactText, redactDiff, redactLine, isSecretName } from '../../public/js/redact.js';
