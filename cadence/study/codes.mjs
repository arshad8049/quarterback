// KAN-128: lab-side tool. Issues random session codes and assigns each one its condition. The participant only ever
// types a code; the assignment stays in codes.json in the local data directory (never served).
//   node study/codes.mjs <dataDir> complete incomplete absent
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { VARIANTS } from './payload.mjs';
import { allocationRow } from './allocation.mjs';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
const part = () => Array.from(crypto.randomBytes(4), b => ALPHABET[b % ALPHABET.length]).join('');
export const newCode = () => `${part()}-${part()}`;
export const CODE_RE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

export function issueCodes(dataDir, assignments) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = path.join(dataDir, 'codes.json');
  const existing = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  const used = new Set(existing.map(c => c.code));
  const added = assignments.map(a => {
    if (!VARIANTS.includes(a.variant)) throw new Error(`unknown variant ${a.variant}`);
    let code; do { code = newCode(); } while (used.has(code));
    used.add(code);
    return { code, kind: 'demo', variant: a.variant, fixture: a.fixture || 'practice-1', issued_at: new Date().toISOString() };
  });
  fs.writeFileSync(file, JSON.stringify([...existing, ...added], null, 2), { mode: 0o600 });
  return added;
}

// Item 3: study codes. Each code gets the next allocation row (allocation.mjs), so consecutive codes counterbalance
// panel order. `replaces` issues a replacement on a dropout's row without consuming a new row.
export function issueStudyCodes(dataDir, n, { replaces = null } = {}) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = path.join(dataDir, 'codes.json');
  const existing = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
  const used = new Set(existing.map(c => c.code));
  let nextRow = existing.filter(c => c.kind === 'study' && !c.replaces).length;
  let fixedRow = null;
  if (replaces) {
    const old = existing.find(c => c.code === replaces && c.kind === 'study');
    if (!old) throw new Error('replaces: unknown study code');
    fixedRow = old.row;
  }
  const added = Array.from({ length: n }, () => {
    let code; do { code = newCode(); } while (used.has(code));
    used.add(code);
    const row = fixedRow ?? nextRow++;
    allocationRow(row); // validates
    return { code, kind: 'study', row, ...(replaces ? { replaces } : {}), issued_at: new Date().toISOString() };
  });
  fs.writeFileSync(file, JSON.stringify([...existing, ...added], null, 2), { mode: 0o600 });
  return added;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [dir, ...rest] = process.argv.slice(2);
  if (!dir || !rest.length) {
    console.error('usage: node study/codes.mjs <dataDir> study <n> [--replaces CODE]   (full synthetic sessions)');
    console.error('       node study/codes.mjs <dataDir> <variant>...                 (single-patch demo: complete incomplete absent)');
    process.exit(2);
  }
  if (rest[0] === 'study') {
    const i = rest.indexOf('--replaces');
    for (const c of issueStudyCodes(dir, Number(rest[1] || 1), { replaces: i >= 0 ? rest[i + 1] : null })) console.log(`${c.code}  study row ${c.row}${c.replaces ? ` (replaces ${c.replaces})` : ''}`);
  } else {
    for (const c of issueCodes(dir, rest.map(variant => ({ variant })))) console.log(`${c.code}  demo ${c.variant}`);
  }
}
