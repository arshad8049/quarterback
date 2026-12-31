// KAN-128: lab-side tool. Issues random session codes and assigns each one its condition. The participant only ever
// types a code; the assignment stays in codes.json in the local data directory (never served).
//   node study/codes.mjs <dataDir> complete incomplete absent
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { VARIANTS } from './payload.mjs';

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
    return { code, variant: a.variant, fixture: a.fixture || 'practice-1', issued_at: new Date().toISOString() };
  });
  fs.writeFileSync(file, JSON.stringify([...existing, ...added], null, 2), { mode: 0o600 });
  return added;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [dir, ...variants] = process.argv.slice(2);
  if (!dir || !variants.length) { console.error('usage: node study/codes.mjs <dataDir> <variant>...'); process.exit(2); }
  for (const c of issueCodes(dir, variants.map(variant => ({ variant })))) console.log(`${c.code}  ${c.variant}`);
}
