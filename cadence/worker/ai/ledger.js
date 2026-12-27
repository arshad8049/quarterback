// Usage ledgers (KAN-142). Numbers only: run ids, review ids, token counts, USD. Never content.
//
// Global ledger: one Durable Object, USAGE.idFromName("usage-global"). Before a model call the
// caller RESERVES the maximum the call can cost; after it the caller COMMITS the actual cost or
// RELEASES the reservation. reserve() checks committed + pending + amount against the daily and
// monthly caps inside a mutex, so concurrent reviews can never overshoot a cap. A reservation that
// is never settled expires as spent (at its reserved amount): conservative, never silently freed.
//
// User ledger: inside each workspace DO (state.usage.runs); the workspace is the user until sign-in.

import { readCaps } from './config.js';
import { round6 } from './pricing.js';

export const RESERVATION_TTL_MS = 15 * 60 * 1000;
const dayOf = at => String(at).slice(0, 10);
const monthOf = at => String(at).slice(0, 7);
const sum = xs => round6(xs.reduce((n, x) => n + x, 0));

export class GlobalLedger {
  constructor(storage, caps) {
    this.storage = storage;
    this.caps = caps || null;
    this.chain = Promise.resolve();
  }
  lock(fn) {
    const p = this.chain.then(fn);
    this.chain = p.catch(() => {});
    return p;
  }
  async load() {
    const L = (await this.storage.get('ledger')) || { v: 1, days: {}, months: {}, pending: {} };
    L.users ||= {};
    return L;
  }
  userAdd(L, p, usd) {
    if (!p || !p.user) return;
    const u = (L.users[p.user] ||= {});
    const d = (u[p.day] ||= { usd: 0, reviews: 0 });
    d.usd = round6(d.usd + usd); d.reviews += 1;
  }
  expire(L, at) {
    const now = Date.parse(at);
    let changed = false;
    for (const [id, p] of Object.entries(L.pending)) {
      if (Number.isFinite(now) && now - Date.parse(p.at) > RESERVATION_TTL_MS) {
        L.days[p.day] = round6((L.days[p.day] || 0) + p.usd);
        L.months[p.month] = round6((L.months[p.month] || 0) + p.usd);
        this.userAdd(L, p, p.usd);
        delete L.pending[id];
        changed = true;
      }
    }
    // keep ~40 days and ~13 months of totals
    for (const k of Object.keys(L.days).sort().slice(0, -40)) { delete L.days[k]; changed = true; }
    for (const k of Object.keys(L.months).sort().slice(0, -13)) { delete L.months[k]; changed = true; }
    const today = Number.isFinite(now) ? dayOf(new Date(now).toISOString()) : null;
    for (const [u, days] of Object.entries(L.users || {})) {
      for (const d of Object.keys(days)) if (today && d < dayOf(new Date(now - 2 * 864e5).toISOString())) { delete days[d]; changed = true; }
      if (!Object.keys(days).length) { delete L.users[u]; changed = true; }
    }
    return changed;
  }
  totals(L, at) {
    const day = dayOf(at), month = monthOf(at);
    const pend = Object.values(L.pending);
    return {
      day, month,
      dayUsed: round6((L.days[day] || 0) + sum(pend.filter(p => p.day === day).map(p => p.usd))),
      monthUsed: round6((L.months[month] || 0) + sum(pend.filter(p => p.month === month).map(p => p.usd))),
      pending: sum(pend.map(p => p.usd)),
    };
  }
  reserve({ id, usd, at, user }) {
    return this.lock(async () => {
      if (!this.caps) return { ok: false, cap: 'caps_missing' };
      if (typeof id !== 'string' || !id || !(usd >= 0)) return { ok: false, cap: 'invalid' };
      const L = await this.load();
      this.expire(L, at);
      if (L.pending[id]) return { ok: true, duplicate: true };
      const t = this.totals(L, at);
      if (t.dayUsed + usd > this.caps.global_daily_usd) return { ok: false, cap: 'global_daily_usd', limit: this.caps.global_daily_usd, used: t.dayUsed };
      if (t.monthUsed + usd > this.caps.global_monthly_usd) return { ok: false, cap: 'global_monthly_usd', limit: this.caps.global_monthly_usd, used: t.monthUsed };
      // Per-user caps keyed on the GitHub user id ("gh:<id>"), across every workspace of that user.
      if (typeof user === 'string' && user) {
        const ud = (L.users[user] && L.users[user][t.day]) || { usd: 0, reviews: 0 };
        const up = Object.values(L.pending).filter(p => p.user === user && p.day === t.day);
        const uUsd = round6(ud.usd + sum(up.map(p => p.usd)));
        const uRev = ud.reviews + up.length;
        if (uRev + 1 > this.caps.user_daily_reviews) return { ok: false, cap: 'user_daily_reviews', limit: this.caps.user_daily_reviews, used: uRev };
        if (uUsd + usd > this.caps.user_daily_usd) return { ok: false, cap: 'user_daily_usd', limit: this.caps.user_daily_usd, used: uUsd };
      }
      L.pending[id] = { usd: round6(usd), day: t.day, month: t.month, at, ...(typeof user === 'string' && user ? { user } : {}) };
      await this.storage.put('ledger', L);
      return { ok: true };
    });
  }
  commit({ id, usd, at }) {
    return this.lock(async () => {
      const L = await this.load();
      const p = L.pending[id];
      const day = p ? p.day : dayOf(at), month = p ? p.month : monthOf(at);
      delete L.pending[id];
      const v = round6(Math.max(0, Number(usd) || 0));
      L.days[day] = round6((L.days[day] || 0) + v);
      L.months[month] = round6((L.months[month] || 0) + v);
      if (p) this.userAdd(L, p, v);
      await this.storage.put('ledger', L);
      return { ok: true };
    });
  }
  release({ id }) {
    return this.lock(async () => {
      const L = await this.load();
      if (L.pending[id]) { delete L.pending[id]; await this.storage.put('ledger', L); }
      return { ok: true };
    });
  }
  status({ at }) {
    return this.lock(async () => {
      const L = await this.load();
      if (this.expire(L, at)) await this.storage.put('ledger', L);
      const t = this.totals(L, at);
      return { today_usd: round6(L.days[t.day] || 0), month_usd: round6(L.months[t.month] || 0), pending_usd: t.pending };
    });
  }
}

// The global ledger Durable Object. Caps come from its own env, not from the caller.
export class UsageLedger {
  constructor(ctx, env) {
    this.ledger = new GlobalLedger(ctx.storage, readCaps(env).caps);
  }
  async fetch(request) {
    const path = new URL(request.url).pathname;
    let b = {};
    try { b = JSON.parse((await request.text()) || '{}'); } catch { return Response.json({ ok: false, error: 'bad_json' }, { status: 400 }); }
    const at = typeof b.at === 'string' ? b.at : new Date().toISOString();
    const usd = Number(b.usd);
    if (path === '/reserve') return Response.json(await this.ledger.reserve({ id: b.id, usd, at, user: typeof b.user === 'string' ? b.user : null }));
    if (path === '/commit') return Response.json(await this.ledger.commit({ id: b.id, usd, at }));
    if (path === '/release') return Response.json(await this.ledger.release({ id: b.id }));
    if (path === '/status') return Response.json(await this.ledger.status({ at }));
    return Response.json({ ok: false, error: 'not_found' }, { status: 404 });
  }
}

// Client for the DO, same interface as GlobalLedger.
export function ledgerClient(namespace) {
  const stub = namespace.get(namespace.idFromName('usage-global'));
  const post = async (p, body) => {
    const r = await stub.fetch('https://usage.internal' + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('usage ledger ' + r.status);
    return r.json();
  };
  return {
    reserve: b => post('/reserve', b), commit: b => post('/commit', b),
    release: b => post('/release', b), status: b => post('/status', b),
  };
}

// ---------- per-workspace (user) ledger ----------
function userLedger(state) {
  state.usage ||= { v: 1, runs: [] };
  return state.usage;
}
const counts = r => r.status === 'pending' || r.status === 'committed';
// user: "gh:<GitHub user id>" (per-user caps follow the GitHub account, KAN-135); null for a guest.
export function userUsage(state, at, user = null) {
  const runs = (state.usage?.runs || []).filter(r => counts(r) && (r.user_id ?? null) === user);
  const day = dayOf(at), month = monthOf(at);
  const cost = r => (r.status === 'pending' ? r.reserved_usd : r.cost_usd);
  return {
    today_usd: sum(runs.filter(r => r.day === day).map(cost)),
    today_reviews: runs.filter(r => r.day === day).length,
    month_usd: sum(runs.filter(r => r.month === month).map(cost)),
  };
}
// Synchronous check-and-insert: nothing can interleave inside one Durable Object call.
export function userReserve(state, { run_id, review_id, usd, at, user_id = null, kind }, caps) {
  const u = userUsage(state, at, user_id);
  if (u.today_reviews + 1 > caps.user_daily_reviews) return { ok: false, cap: 'user_daily_reviews', limit: caps.user_daily_reviews, used: u.today_reviews };
  if (u.today_usd + usd > caps.user_daily_usd) return { ok: false, cap: 'user_daily_usd', limit: caps.user_daily_usd, used: u.today_usd };
  const L = userLedger(state);
  L.runs.push({ run_id, review_id, ...(kind ? { kind } : {}), user_id, at, day: dayOf(at), month: monthOf(at), status: 'pending', reserved_usd: round6(usd), cost_usd: 0, input_tokens: 0, output_tokens: 0, estimated: false });
  const cutoff = monthOf(new Date(Date.parse(at) - 40 * 864e5).toISOString());
  L.runs = L.runs.filter(r => r.month >= cutoff).slice(-1000);
  return { ok: true };
}
export function userSettle(state, run_id, { cost_usd = 0, input_tokens = 0, output_tokens = 0, estimated = false, release = false }) {
  const r = (state.usage?.runs || []).find(x => x.run_id === run_id);
  if (!r) return;
  if (release) { r.status = 'released'; r.cost_usd = 0; return; }
  Object.assign(r, { status: 'committed', cost_usd: round6(cost_usd), input_tokens, output_tokens, estimated });
}
