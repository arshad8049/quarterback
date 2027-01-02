// KAN-128 accessibility check (manual tool, not part of npm test): completes a full synthetic study session in a
// headless browser using ONLY the keyboard (Tab, Shift+Tab, Space, Enter, typing), with every non-loopback request
// blocked and counted. Records the focused element at each step, checks that focus is always visible (outline or
// box-shadow), and measures the contrast of every visible text element against its effective background.
//
//   PLAYWRIGHT_CORE=<path to playwright-core> CHROME=<chrome-headless-shell> node study/tools/keyboard-run.mjs <outDir>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createStudyServer } from '../server.mjs';
import { issueStudyCodes } from '../codes.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE);
const out = path.resolve(process.argv[2] || '.');
fs.mkdirSync(out, { recursive: true });

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kan128-kbd-'));
const [{ code }] = issueStudyCodes(dataDir, 2).slice(1); // row 1: panel round first, so an incomplete panel may show
const srv = createStudyServer({ dataDir });
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const browser = await chromium.launch({ executablePath: process.env.CHROME });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const blocked = [];
await page.route('**/*', route => { const u = new URL(route.request().url()); if (u.hostname === '127.0.0.1') return route.continue(); blocked.push(u.href); return route.abort(); });

const log = []; const invisibleFocus = []; const lowContrast = new Map();
const focused = () => page.evaluate(() => {
  const el = document.activeElement; if (!el || el === document.body) return null;
  const cs = getComputedStyle(el); const wrap = el.closest('.study-choice'); const ws = wrap ? getComputedStyle(wrap) : null;
  const visible = (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== 'none' || (ws && ws.outlineStyle !== 'none' && parseFloat(ws.outlineWidth) > 0) || el.tagName === 'H1';
  return { tag: el.tagName, type: el.type || null, name: el.name || null, value: el.value && el.type === 'radio' ? el.value : null, text: (el.innerText || el.getAttribute('aria-label') || '').slice(0, 40), visible };
});
async function key(k, note) { await page.keyboard.press(k); const f = await focused(); log.push({ key: k, note, focus: f }); if (f && !f.visible) invisibleFocus.push(f); }
async function type(t) { await page.keyboard.type(t); log.push({ type: t.length }); }
async function tabTo(pred, max = 80) { for (let i = 0; i < max; i++) { await key('Tab'); const f = log.at(-1).focus; if (f && pred(f)) return f; } throw new Error('target not reachable by Tab'); }
async function contrastScan(label) {
  const bad = await page.evaluate(() => {
    const parse = c => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(',').map(Number); return { r, g, b, a }; };
    const L = ({ r, g, b }) => { const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const blend = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
    const bgOf = el => { const stack = []; for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0) stack.push(c); } let acc = { r: 255, g: 255, b: 255, a: 1 }; for (const c of stack.reverse()) acc = blend(c, acc); return acc; };
    const outBad = [];
    for (const el of document.querySelectorAll('body *')) {
      if (!el.childNodes.length || ![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
      const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'none') continue;
      const fg = parse(cs.color); if (!fg) continue;
      const bg = bgOf(el); const f2 = blend(fg, bg);
      const [hi, lo] = [L(f2), L(bg)].sort((a, b) => b - a); const ratio = (hi + 0.05) / (lo + 0.05);
      const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
      if (ratio < (large ? 3 : 4.5)) outBad.push({ text: el.textContent.trim().slice(0, 40), cls: el.className, ratio: Math.round(ratio * 100) / 100 });
    }
    return outBad;
  });
  for (const b of bad) lowContrast.set(`${b.cls}|${b.text}`, { ...b, screen: label });
}

await page.goto(base + '/');
await page.waitForSelector('[data-testid="code-form"]');
await contrastScan('code');
await type(code); await key('Enter', 'submit code');
await page.waitForSelector('[data-testid="consent-form"]');
await contrastScan('consent'); await page.screenshot({ path: path.join(out, 'a11y-consent.png'), fullPage: true });
await tabTo(f => f.name === 'consent'); await key('Space', 'agree'); // first radio = agree
await tabTo(f => f.tag === 'BUTTON'); await page.screenshot({ path: path.join(out, 'a11y-focus-button.png') }); await key('Enter', 'continue');

let decisions = 0;
for (let guard = 0; guard < 30 && decisions < 10; guard++) {
  await page.waitForSelector('[data-testid="decision-form"], [data-testid="break"]');
  if (await page.$('[data-testid="break"]')) { await tabTo(f => f.tag === 'BUTTON'); await key('Enter', 'start round 2'); continue; }
  if (decisions === 0) await contrastScan('patch');
  await tabTo(f => f.name === 'decision'); await key('ArrowRight', 'choose reject'); // radio group: arrow moves and selects
  await tabTo(f => f.name === 'confidence'); await key('ArrowRight', 'confidence 2');
  if (decisions === 0) await page.screenshot({ path: path.join(out, 'a11y-focus-radio.png') });
  await tabTo(f => f.name === 'reason'); await type('Keyboard-only synthetic reason.');
  const before = await page.evaluate(() => document.querySelector('[data-testid="progress"]')?.textContent || '');
  await tabTo(f => f.tag === 'BUTTON'); await key('Enter', `submit decision ${decisions + 1}`);
  decisions++;
  await page.waitForFunction(n => !document.querySelector('[data-testid="decision-form"]') || (document.querySelector('[data-testid="progress"]')?.textContent || '') !== n, before);
}
await page.waitForSelector('[data-testid="survey-form"]');
await contrastScan('survey');
await tabTo(f => f.name === 'easier'); await key('Space', 'easier round');
await tabTo(f => f.tag === 'BUTTON'); await key('Enter', 'submit survey');
await page.waitForSelector('[data-testid^="debrief-"]');
await contrastScan('debrief'); await page.screenshot({ path: path.join(out, 'a11y-debrief.png'), fullPage: true });
await tabTo(f => f.tag === 'BUTTON' && /Keep/.test(f.text)); await key('Enter', 'keep data');
await page.waitForSelector('[data-testid^="debrief-"] p:last-of-type');

const rec = JSON.parse(fs.readFileSync(path.join(dataDir, 'sessions', fs.readdirSync(path.join(dataDir, 'sessions'))[0]), 'utf8'));
const result = {
  synthetic: true, keyboard_only: true, decisions_recorded: rec.slots.filter(x => x.decision).length, consent: !!rec.consent, withdrawal_choice: rec.withdrawal_choice,
  survey_done: !!rec.survey.completed_at, blocked_requests: blocked, invisible_focus: invisibleFocus, low_contrast: [...lowContrast.values()], key_presses: log.filter(l => l.key).length,
};
fs.writeFileSync(path.join(out, 'a11y-keyboard-run.json'), JSON.stringify({ ...result, log }, null, 2));
console.log(JSON.stringify(result, null, 2));
await browser.close(); srv.close();
process.exit(result.decisions_recorded === 10 && result.consent && result.survey_done && !blocked.length && !invisibleFocus.length && !result.low_contrast.length ? 0 : 1);
