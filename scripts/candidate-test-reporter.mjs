// scripts/candidate-test-reporter.mjs — a node:test reporter of .github/workflows/candidate-qualification.yml
// (KAN-44 10969 correction 2): one JSON line per finished test with the FILE it came from (relative to the working
// directory, i.e. the candidate root), its name, and whether it passed, failed, was cancelled, skipped or TODO; then
// an {"t":"end"} line, so a truncated stream is detectable. node:test's TAP has no file for passing tests on Node 20,
// so this is the execution evidence that a named required regression file actually RAN and passed.
// Added next to the candidate's own reporters by scripts/candidate-run-suite.sh; it observes, it changes nothing.
import path from 'node:path';

const rel = (f) => {
  if (!f) return null;
  const p = f.startsWith('file://') ? new URL(f).pathname : f;
  const r = path.relative(process.cwd(), p);
  return r.startsWith('..') || path.isAbsolute(r) ? `<outside>/${path.basename(p)}` : r.split(path.sep).join('/');
};

export default async function* candidateTestReporter(source) {
  let n = 0;
  for await (const ev of source) {
    if (ev.type !== 'test:pass' && ev.type !== 'test:fail') continue;
    const d = ev.data || {};
    const details = d.details || {};
    const out = { t: ev.type, file: rel(d.file), name: d.name, nesting: d.nesting };
    if (d.skip !== undefined && d.skip !== false) out.skip = d.skip === true ? '' : String(d.skip);
    if (d.todo !== undefined && d.todo !== false) out.todo = d.todo === true ? '' : String(d.todo);
    if (details.type) out.type = details.type;
    if (ev.type === 'test:fail' && details.error && details.error.failureType) out.failureType = details.error.failureType;
    n++;
    yield `${JSON.stringify(out)}\n`;
  }
  yield `${JSON.stringify({ t: 'end', events: n })}\n`;
}
