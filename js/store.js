// Local-first progress state: XP, streaks, hearts, spaced repetition, unit crowns, mocks.
const KEY = 'alq-state-v1';
export const MAX_HEARTS = 5;
const HEART_MS = 30 * 60 * 1000; // one heart back every 30 minutes
const DAY = 86400000;

export function today(d = new Date()) {
  const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return z.toISOString().slice(0, 10);
}
function dayDiff(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / DAY); }

function fresh() {
  return {
    v: 1, updatedAt: 0,
    xp: 0, daily: {}, goal: 20,
    streak: { count: 0, best: 0, lastDay: null },
    hearts: { n: MAX_HEARTS, since: Date.now() }, heartsOn: true,
    items: {}, units: {}, mocks: [], attempts: [],
    subject: null, sound: true, onboarded: false, originals: false,
  };
}

let state = load();
const listeners = new Set();

function load() {
  try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.v === 1) return { ...fresh(), ...s }; } catch { /* ignore */ }
  return fresh();
}
export function get() { regenHearts(); return state; }
export function save(touch = true) {
  if (touch) state.updatedAt = Date.now();
  localStorage.setItem(KEY, JSON.stringify(state));
  listeners.forEach(fn => fn(state));
}
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function replace(s) { state = { ...fresh(), ...s }; save(false); }
export function reset() { const keep = { goal: state.goal, sound: state.sound, subject: state.subject, onboarded: true }; state = { ...fresh(), ...keep }; save(); }
export function set(patch) { Object.assign(state, patch); save(); }

// ---------- hearts ----------
export function regenHearts() {
  const h = state.hearts;
  if (h.n >= MAX_HEARTS) { h.since = Date.now(); return; }
  const gained = Math.floor((Date.now() - h.since) / HEART_MS);
  if (gained > 0) { h.n = Math.min(MAX_HEARTS, h.n + gained); h.since += gained * HEART_MS; if (h.n >= MAX_HEARTS) h.since = Date.now(); }
}
export function nextHeartIn() {
  if (state.hearts.n >= MAX_HEARTS) return 0;
  return Math.max(0, HEART_MS - (Date.now() - state.hearts.since));
}
export function loseHeart() { if (!state.heartsOn) return; regenHearts(); if (state.hearts.n === MAX_HEARTS) state.hearts.since = Date.now(); state.hearts.n = Math.max(0, state.hearts.n - 1); save(); }
export function gainHeart(k = 1) { state.hearts.n = Math.min(MAX_HEARTS, state.hearts.n + k); save(); }
export function heartsLeft() { regenHearts(); return state.heartsOn ? state.hearts.n : Infinity; }

// ---------- XP & streak ----------
export function addXP(n) {
  const d = today();
  state.xp += n;
  state.daily[d] = (state.daily[d] || 0) + n;
  save();
}
export function markActiveDay() {
  const d = today(), s = state.streak;
  if (s.lastDay === d) return false;
  s.count = s.lastDay && dayDiff(s.lastDay, d) === 1 ? s.count + 1 : 1;
  s.lastDay = d;
  s.best = Math.max(s.best, s.count);
  save();
  return true; // streak extended today
}
export function currentStreak() {
  const s = state.streak;
  if (!s.lastDay) return 0;
  const gap = dayDiff(s.lastDay, today());
  return gap <= 1 ? s.count : 0;
}
export function todayXP() { return state.daily[today()] || 0; }

// ---------- spaced repetition (SM-2, simplified) ----------
export function recordAnswer(item, correct, meta = {}) {
  const now = Date.now();
  const r = state.items[item.id] || { seen: 0, correct: 0, wrong: 0, ease: 2.5, interval: 0, due: 0, last: 0, run: 0 };
  r.seen++; r.last = now;
  if (correct) {
    r.correct++; r.run++;
    r.interval = r.interval < 1 ? 1 : r.interval < 3 ? 3 : Math.round(r.interval * r.ease);
    r.ease = Math.min(3, r.ease + 0.05);
    r.due = now + r.interval * DAY;
  } else {
    r.wrong++; r.run = 0;
    r.interval = 0; r.ease = Math.max(1.3, r.ease - 0.2);
    r.due = now + 10 * 60 * 1000; // back in 10 minutes
  }
  state.items[item.id] = r;
  state.attempts.push({ id: item.id, s: item.subject, t: item.topic, ok: correct ? 1 : 0, at: now, m: meta.mode || 'lesson' });
  if (state.attempts.length > 2000) state.attempts.splice(0, state.attempts.length - 2000);
  save();
}
export function dueItems(items, now = Date.now()) {
  return items.filter(it => { const r = state.items[it.id]; return r && r.due <= now; })
    .sort((a, b) => state.items[a.id].due - state.items[b.id].due);
}
export function itemStrength(id) {
  const r = state.items[id];
  if (!r || !r.seen) return 0;
  const acc = (r.correct + 1) / (r.seen + 2);
  const overdue = r.due ? Math.max(0, (Date.now() - r.due) / DAY) : 0;
  const decay = Math.exp(-overdue / Math.max(2, r.interval * 2));
  return Math.min(1, acc * (0.5 + 0.5 * Math.min(1, r.interval / 7)) * decay + (r.run >= 3 ? 0.15 : 0));
}
export function mastery(items) {
  if (!items.length) return 0;
  let sum = 0; items.forEach(it => (sum += itemStrength(it.id)));
  return sum / items.length;
}

// ---------- units ----------
export function unitInfo(id) { return state.units[id] || { crowns: 0, done: 0, best: 0 }; }
export function completeUnit(id, accuracy) {
  const u = unitInfo(id);
  u.done++; u.best = Math.max(u.best, accuracy);
  if (accuracy >= 0.6) u.crowns = Math.min(5, u.crowns + 1);
  state.units[id] = u; save();
  return u;
}

export function addMock(m) { state.mocks.unshift(m); state.mocks = state.mocks.slice(0, 100); save(); }

// ---------- merge with a copy from the cloud ----------
export function merge(a, b) {
  if (!b) return a; if (!a) return b;
  const out = { ...fresh(), ...(a.updatedAt >= b.updatedAt ? a : b) };
  out.daily = { ...a.daily };
  for (const [d, x] of Object.entries(b.daily || {})) out.daily[d] = Math.max(out.daily[d] || 0, x);
  out.xp = Math.max(a.xp || 0, b.xp || 0, Object.values(out.daily).reduce((s, x) => s + x, 0));
  out.items = { ...a.items };
  for (const [id, r] of Object.entries(b.items || {})) if (!out.items[id] || r.last > out.items[id].last) out.items[id] = r;
  out.units = { ...a.units };
  for (const [id, u] of Object.entries(b.units || {})) {
    const x = out.units[id];
    out.units[id] = !x ? u : { crowns: Math.max(x.crowns, u.crowns), done: Math.max(x.done, u.done), best: Math.max(x.best, u.best) };
  }
  const sa = a.streak || {}, sb = b.streak || {};
  out.streak = (sa.lastDay || '') >= (sb.lastDay || '') ? { ...sa } : { ...sb };
  out.streak.best = Math.max(sa.best || 0, sb.best || 0);
  const seen = new Set(); out.mocks = [...(a.mocks || []), ...(b.mocks || [])].filter(m => !seen.has(m.id) && seen.add(m.id)).sort((x, y) => y.date - x.date).slice(0, 100);
  const key = t => t.id + '|' + t.at; const ks = new Set();
  out.attempts = [...(a.attempts || []), ...(b.attempts || [])].filter(t => !ks.has(key(t)) && ks.add(key(t))).sort((x, y) => x.at - y.at).slice(-2000);
  out.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
  return out;
}
