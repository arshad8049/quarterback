import { h, icon } from './dom.js';
import { FIXTURE_TIP } from './ui.js';

// Parses a unified diff (git format) into files → hunks → lines with old/new line numbers.
export function parseDiff(text) {
  const files = [];
  let f = null; let hunk = null; let oldN = 0; let newN = 0;
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  for (const raw of lines) {
    if (raw.startsWith('diff --git ')) {
      const m = / a\/(.+?) b\/(.+)$/.exec(raw);
      f = { path: m ? m[2] : raw.slice(11), oldPath: m ? m[1] : null, hunks: [], additions: 0, deletions: 0, status: 'modified', binary: false };
      files.push(f); hunk = null;
      continue;
    }
    if (!f) {
      if (raw.startsWith('--- ') || raw.startsWith('+++ ')) { f = { path: '', oldPath: null, hunks: [], additions: 0, deletions: 0, status: 'modified', binary: false }; files.push(f); } else continue;
    }
    if (!hunk) {
      if (raw.startsWith('new file mode')) { f.status = 'added'; continue; }
      if (raw.startsWith('deleted file mode')) { f.status = 'deleted'; continue; }
      if (raw.startsWith('rename to ')) { f.status = 'renamed'; f.path = raw.slice(10); continue; }
      if (raw.startsWith('Binary files')) { f.binary = true; continue; }
      if (raw.startsWith('--- ')) { if (raw !== '--- /dev/null') f.oldPath = raw.slice(4).replace(/^a\//, ''); continue; }
      if (raw.startsWith('+++ ')) { if (raw !== '+++ /dev/null') f.path = raw.slice(4).replace(/^b\//, ''); else f.path = f.oldPath || f.path; continue; }
    }
    const hm = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (hm) {
      oldN = Number(hm[1]); newN = Number(hm[2]);
      hunk = { header: raw, context: hm[3].trim(), lines: [] };
      f.hunks.push(hunk);
      continue;
    }
    if (!hunk) continue;
    if (raw.startsWith('+')) { hunk.lines.push({ type: 'add', old: null, new: newN++, text: raw.slice(1) }); f.additions++; }
    else if (raw.startsWith('-')) { hunk.lines.push({ type: 'del', old: oldN++, new: null, text: raw.slice(1) }); f.deletions++; }
    else if (raw.startsWith(' ')) { hunk.lines.push({ type: 'ctx', old: oldN++, new: newN++, text: raw.slice(1) }); }
    else if (raw.startsWith('\\')) { hunk.lines.push({ type: 'meta', old: null, new: null, text: raw }); }
  }
  return files.filter((x) => x.path || x.hunks.length);
}

// side 'old' anchors a removed line by its old line number (KAN-143 slice A: removed tests and assertions).
export const anchorId = (file, line, side = 'new') => `L-${String(file).replace(/[^\w-]/g, '_')}-${side === 'old' ? 'o' : ''}${line}`;

// annotations: [{file, line, kind:'rule'|'ai'|'fixture', label, text, criterion_id}]
export function renderDiff(files, annotations = []) {
  const byKey = new Map();
  for (const a of annotations) {
    if (!a.file || a.line == null) continue;
    const k = `${a.file}:${a.side === 'old' ? 'o' : ''}${a.line}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(a);
  }
  if (!files.length) {
    return h('div', { class: 'diff-empty' }, icon('file'), h('p', { text: 'No diff available for this pull request.' }));
  }
  return h('div', { class: 'diff' }, files.map((f) => {
    const flaggedCount = annotations.filter((a) => a.file === f.path).length;
    const rows = [];
    f.hunks.forEach((hk) => {
      rows.push(h('tr', { class: 'diff-hunk' }, h('td', { class: 'ln', colspan: '2', 'aria-hidden': 'true' }, '⋯'), h('td', { class: 'code' }, h('span', { class: 'hunk-text', text: hk.header }))));
      hk.lines.forEach((ln) => {
        const notes = ln.type === 'del' ? (ln.old != null ? byKey.get(`${f.path}:o${ln.old}`) : null) : ln.new != null ? byKey.get(`${f.path}:${ln.new}`) : null;
        const sign = ln.type === 'add' ? '+' : ln.type === 'del' ? '-' : ' ';
        rows.push(h('tr', {
          class: ['diff-line', `diff-${ln.type}`, notes && 'is-flagged'], 'data-testid': 'diff-line',
          id: notes ? (ln.type === 'del' ? anchorId(f.path, ln.old, 'old') : anchorId(f.path, ln.new)) : null,
          title: notes ? notes.map((n) => `${n.label}: ${n.text}`).join('\n') : null,
        },
        h('td', { class: 'ln ln-old', 'data-ln': ln.old != null ? String(ln.old) : '' }),
        h('td', { class: 'ln ln-new', 'data-ln': ln.new != null ? String(ln.new) : '' }),
        h('td', { class: 'code' }, h('span', { class: 'sign', 'aria-hidden': 'true', text: sign }), h('span', { class: 'code-text', text: ln.text || ' ' }),
          ln.type === 'add' ? h('span', { class: 'sr-only', text: ' (added)' }) : ln.type === 'del' ? h('span', { class: 'sr-only', text: ' (removed)' }) : null)));
        if (notes) {
          rows.push(h('tr', { class: 'diff-note-row' }, h('td', { class: 'ln', colspan: '2' }),
            h('td', { class: 'diff-notes' }, h('div', { class: 'diff-notes-inner' }, notes.map((n) => h('div', { class: ['diff-note', `diff-note-${n.kind}`] },
              h('span', { class: 'diff-note-kind' }, icon(n.kind === 'rule' || n.kind === 'check' ? 'rule' : 'cpu'), n.label),
              n.kind === 'fixture' ? h('span', { class: 'pill pill-fixture pill-sm', title: FIXTURE_TIP }, icon('flask'), 'Fixture') : null,
              n.criterion_id ? h('span', { class: 'crit-id mono', text: n.criterion_id }) : null,
              h('span', { class: 'diff-note-text', text: n.text })))))));
        }
      });
    });
    return h('details', { class: 'diff-file', open: true, 'data-testid': 'diff-file' },
      h('summary', { class: 'diff-file-head' },
        icon('chevronDown', 'diff-chev'),
        icon('file', 'diff-file-icon'),
        h('span', { class: 'diff-path mono', title: f.path, text: f.path }),
        f.status !== 'modified' ? h('span', { class: 'pill pill-neutral pill-sm', text: f.status }) : null,
        flaggedCount ? h('span', { class: 'pill pill-warn pill-sm', title: 'Lines referenced by rule flags or findings' }, icon('alert'), String(flaggedCount)) : null,
        h('span', { class: 'diffstat' }, h('span', { class: 'add', text: `+${f.additions}` }), ' ', h('span', { class: 'del', text: `−${f.deletions}` }))),
      f.binary ? h('p', { class: 'diff-binary', text: 'Binary file not shown.' })
        : h('div', { class: 'diff-scroll' }, h('table', { class: 'diff-table' }, h('tbody', {}, rows))));
  }));
}
