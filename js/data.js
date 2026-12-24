// Content: syllabus trees (bundled), questions (Supabase view, cached, with bundled samples as fallback),
// lesson units and mock blueprints.
import { sb, currentUser } from './supa.js';
import { signImages } from './importer.js';
import * as store from './store.js';

export const SUBJECTS = [
  { code: '9702', name: 'Physics', short: 'Phy', color: '#1cb0f6', dark: '#1899d6', icon: '⚛️' },
  { code: '9701', name: 'Chemistry', short: 'Chem', color: '#58cc02', dark: '#58a700', icon: '🧪' },
  { code: '9709', name: 'Mathematics', short: 'Maths', color: '#ce82ff', dark: '#a568cc', icon: '∑' },
];
export const subjectInfo = code => SUBJECTS.find(s => s.code === code);

const CACHE_KEY = 'alq-items-cache-v1';
const syllabi = {};
let pool = [], items = [], source = 'none', loadedAt = 0;
// Which questions to show: 'both', 'papers' (your imported past papers) or 'practice' (Claude-written).
export const showing = () => store.get().show || 'both';
function applyFilter() { const f = showing(); items = pool.filter(i => f === 'both' || (f === 'papers' ? i.source === 'import' : i.source !== 'import')); }
export function setShowing(f) { store.set({ show: f }); applyFilter(); }

export async function loadSyllabi() {
  await Promise.all(SUBJECTS.map(async s => {
    const r = await fetch(`data/${s.code}.json`); syllabi[s.code] = await r.json();
  }));
}
export function syllabus(code) { return syllabi[code]; }

const TYPES = new Set(['mcq', 'truefalse', 'multi', 'numeric', 'expression', 'text', 'fill', 'order', 'match', 'multistep', 'selfmark']);
function parseJSON(v) { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return v; } }
// Map a row from the database view to the app's question shape.
export function normalise(r) {
  const it = {
    id: String(r.id), subject: String(r.subject_code ?? r.subject), topic: String(r.topic_code ?? r.topic),
    unit: r.unit_code ?? null, unit_title: r.unit_title ?? null, unit_order: r.unit_order ?? null,
    type: String(r.type || 'mcq').toLowerCase(), stem: r.stem ?? r.prompt ?? '',
    choices: parseJSON(r.choices), answer: parseJSON(r.answer), accept: parseJSON(r.accept),
    tolerance: r.tolerance ?? null, tolerance_pct: r.tolerance_pct ?? null, units: parseJSON(r.units), require_unit: r.require_unit ?? undefined,
    sig_figs: r.sig_figs ?? null, vars: parseJSON(r.vars), items: parseJSON(r.items ?? r.order_items), pairs: parseJSON(r.pairs),
    steps: parseJSON(r.steps), hint: r.hint ?? '', solution: r.solution ?? r.worked_solution ?? '', explanation: r.explanation ?? '',
    difficulty: Number(r.difficulty ?? 2), xp: Number(r.xp ?? 10), svg: r.svg ?? r.diagram_svg ?? null,
    components: parseJSON(r.components) || [], marks: Number(r.marks ?? 1), exam_area: r.exam_area ?? null,
  };
  if (it.type === 'tf') it.type = 'truefalse';
  if (it.type === 'truefalse' && !Array.isArray(it.choices)) it.choices = ['True', 'False'];
  if (it.type === 'truefalse' && typeof it.answer === 'boolean') it.answer = it.answer ? 0 : 1;
  if (it.type === 'numeric' && typeof it.answer === 'object' && it.answer) { const a = it.answer; it.answer = a.value; it.tolerance ??= a.tolerance; it.units ??= a.units; }
  if (it.type === 'mcq' && typeof it.answer === 'string' && Array.isArray(it.choices) && isNaN(+it.answer)) it.answer = Math.max(0, it.choices.indexOf(it.answer));
  return TYPES.has(it.type) ? it : null;
}
function valid(it) {
  if (!it || !it.stem && it.type !== 'multistep') return false;
  if ((it.type === 'mcq' || it.type === 'multi' || it.type === 'truefalse') && !Array.isArray(it.choices)) return false;
  if (it.type === 'mcq' && (it.answer == null || it.answer < 0)) return false;
  if (it.type === 'order' && !Array.isArray(it.items)) return false;
  if (it.type === 'match' && !Array.isArray(it.pairs)) return false;
  if (it.type === 'multistep' && (!Array.isArray(it.steps) || !it.steps.length || it.steps.some(st => !TYPES.has(st.type) || st.type === 'multistep'))) return false;
  if (!TYPES.has(it.type)) return false;
  return true;
}

// ---- reading the question bank tables (qb_items, qb_units, qb_topics) ----
async function fetchAll(c, table, cols, filter) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    let q = c.from(table).select(cols).range(from, from + 999);
    if (filter) q = filter(q);
    const { data, error } = await q;
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
  }
  return rows;
}
const letters = 'ABCDEFGHIJ';
const hasMedia = o => !!(o && (o.svg || o.image || o.image_url || o.images || o.table || o.latex));
const optOut = o => (hasMedia(o) ? o : o?.text ?? String(o ?? ''));
// Any table, image or SVG that sits with the question rather than in the prompt text
function stemMedia(p) {
  const m = {};
  const tab = p.table || p.stem_table || p.data_table; if (tab) m.table = tab;
  const ims = p.images || p.image || p.image_url || p.stem_image; if (ims) m.images = [].concat(ims);
  if (p.stem_svg) m.svg = p.stem_svg;
  return Object.keys(m).length ? m : null;
}
function optIndex(options, id) { const i = options.findIndex(o => String(o.id) === String(id)); return i >= 0 ? i : letters.indexOf(String(id)); }
// Convert one bank item (or one step of a multi-step item) to the app's shape.
export function fromBank(type, p = {}, extra = {}) {
  p = p || {};
  const base = { ...extra, stemMedia: stemMedia(p) };
  switch (type) {
    case 'mcq': {
      const opts = p.options || [];
      const rat = p.rationales || {};
      return { ...base, type: 'mcq', choices: opts.map(optOut), answer: optIndex(opts, p.correct), rationales: opts.map(o => rat[o.id] || null) };
    }
    case 'true_false': return { ...base, type: 'truefalse', choices: ['True', 'False'], answer: p.correct ? 0 : 1, note: p.statement_note || null };
    case 'multi_select': { const opts = p.options || []; return { ...base, type: 'multi', choices: opts.map(optOut), answer: (p.correct || []).map(id => optIndex(opts, id)) }; }
    case 'numeric': {
      const units = [p.unit, ...(p.accept_units || [])].filter(u => u != null && u !== '');
      const rel = (p.tolerance_type || 'relative') === 'relative';
      return { ...base, type: 'numeric', answer: Number(p.answer), units, unit_label: p.unit || '', require_unit: false, sig_figs: p.sig_figs || null,
        tolerance_pct: rel && p.tolerance != null ? Number(p.tolerance) * 100 : null, tolerance: !rel && p.tolerance != null ? Number(p.tolerance) : null };
    }
    case 'expression': return { ...base, type: 'expression', answer: p.canonical || (p.accepted || [])[0] || '', accept: p.accepted || [], vars: p.variables || null, test_points: p.test_points || null };
    case 'short_text': return { ...base, type: 'text', answer: (p.accepted || [])[0] || '', accept: p.accepted || [], case_sensitive: !!p.case_sensitive };
    case 'fill_blank': return { ...base, type: 'fill', template: p.template || '', blanks: p.blanks || [] };
    case 'ordering': {
      const map = new Map((p.items || []).map(x => [String(x.id), x.text]));
      const map2 = new Map((p.items || []).map(x => [String(x.id), optOut(x)]));
      return { ...base, type: 'order', items: (p.correct_order || []).map(id => map2.get(String(id)) ?? map.get(String(id))) };
    }
    case 'matching': {
      const L = new Map((p.left || []).map(x => [String(x.id), x.text])), R = new Map((p.right || []).map(x => [String(x.id), x.text]));
      const L2 = new Map((p.left || []).map(x => [String(x.id), optOut(x)])), R2 = new Map((p.right || []).map(x => [String(x.id), optOut(x)]));
      return { ...base, type: 'match', pairs: (p.pairs || []).map(([l, r]) => [L2.get(String(l)) ?? L.get(String(l)), R2.get(String(r)) ?? R.get(String(r))]) };
    }
    default: return { ...base, type: 'unknown' };
  }
}
async function fetchRemote() {
  const c = await sb();
  const [topics, units, rows] = await Promise.all([
    fetchAll(c, 'qb_topics', 'id,subject_code,code'),
    fetchAll(c, 'qb_units', 'id,subject_code,topic_id,title,sort,tier,xp_reward'),
    fetchAll(c, 'qb_items', '*', q => q.eq('status', 'published')),
  ]);
  const T = new Map(topics.map(t => [t.id, t])), U = new Map(units.map(u => [u.id, u]));
  return rows.map(r => {
    const t = T.get(r.topic_id), u = U.get(r.unit_id);
    const extra = {
      id: r.id, slug: r.slug, subject: r.subject_code, topic: t ? t.code : 'misc', unit: u ? u.id : null, unit_title: u ? u.title : null,
      unit_order: u ? u.sort : null, sort: r.sort ?? 0, stem: r.prompt || '', hint: r.hint || '', solution: r.solution || '', explanation: r.explanation || '',
      mistakes: r.common_mistakes || '', diagramData: r.diagram_data || null, difficulty: Number(r.difficulty || 2), xp: Number(r.xp || 10), svg: r.diagram_svg || null,
      components: r.component_hint ? [Number(r.component_hint)] : [], marks: Number(r.marks || 1),
    };
    if (r.item_type === 'multi_step') {
      const steps = (r.steps || []).map(st => fromBank(st.type === 'multi_step' ? 'unknown' : st.type, st.payload, { prompt: st.prompt || '', hint: st.hint || '', explanation: st.explanation || '', svg: st.diagram_svg || null }));
      return { ...extra, type: 'multistep', steps };
    }
    return fromBank(r.item_type, r.payload, extra);
  }).filter(valid);
}
async function fetchSample() {
  const r = await fetch('data/sample.json');
  return (await r.json()).items.map(normalise).filter(valid).map(i => ({ ...i, source: 'practice' }));
}

// Your imported past-paper questions (private rows), with diagram links signed for a week.
async function fetchMine() {
  const user = await currentUser(); if (!user) return [];
  const c = await sb();
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await c.from('my_items').select('id,paper_id,code,subject,topic,difficulty,marks,sort,item').order('sort').range(from, from + 999);
    if (error) throw error;
    rows.push(...data); if (data.length < 1000) break;
  }
  const items = rows.map(r => ({ ...r.item, id: r.id, paperId: r.paper_id, code: r.code, subject: r.subject, topic: r.topic || r.item.topic, difficulty: r.difficulty || r.item.difficulty || 3, marks: r.marks || r.item.marks || 1, sort: r.sort ?? r.item.sort ?? 0, source: 'import' }));
  return (await signImages(items)).filter(valid);
}
const includeOriginals = () => true;

// Load from cache first (fast, offline), then refresh from Supabase.
export async function loadItems({ onUpdate } = {}) {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE_KEY));
    if (cached?.items) { pool = cached.items; source = cached.source; loadedAt = cached.at; applyFilter(); }
  } catch { /* ignore */ }
  if (!pool.length) { pool = await fetchSample(); source = 'sample'; applyFilter(); }
  refresh().then(changed => changed && onUpdate && onUpdate()).catch(() => {});
  return items;
}
export async function refresh() {
  let mine = [], originals = [], ok = false;
  try { mine = await fetchMine(); ok = true; } catch (e) { console.info('Your papers are not reachable right now:', e.message || e); }
  if (includeOriginals()) {
    try { originals = await fetchRemote(); ok = true; } catch (e) { console.info('Practice bank not reachable:', e.message || e); }
    if (!originals.length) originals = await fetchSample();
  }
  if (!ok) return false;
  const next = [...mine, ...originals.map(i => ({ ...i, source: 'practice' }))];
  const sig = JSON.stringify(next.map(i => i.id));
  const changed = sig !== JSON.stringify(pool.map(i => i.id)) || source !== 'supabase';
  pool = next; source = 'supabase'; loadedAt = Date.now(); applyFilter();
  try { localStorage.setItem(CACHE_KEY, JSON.stringify({ items: pool, source, at: loadedAt })); } catch { /* storage full: keep in memory */ }
  return changed;
}
export function setItems(list) { pool = list; applyFilter(); }
export function clearCache() { try { localStorage.setItem(CACHE_KEY, 'null'); } catch { /* */ } }
export const contentSource = () => ({ source, loadedAt, count: pool.length, mine: pool.filter(i => i.source === 'import').length, practice: pool.filter(i => i.source !== 'import').length });
export const allItems = () => items;
export const poolItems = () => pool;
export const itemsFor = (subject, topic) => items.filter(i => i.subject === subject && (!topic || i.topic === topic || i.topic.startsWith(topic + '.')));
export const itemById = id => pool.find(i => i.id === id);

// ---------- topics and the lesson path ----------
export function topicTree(subject) {
  const syl = syllabi[subject]; if (!syl) return [];
  const all = syl.topics.slice().sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
  const parents = all.filter(t => !t.parent);
  return parents.map(p => ({ ...p, children: all.filter(t => t.parent === p.code) }));
}
export function topicTitle(subject, code) {
  const t = syllabi[subject]?.topics.find(t => t.code === code);
  return t ? t.title : code;
}

const TIER = d => (d <= 2 ? 0 : d <= 3 ? 1 : 2);
const TIER_NAMES = ['Foundations', 'Core skills', 'Exam level'];
// Lesson units for one leaf topic. Uses unit codes from the bank when present, otherwise groups by difficulty.
export function unitsFor(subject, topicCode) {
  const its = items.filter(i => i.subject === subject && i.topic === topicCode);
  if (!its.length) return [];
  const groups = new Map();
  const keyOf = it => (it.unit != null ? 'u' + it.unit : 'tier' + TIER(it.difficulty));
  for (const it of its) {
    const key = keyOf(it);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(it);
  }
  let units = [...groups.entries()].map(([key, list]) => {
    list.sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.difficulty - b.difficulty);
    const avg = list.reduce((s, i) => s + i.difficulty, 0) / list.length;
    const isTier = key.startsWith('tier');
    return {
      id: `${subject}:${topicCode}:${key}`, subject, topic: topicCode,
      title: isTier ? TIER_NAMES[+key.slice(4)] : (list[0].unit_title || 'Practice'),
      order: isTier ? +key.slice(4) : 10 + (list[0].unit_order ?? avg), difficulty: avg, items: list,
      pastPaper: list.some(i => i.source === 'import'),
    };
  });
  units.sort((a, b) => a.order - b.order || a.difficulty - b.difficulty);
  // split very large units so each path node stays bite-size (about 12 questions)
  const out = [];
  for (const u of units) {
    if (u.items.length <= 15) { out.push(u); continue; }
    const parts = Math.ceil(u.items.length / 12);
    for (let p = 0; p < parts; p++) out.push({ ...u, id: `${u.id}#${p + 1}`, title: `${u.title} ${p + 1}`, items: u.items.slice(p * 12, (p + 1) * 12) });
  }
  return out;
}

// ---------- mock blueprints ----------
export function mockComponents(subject) {
  const syl = syllabi[subject]; if (!syl) return [];
  return syl.components.filter(c => !['practical', 'planning_analysis'].includes(c.question_format));
}
// Topic codes a component examines.
export function componentTopics(subject, comp) {
  const syl = syllabi[subject];
  if (subject === '9709') {
    const parent = syl.topics.filter(t => !t.parent).sort((a, b) => a.sort - b.sort)[comp.component - 1];
    return parent ? syl.topics.filter(t => t.parent === parent.code).map(t => t.code) : [];
  }
  const want = comp.level === 'AS' || comp.component <= 3 ? ['AS'] : ['A'];
  const leafParents = syl.topics.filter(t => !t.parent && want.includes(t.level)).map(t => t.code);
  // A Level paper 4 mostly tests A Level topics
  const codes = syl.topics.filter(t => t.parent && leafParents.includes(t.parent)).map(t => t.code);
  return codes;
}
export function buildMock(subject, comp) {
  const topics = new Set(componentTopics(subject, comp));
  const pool = items.filter(i => i.subject === subject && (i.components?.includes(comp.component) || topics.has(i.topic)) && i.type !== 'order');
  const isMCQ = comp.question_format === 'mcq';
  let chosen = [];
  const target = comp.total_marks || 40;
  const shuffled = shuffle(pool.filter(i => (isMCQ ? ['mcq', 'truefalse', 'multi'].includes(i.type) : true)));
  // spread across topics: round-robin by topic
  const byTopic = new Map(); shuffled.forEach(i => { if (!byTopic.has(i.topic)) byTopic.set(i.topic, []); byTopic.get(i.topic).push(i); });
  const queues = [...byTopic.values()];
  let marks = 0;
  const markOf = i => (isMCQ ? 1 : i.type === 'multistep' ? (i.steps?.length || 2) : Math.max(1, Math.min(4, i.marks || i.difficulty)));
  while (marks < target && queues.some(q => q.length)) {
    for (const q of queues) { if (!q.length || marks >= target) continue; const it = q.shift(); chosen.push({ ...it, _marks: markOf(it) }); marks += markOf(it); }
  }
  if (!isMCQ) chosen.sort((a, b) => a.difficulty - b.difficulty);
  return { subject, component: comp.component, name: comp.name, minutes: comp.duration_min, targetMarks: target, marks, items: chosen, poolSize: pool.length };
}

export function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
