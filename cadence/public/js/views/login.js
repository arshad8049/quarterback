// KAN-153 Login Experience V2 (senior brief; creative reference: Cadence_Intro.mp4).
// Left: the sign-in panel (auth unchanged: the GitHub button is the session's login_url).
// Right: an original four-scene animation built from the brand SVGs in /assets/brand/login/.
// No external requests, no audio; reduced motion shows a still scene with the same controls.
import { h, icon } from '../dom.js';

const A = '/assets/brand/login/';
const PROD_BETA_LABEL = 'Private beta — invited accounts only';
export const LOGIN_COPY = {
  title: 'Welcome to Cadence.',
  sub: 'Start with what you want to build. Review what actually changed.',
  github: 'Continue with GitHub',
  beta: 'Private beta · Invited accounts only',
  guest: 'Continue as guest →',
};
// Scene lengths in ms: 5 + 6 + 5 + 4.5 = 20.5 s per loop (brief: about 18–22 s).
const SCENE_MS = [5000, 6000, 5000, 4500];
const SCENE_NAMES = ['Call the play', 'Review the change', 'Resolve the finding', 'Brand signature'];

const img = (file, alt, cls = '') => h('img', { class: cls, src: A + file, alt, width: 96, height: 96, decoding: 'async', draggable: 'false' });
const chip = (n, tone) => h('span', { class: `play-chip tone-${tone}`, 'aria-hidden': 'true' }, h('span', { class: 'play-num', text: n }), h('span', { class: 'play-ticks', text: '++++' }));
const card = (n, tone, file, alt, label) => h('figure', { class: 'play-card' }, chip(n, tone), img(file, alt, 'play-art'), h('figcaption', { class: 'play-label', text: label }));

function scene1() {
  return h('div', { class: 'scene-body' },
    h('div', { class: 'play-row' },
      card('01', 'lime', 'tile-play.svg', 'Football play diagram', 'Write the ask'),
      card('02', 'lavender', 'tile-criteria.svg', 'Acceptance criteria counter, three of four', 'Agree the rules'),
      card('03', 'mint', 'tile-approve.svg', 'Referee checkmark', 'Approve it')));
}

function scene2() {
  const step = (text, cls = '') => h('li', { class: `mini-step ${cls}` }, h('span', { class: 'mini-dot', 'aria-hidden': 'true' }, icon(cls === 'is-gap' ? 'alert' : 'check')), h('span', { text }));
  return h('div', { class: 'scene-body' },
    h('div', { class: 'mini-review' },
      h('div', { class: 'mini-pr' }, img('tile-pr.svg', '', 'mini-pr-art'),
        h('div', { class: 'mini-pr-text' }, h('span', { class: 'mini-pr-title', text: 'Pull request #1' }), h('span', { class: 'mini-pr-sub', text: 'Add safety stock' }), h('span', { class: 'mini-pr-diff' }, h('span', { class: 'add', text: '+17' }), ' ', h('span', { class: 'del', text: '−4' })))),
      h('ol', { class: 'mini-steps' },
        step('Request approved'), step('Pull request linked'), step('Diff checked'), step('Missing requirement highlighted', 'is-gap')),
      h('div', { class: 'mini-diff', 'aria-hidden': 'true' },
        h('div', { class: 'mini-line add' }, h('span', { class: 'ln', text: '13' }), h('code', { text: '+ def reorder_quantity(…, safety_days=2):' })),
        h('div', { class: 'mini-line flag' }, h('span', { class: 'ln', text: '17' }), h('code', { text: '  def reorder_report(sku, …):' })),
        h('div', { class: 'mini-note' }, h('span', { class: 'mini-note-k', text: 'C3 · stock.py:17' }), h('span', { text: 'The report has no safety stock line.' })))),
    h('p', { class: 'scene-tag', text: 'Illustrative example' }));
}

function scene3() {
  return h('div', { class: 'scene-body' },
    h('div', { class: 'play-row' },
      card('01', 'lime', 'tile-flag.svg', 'Flag on line 17', 'See the gap'),
      card('02', 'lavender', 'tile-terminal.svg', 'Terminal', 'Hand off the fix'),
      card('03', 'mint', 'tile-goalpost.svg', 'Goalpost', 'Review again')));
}

function scene4() {
  const ring = ['tile-play.svg', 'tile-criteria.svg', 'tile-approve.svg', 'tile-pr.svg', 'tile-flag.svg', 'tile-terminal.svg', 'tile-goalpost.svg', 'football.svg'];
  return h('div', { class: 'scene-body sig' },
    h('div', { class: 'sig-ring', 'aria-hidden': 'true' }, ring.map((f, i) => h('span', { class: `sig-slot s${i + 1}` }, img(f, '', 'sig-tile')))),
    h('div', { class: 'sig-lockup' },
      h('img', { class: 'sig-ball', src: A + 'football.svg', alt: '', width: 120, height: 80 }),
      h('p', { class: 'sig-word' }, h('span', { text: 'Quarterback' }), ' ', h('span', { text: 'Cadence' }))));
}

const SCENES = [
  { title: 'Call the play before you code.', body: scene1 },
  { title: 'Does the code match the request?', body: scene2 },
  { title: 'Flag it. Fix it. Run it again.', body: scene3 },
  { title: null, body: scene4 }, // the brand signature is its own headline
];

const githubIcon = () => icon('github', 'login-gh-icon');

// session: GET /api/session. onGuest(): leave the login for the guest workspace.
// Senior direction §4: Quarterback's coil (homepage hero), drawn in ink as outlined discs. Decorative only.
const QB_HOME = 'https://quarterbackdev.com/';
const SVG_NS = 'http://www.w3.org/2000/svg';
function coilMotif() {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', 'login-coil'); svg.setAttribute('viewBox', '0 0 240 360'); svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false'); svg.setAttribute('data-testid', 'login-coil');
  for (let i = 0; i < 12; i++) {
    const e = document.createElementNS(SVG_NS, 'ellipse');
    e.setAttribute('class', `k${i + 1}`); e.setAttribute('cx', '120'); e.setAttribute('cy', String(70 + i * 20));
    e.setAttribute('rx', String(104 - i * 1.5)); e.setAttribute('ry', String(40 - i * 0.6));
    svg.appendChild(e);
  }
  return svg;
}

export function loginScreen(session, { onGuest }) {
  const auth = (session && session.auth) || { github: 'off' };
  const restricted = !!(session && session.access === 'restricted');
  const label = session && session.access_label;
  const accessText = restricted ? (!label || label === PROD_BETA_LABEL ? LOGIN_COPY.beta : label) : null;

  let action;
  if (auth.github === 'on' && auth.login_url) {
    action = h('a', { class: 'login-gh', href: auth.login_url, 'data-testid': 'login-github' }, githubIcon(), h('span', { text: LOGIN_COPY.github }));
  } else {
    const why = auth.github === 'restricted' ? 'Invited accounts only — sign-in opens when you are invited.' : 'GitHub sign-in is not switched on here yet.';
    action = h('button', { class: 'login-gh', type: 'button', disabled: true, 'aria-disabled': 'true', title: why, 'data-testid': 'login-github' }, githubIcon(), h('span', { text: LOGIN_COPY.github }));
  }

  const auth$ = h('section', { class: 'login-auth', 'aria-labelledby': 'login-title' },
    coilMotif(),
    h('div', { class: 'login-top' },
      h('a', { class: 'login-wordmark', href: '/', 'aria-label': 'Quarterback Cadence' },
        h('img', { src: A + 'football.svg', alt: '', width: 36, height: 24 }), h('span', { text: 'Quarterback Cadence' })),
      h('a', { class: 'login-back', href: QB_HOME, 'aria-label': 'Back to Quarterback', 'data-testid': 'login-back', text: '← Quarterback' })),
    h('div', { class: 'login-main' },
      h('h1', { class: 'login-title', id: 'login-title', tabindex: '-1', text: LOGIN_COPY.title }),
      h('p', { class: 'login-sub', text: LOGIN_COPY.sub }),
      action,
      accessText ? h('p', { class: 'login-access', 'data-testid': 'login-access' }, icon('lock'), h('span', { text: accessText })) : null,
      h('button', { class: 'login-guest', type: 'button', onclick: () => onGuest() }, LOGIN_COPY.guest)),
    h('footer', { class: 'login-foot' },
      h('a', { href: '/legal/privacy.html', text: 'Privacy' }), h('span', { 'aria-hidden': 'true', text: '·' }), h('a', { href: '/legal/terms.html', text: 'Terms' })));

  // ---- stage
  const panels = SCENES.map((sc, i) => h('div', { class: `scene scene-${i + 1}`, 'data-scene-panel': String(i + 1), 'aria-hidden': 'true' },
    sc.title ? h('h2', { class: 'scene-title', text: sc.title }) : null, sc.body()));
  const pauseBtn = h('button', { class: 'stage-btn stage-pause', type: 'button', 'aria-label': 'Pause animation' });
  const sceneBtns = SCENE_NAMES.map((n, i) => h('button', { class: 'stage-dot', type: 'button', 'aria-label': `Scene ${i + 1}: ${n}`, title: n }));
  const stage = h('section', { class: 'login-stage', 'data-testid': 'login-stage', 'data-scene': '1', 'data-playing': 'false', 'aria-label': 'How Cadence works (animation)', 'aria-roledescription': 'carousel' },
    h('div', { class: 'stage-depth' }, panels),
    h('div', { class: 'stage-controls', role: 'group', 'aria-label': 'Animation controls' }, pauseBtn, h('div', { class: 'stage-dots' }, sceneBtns)),
    h('p', { class: 'sr-only', 'aria-live': 'polite', 'data-scene-live': '' }));
  const root = h('div', { class: 'login', 'data-testid': 'login' }, auth$, stage); // auth first in focus order; CSS grid areas place the stage

  // ---- scene engine
  const reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  let scene = 0; let playing = false; let timer = null;
  const live = stage.querySelector('[data-scene-live]');
  function show(i, announce = false) {
    scene = (i + SCENES.length) % SCENES.length;
    stage.dataset.scene = String(scene + 1);
    panels.forEach((p, k) => {
      const on = k === scene;
      p.classList.toggle('is-active', on);
      p.setAttribute('aria-hidden', on ? 'false' : 'true');
      if (on) { p.classList.remove('is-entering'); void p.offsetWidth; p.classList.add('is-entering'); } // restart entrances
    });
    sceneBtns.forEach((b, k) => { if (k === scene) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); });
    if (announce) live.textContent = `Scene ${scene + 1} of 4: ${SCENE_NAMES[scene]}`;
  }
  function schedule() { clearTimeout(timer); if (playing) timer = setTimeout(() => { show(scene + 1); schedule(); }, SCENE_MS[scene]); }
  function setPlaying(on) {
    playing = on;
    stage.dataset.playing = on ? 'true' : 'false';
    pauseBtn.setAttribute('aria-label', on ? 'Pause animation' : 'Play animation');
    pauseBtn.classList.toggle('is-paused', !on);
    schedule();
  }
  pauseBtn.addEventListener('click', () => setPlaying(!playing));
  sceneBtns.forEach((b, k) => b.addEventListener('click', () => { show(k, true); schedule(); }));
  const onVis = () => { if (document.hidden) clearTimeout(timer); else schedule(); };
  document.addEventListener('visibilitychange', onVis);

  // Subtle cursor depth on desktop (pointer: fine), via CSS variables (CSSOM, allowed by style-src 'self').
  const fine = window.matchMedia && window.matchMedia('(pointer: fine)').matches;
  const onMove = (e) => {
    if (!playing) return;
    const r = stage.getBoundingClientRect();
    stage.style.setProperty('--mx', (((e.clientX - r.left) / r.width) * 2 - 1).toFixed(3));
    stage.style.setProperty('--my', (((e.clientY - r.top) / r.height) * 2 - 1).toFixed(3));
  };
  if (fine) stage.addEventListener('pointermove', onMove);

  show(0);
  setPlaying(!reduce.matches);

  root.destroy = () => { clearTimeout(timer); document.removeEventListener('visibilitychange', onVis); };
  return root;
}
