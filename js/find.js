// Find a past-paper question by its code (e.g. "Q1 9702/mj/11", "9702_s11_qp_11 Q1", "9702/11/M/J/11 Q3b").
import { sb } from './supa.js';

const SESS = { mj: 's', may: 's', june: 's', summer: 's', s: 's', on: 'w', oct: 'w', nov: 'w', november: 'w', october: 'w', winter: 'w', w: 'w', fm: 'm', feb: 'm', march: 'm', m: 'm' };
const SESS_NAME = { s: 'May/June', w: 'Oct/Nov', m: 'Feb/March' };
export const sessionName = s => SESS_NAME[normSession(s)] || s || '';

export function normSession(v) {
  const s = String(v || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!s) return null;
  if (SESS[s]) return SESS[s];
  if (/^(mj|may|jun|sum)/.test(s)) return 's';
  if (/^(on|oct|nov|win)/.test(s)) return 'w';
  if (/^(fm|feb|mar)/.test(s)) return 'm';
  return null;
}

// Returns { subject, session, q, part, options: [{year, component, variant}] } where options lists the readings of ambiguous numbers.
export function parseCode(input) {
  let s = ' ' + String(input || '').toLowerCase() + ' ';
  s = s.replace(/m\s*\/\s*j/g, ' mj ').replace(/o\s*\/\s*n/g, ' on ').replace(/f\s*\/\s*m/g, ' fm ');
  const out = { subject: null, session: null, q: null, part: null, year: null, paper: null, nums: [] };
  // question number: "q1", "q 1", "q1b", "q1(b)", "question 3"
  s = s.replace(/(?:^|[^a-z])(?:q|question|qn|qs)\s*\.?\s*(\d{1,2})\s*(?:\(?\s*([a-h]|i{1,3}|iv|v)\s*\)?)?(?=[^a-z0-9]|$)/g, (m, n, part) => { out.q = +n; if (part) out.part = part; return ' '; });
  const toks = s.split(/[\s/_\-.,:;|]+/).filter(Boolean);
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    let m;
    if (/^970[129]$/.test(t)) { out.subject = t; continue; }
    if (t === 'qp' || t === 'ms' || t === 'paper' || t === 'variant') continue;
    if ((m = t.match(/^([msw])(\d{2})$/))) { out.session = m[1]; out.year = 2000 + +m[2]; continue; }
    if ((m = t.match(/^(?:p|paper)(\d)(\d)?$/))) { out.paper = { component: +m[1], variant: m[2] ? +m[2] : null }; continue; }
    if ((m = t.match(/^(20\d{2})$/))) { out.year = +m[1]; continue; }
    if (normSession(t) && !/\d/.test(t) && (t.length > 1 || ['s', 'w', 'm'].includes(t))) { out.session = normSession(t); continue; }
    if (/^\d{2}$/.test(t)) { out.nums.push(+t); continue; }
    if (/^\d$/.test(t) && !out.paper) { out.paper = { component: +t, variant: null }; continue; }
  }
  // turn loose two-digit numbers into readings
  const readings = [];
  const asPaper = n => (n >= 10 && n <= 69 && n % 10 >= 1 && n % 10 <= 3 ? { component: Math.floor(n / 10), variant: n % 10 } : null);
  const nums = out.nums;
  if (!nums.length) readings.push({ year: out.year, paper: out.paper });
  else if (nums.length === 1) {
    const n = nums[0];
    if (out.year && asPaper(n)) readings.push({ year: out.year, paper: asPaper(n) });
    else if (out.paper) readings.push({ year: 2000 + n, paper: out.paper });
    else { if (asPaper(n)) readings.push({ year: null, paper: asPaper(n) }); readings.push({ year: 2000 + n, paper: null }); }
  } else {
    // official style: subject/paper/session/year, so the first is the paper and the last the year
    const [a, b] = [nums[0], nums[nums.length - 1]];
    if (asPaper(a)) readings.push({ year: out.year || 2000 + b, paper: asPaper(a) });
    if (asPaper(b)) readings.push({ year: out.year || 2000 + a, paper: asPaper(b) });
  }
  return { subject: out.subject, session: out.session, q: out.q, part: out.part, readings };
}

let paperCache = {};
async function papersFor(subject) {
  if (paperCache[subject]) return paperCache[subject];
  const c = await sb();
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await c.from('qb_papers').select('id,subject_code,component,variant,session,year,paper_code,qp_url,ms_url,question_count,total_marks').eq('subject_code', subject).range(from, from + 999);
    if (error) throw error;
    rows.push(...data); if (data.length < 1000) break;
  }
  return (paperCache[subject] = rows.map(p => {
    // fall back to the paper code (e.g. 9702_s11_qp_11) when a field is empty
    const m = String(p.paper_code || '').match(/_([msw])(\d{2})_[a-z]+_(\d)(\d)?/i);
    return { ...p, sess: normSession(p.session) || (m && m[1].toLowerCase()), year: p.year || (m && 2000 + +m[2]), component: p.component || (m && +m[3]), variant: p.variant || (m && m[4] ? +m[4] : null) };
  }));
}

export async function findPapers(parsed) {
  if (!parsed.subject) return { error: 'Add the subject code: 9701, 9702 or 9709.' };
  const papers = await papersFor(parsed.subject);
  if (!papers.length) return { papers: [], empty: true };
  const hits = papers.filter(p => (!parsed.session || p.sess === parsed.session) && parsed.readings.some(r =>
    (!r.year || p.year === r.year) && (!r.paper || (p.component === r.paper.component && (r.paper.variant == null || p.variant === r.paper.variant)))));
  hits.sort((a, b) => b.year - a.year || a.component - b.component || (a.variant || 0) - (b.variant || 0));
  return { papers: hits };
}

export async function questionsFor(paperId) {
  const c = await sb();
  const { data, error } = await c.from('qb_past_questions').select('id,question_no,part,marks,page,topic_id,difficulty,descriptor,question_type,qb_topics(code,title)').eq('paper_id', paperId);
  if (error) {
    // the embedded topic may not be available; retry without it
    const r2 = await c.from('qb_past_questions').select('id,question_no,part,marks,page,topic_id,difficulty,descriptor,question_type').eq('paper_id', paperId);
    if (r2.error) throw r2.error; return r2.data;
  }
  return data;
}
export const qNum = q => parseInt(String(q.question_no).replace(/\D.*$/, ''), 10);
export function paperLabel(p) { return `${p.subject_code}/${p.component}${p.variant ?? ''} · ${sessionName(p.sess)} ${p.year}`; }

// ---------- exam coverage: how often each topic comes up in the past-paper index ----------
// Reads only codes, marks and years (no question text) and keeps a copy on the phone for a day.
const COV_KEY = 'alq-coverage-v1';
let covMem = {};
export function coverageCached(subject) {
  if (covMem[subject]) return covMem[subject];
  try { const all = JSON.parse(localStorage.getItem(COV_KEY)) || {}; if (all[subject]) return (covMem[subject] = all[subject]); } catch { /* */ }
  return null;
}
export async function coverage(subject, { force } = {}) {
  const have = coverageCached(subject);
  if (have && !force && Date.now() - have.at < 86400000) return have;
  const c = await sb();
  const topics = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await c.from('qb_topics').select('id,code').eq('subject_code', subject).range(from, from + 999);
    if (error) throw error; topics.push(...data); if (data.length < 1000) break;
  }
  const T = new Map(topics.map(t => [t.id, t.code]));
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await c.from('qb_past_questions').select('topic_id,marks,year,paper_id').eq('subject_code', subject).order('id').range(from, from + 999);
    if (error) throw error; rows.push(...data); if (data.length < 1000) break;
  }
  const by = {};
  let totalMarks = 0;
  const papers = new Set(), years = new Set();
  for (const r of rows) {
    const code = T.get(r.topic_id); if (!code) continue;
    const m = Number(r.marks) || 0; totalMarks += m;
    const t = (by[code] ||= { n: 0, marks: 0, papers: [], last: 0 });
    t.n++; t.marks += m; if (r.year > t.last) t.last = r.year;
    if (!t.papers.includes(r.paper_id)) t.papers.push(r.paper_id);
    papers.add(r.paper_id); if (r.year) years.add(r.year);
  }
  Object.values(by).forEach(t => { t.paperCount = t.papers.length; delete t.papers; });
  const yrs = [...years].sort();
  const out = { at: Date.now(), rows: rows.length, totalMarks, paperCount: papers.size, from: yrs[0], to: yrs[yrs.length - 1], by };
  covMem[subject] = out;
  try { const all = JSON.parse(localStorage.getItem(COV_KEY)) || {}; all[subject] = out; localStorage.setItem(COV_KEY, JSON.stringify(all)); } catch { /* */ }
  return out;
}
// Coverage for a topic code, including its sub-topics (e.g. "9" sums 9.1, 9.2 …).
export function topicCoverage(cov, code) {
  if (!cov) return null;
  let n = 0, marks = 0, last = 0, paperCount = 0;
  for (const [k, t] of Object.entries(cov.by)) if (k === code || k.startsWith(code + '.')) { n += t.n; marks += t.marks; last = Math.max(last, t.last); paperCount = Math.max(paperCount, t.paperCount); }
  return { n, marks, last, share: cov.totalMarks ? marks / cov.totalMarks : 0, paperCount, ofPapers: cov.paperCount };
}
