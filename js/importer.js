// Turns the user's own question paper (and mark scheme) PDFs into practice items.
// Pages are rendered on the phone, read by a vision model through the user's own OpenRouter key,
// diagrams are cropped and stored in the user's private Supabase folder, and items saved to their private rows.
import { sb, currentUser } from './supa.js';
import { parseCode } from './find.js';

const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
export const DEFAULT_MODEL = 'google/gemini-2.5-flash';
const KEY_STORE = 'alq-openrouter-key', MODEL_STORE = 'alq-openrouter-model';
export const getKey = () => localStorage.getItem(KEY_STORE) || '';
export const setKey = k => (k ? localStorage.setItem(KEY_STORE, k.trim()) : localStorage.removeItem(KEY_STORE));
export const getModel = () => localStorage.getItem(MODEL_STORE) || DEFAULT_MODEL;
export const setModel = m => (m ? localStorage.setItem(MODEL_STORE, m.trim()) : localStorage.removeItem(MODEL_STORE));

let pdfjs;
async function loadPdf(file) {
  if (!pdfjs) { pdfjs = await import(PDFJS); pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; }
  const buf = await file.arrayBuffer();
  return pdfjs.getDocument({ data: buf }).promise;
}
// Render every page to a canvas about 1400 px wide.
export async function renderPages(file, onProgress) {
  const doc = await loadPdf(file);
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const v1 = page.getViewport({ scale: 1 });
    const scale = Math.min(2.5, 1400 / v1.width);
    const vp = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    pages.push({ index: i - 1, canvas });
    onProgress && onProgress(i, doc.numPages);
  }
  return pages;
}
const toJPEG = (canvas, q = 0.82) => canvas.toDataURL('image/jpeg', q);

// ---------- calling the model ----------
async function askModel(prompt, images, { retries = 2 } = {}) {
  const key = getKey();
  if (!key) throw new Error('Add your OpenRouter key in Me → Paper import first.');
  const content = [{ type: 'text', text: prompt }, ...images.map(url => ({ type: 'image_url', image_url: { url } }))];
  for (let attempt = 0; ; attempt++) {
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', 'X-Title': 'A Level Quest' },
      body: JSON.stringify({ model: getModel(), temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'user', content }] }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = body?.error?.message || res.statusText;
      if (attempt < retries && (res.status === 429 || res.status >= 500)) { await new Promise(r => setTimeout(r, 3000 * (attempt + 1))); continue; }
      throw new Error('OpenRouter: ' + msg);
    }
    const text = body?.choices?.[0]?.message?.content || '';
    try { return parseJSON(text); } catch (e) { if (attempt < retries) continue; throw new Error('The model did not return readable data. Try again or pick another model.'); }
  }
}
export function parseJSON(text) {
  const t = String(text).replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  return JSON.parse(t.slice(a, b + 1));
}

const QP_PROMPT = (subjectName, topics, startPage, prevQ) => `You are digitising pages ${startPage + 1}+ of a Cambridge International A Level ${subjectName} question paper for the student's own revision app.
Return ONLY JSON in this shape:
{"questions":[{"q":1,"continues":false,"intro":"","intro_figures":[],"options":[],"marks":1,"topic":"","difficulty":3,
  "parts":[{"part":"a","sub":"","text":"","figures":[],"marks":2,"answer_kind":"numeric","unit":"","options":[]}]}]}
Rules:
- Copy question text exactly as printed. Use Markdown. Write all maths, symbols, units with powers and chemical formulae in LaTeX inside $...$ (e.g. $3.0\\times10^{8}\\,\\mathrm{m\\,s^{-1}}$, $\\mathrm{H_2SO_4}$). Tables as Markdown tables.
- Ignore the cover page, instructions, blank pages, "DO NOT WRITE IN THIS MARGIN", answer lines/dots, page numbers, barcodes and copyright notices.
- Diagrams, graphs, circuit drawings, structures and images: do NOT describe them; give their bounding box instead as {"page":P,"box":[x0,y0,x1,y1]} where P is the image index in this request (0-based) and coordinates are integers 0-1000 relative to that page's width and height. Make the box tight but include labels.
- Multiple choice: put the four options in "options" as {"label":"A","text":"..."}; if an option is a picture or the options are a table, also give "page" and "box" for that option, or put the whole options table as one Markdown table in "intro" and set each option text to its row.
- Structured questions: put the shared stem in "intro" (with "intro_figures") and each part/sub-part in "parts" with its own "text", "figures" and "marks" (from the [n] marks).
- answer_kind: "numeric" when the part asks for a single calculated value, "mcq", "text" for a short word/phrase, "explain" for descriptions/explanations, "draw" for drawing/plotting/labelling. unit: the unit printed on the answer line (e.g. "m s^-1"), or "".
- topic: the best matching syllabus topic code from this list; difficulty 1 (easy recall) to 5 (hardest multi-step).
${prevQ ? `- The previous page ended inside question ${prevQ}. If these pages begin by continuing it, output that question again with "q":${prevQ} and "continues":true, containing only the new parts.` : ''}
Topics: ${topics}`;

const MS_PROMPT = (subjectName, startPage) => `These are pages ${startPage + 1}+ of the mark scheme for a Cambridge International A Level ${subjectName} paper. Return ONLY JSON:
{"answers":[{"q":1,"part":"a","sub":"","mcq":"","answer":"","final_value":null,"unit":"","marks":0}]}
Rules: one entry per question part. For multiple choice keys, set "mcq" to the letter. "answer": the marking points as a short Markdown list, copied faithfully, with maths in LaTeX $...$. "final_value": the final numeric answer as a plain number when the part's answer is a single value, else null. "unit": its unit. Skip the generic marking notes.`;

// ---------- cropping & storage ----------
function crop(pageCanvas, box, pad = 10) {
  let [x0, y0, x1, y1] = box.map(Number);
  if (![x0, y0, x1, y1].every(isFinite) || x1 <= x0 || y1 <= y0) return null;
  const W = pageCanvas.width, H = pageCanvas.height;
  const sx = Math.max(0, x0 / 1000 * W - pad), sy = Math.max(0, y0 / 1000 * H - pad);
  const sw = Math.min(W - sx, (x1 - x0) / 1000 * W + pad * 2), sh = Math.min(H - sy, (y1 - y0) / 1000 * H + pad * 2);
  if (sw < 12 || sh < 12) return null;
  const c = document.createElement('canvas'); c.width = Math.round(sw); c.height = Math.round(sh);
  c.getContext('2d').drawImage(pageCanvas, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return c;
}
const toBlob = (c, type = 'image/png') => new Promise(r => c.toBlob(r, type, 0.9));
async function upload(path, blob, contentType) {
  const c = await sb();
  const { error } = await c.storage.from('papers').upload(path, blob, { upsert: true, contentType });
  if (error) throw error;
  return 'sb:' + path;
}
const slug = s => String(s).replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');

// ---------- the whole pipeline ----------
export function canonicalCode(meta) {
  const sess = { s: 'M/J', w: 'O/N', m: 'F/M' }[meta.session] || '?';
  return `${meta.subject}/${meta.component}${meta.variant ?? ''}/${sess}/${String(meta.year).slice(-2)}`;
}
export function metaFromName(name) {
  const p = parseCode(String(name).replace(/\.pdf$/i, ''));
  const r = p.readings.find(x => x.year && x.paper) || p.readings[0] || {};
  return { subject: p.subject, session: p.session, year: r.year || null, component: r.paper?.component || null, variant: r.paper?.variant ?? null };
}

// Swappable for tests.
export const _deps = { renderPages: (...a) => renderPages(...a), askModel: (...a) => askModel(...a), upload: (...a) => upload(...a), crop: (...a) => crop(...a), toBlob: (...a) => toBlob(...a), toJPEG: (...a) => toJPEG(...a), currentUser: () => currentUser() };
export async function extractPaper({ qpFile, msFile, meta, subjectName, topics, onStatus }) {
  const say = onStatus || (() => {});
  const user = await _deps.currentUser();
  if (!user) throw new Error('Sign in first: imported papers are saved to your account.');
  const code = canonicalCode(meta);
  const folder = `${user.id}/${slug(code)}`;
  say('Reading the question paper…');
  const pages = await _deps.renderPages(qpFile, (i, n) => say(`Reading page ${i} of ${n}…`));
  const topicList = topics.map(t => `${t.code} ${t.title}`).join('; ');
  const questions = [];
  const BATCH = 3;
  for (let s = 0; s < pages.length; s += BATCH) {
    const batch = pages.slice(s, s + BATCH);
    say(`Finding questions on pages ${s + 1}–${s + batch.length} of ${pages.length}…`);
    const prevQ = questions.length ? questions[questions.length - 1].q : null;
    const out = await _deps.askModel(QP_PROMPT(subjectName, topicList, s, prevQ), batch.map(p => _deps.toJPEG(p.canvas)));
    for (const q of out.questions || []) {
      const fix = f => ({ ...f, canvas: batch[Math.max(0, Math.min(batch.length - 1, Number(f.page) || 0))]?.canvas });
      q.intro_figures = (q.intro_figures || []).map(fix);
      (q.options || []).forEach(o => { if (o.box) Object.assign(o, fix(o)); });
      (q.parts || []).forEach(p => { p.figures = (p.figures || []).map(fix); (p.options || []).forEach(o => { if (o.box) Object.assign(o, fix(o)); }); });
      const last = questions[questions.length - 1];
      if (last && Number(q.q) === Number(last.q)) {
        // continuation: merge parts and any extra intro
        if (q.intro && !(q.parts || []).length && !(last.parts || []).length) last.intro = (last.intro || '') + '\n' + q.intro;
        last.intro_figures.push(...q.intro_figures);
        last.parts = [...(last.parts || []), ...(q.parts || [])];
        last.options = (last.options || []).length ? last.options : q.options || [];
      } else questions.push({ ...q, q: Number(q.q), parts: q.parts || [], options: q.options || [] });
    }
  }

  // mark scheme
  let answers = [];
  if (msFile) {
    say('Reading the mark scheme…');
    const ms = await _deps.renderPages(msFile, (i, n) => say(`Reading mark scheme page ${i} of ${n}…`));
    for (let s = 0; s < ms.length; s += 4) {
      const batch = ms.slice(s, s + 4);
      say(`Matching answers on mark scheme pages ${s + 1}–${s + batch.length}…`);
      const out = await _deps.askModel(MS_PROMPT(subjectName, s), batch.map(p => _deps.toJPEG(p.canvas, 0.75)));
      answers.push(...(out.answers || []));
    }
  }
  const norm = v => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const findAns = (q, part = '', sub = '') => answers.find(a => Number(a.q) === q && norm(a.part) === norm(part) && norm(a.sub) === norm(sub))
    || (!part ? answers.find(a => Number(a.q) === q) : null);

  // crop figures and build items
  say('Cutting out diagrams…');
  let figNo = 0;
  const figRef = async f => {
    const c = f.canvas && f.box && _deps.crop(f.canvas, f.box);
    if (!c) return null;
    return _deps.upload(`${folder}/fig${++figNo}.png`, await _deps.toBlob(c), 'image/png');
  };
  const items = [];
  let sort = 0;
  for (const q of questions) {
    const introImgs = (await Promise.all((q.intro_figures || []).map(figRef))).filter(Boolean);
    const base = { subject: meta.subject, source: 'import', paperCode: code, components: [meta.component] };
    const hasParts = (q.parts || []).length > 0;
    const qOptions = (q.options || []).length ? q.options : hasParts ? [] : [];
    if (!hasParts || qOptions.length) {
      const a = findAns(q.q);
      const it = await buildItem({ ...base, q: q.q, part: '', sub: '', text: q.intro, imgs: introImgs, context: null, options: qOptions, marks: q.marks || 1,
        kind: qOptions.length ? 'mcq' : 'explain', unit: '', topic: q.topic, difficulty: q.difficulty, ans: a, sort: sort++, figRef });
      items.push(it);
      continue;
    }
    for (const p of q.parts) {
      const imgs = (await Promise.all((p.figures || []).map(figRef))).filter(Boolean);
      const a = findAns(q.q, p.part, p.sub);
      items.push(await buildItem({ ...base, q: q.q, part: p.part || '', sub: p.sub || '', text: p.text, imgs, context: q.intro ? { text: q.intro, images: introImgs } : (introImgs.length ? { images: introImgs } : null),
        options: p.options || [], marks: p.marks || 1, kind: p.answer_kind, unit: p.unit, topic: p.topic || q.topic, difficulty: p.difficulty || q.difficulty, ans: a, sort: sort++, figRef }));
    }
  }
  // keep the PDFs in the user's own folder so the original page is always one tap away
  say('Saving your PDFs…');
  const pdfPath = await _deps.upload(`${folder}/qp.pdf`, qpFile, 'application/pdf').catch(() => null);
  const msPath = msFile ? await _deps.upload(`${folder}/ms.pdf`, msFile, 'application/pdf').catch(() => null) : null;
  return { code, meta, items, pdfPath, msPath, answersFound: answers.length };
}

async function buildItem(o) {
  const label = `Q${o.q}${o.part ? `(${o.part})` : ''}${o.sub ? `(${o.sub})` : ''}`;
  const it = {
    id: null, code: `${label} ${o.paperCode}`, label, q: o.q, part: o.part, sub: o.sub, subject: o.subject, topic: o.topic || 'misc',
    difficulty: Math.max(1, Math.min(5, Number(o.difficulty) || 3)), marks: Number(o.marks) || 1, sort: o.sort, components: o.components,
    stem: o.text || '', stemMedia: o.imgs.length ? { images: o.imgs } : null, context: o.context, source: 'import', paperCode: o.paperCode,
    hint: '', explanation: '', solution: '',
  };
  it.xp = 10 + 5 * (it.difficulty - 1);
  const a = o.ans;
  if (o.options && o.options.length) {
    const choices = [];
    for (const op of o.options) {
      const img = op.box && op.canvas ? await o.figRef(op) : null;
      choices.push(img ? { text: op.text && !/^\s*$/.test(op.text) && op.text.length < 200 ? op.text : '', image: img } : (op.text || op.label || ''));
    }
    const labels = o.options.map(op => String(op.label || '').toUpperCase());
    it.type = 'mcq'; it.choices = choices; it.labels = labels; it.keepOrder = true;
    const letter = a?.mcq ? String(a.mcq).trim().toUpperCase()[0] : null;
    it.answer = letter ? Math.max(0, labels.indexOf(letter) >= 0 ? labels.indexOf(letter) : 'ABCDEFGH'.indexOf(letter)) : null;
    if (it.answer == null) it.needsAnswer = true;
    if (a?.answer && !/^[A-D]$/i.test(a.answer.trim())) it.solution = a.answer;
    return it;
  }
  const fv = a && a.final_value != null && a.final_value !== '' ? Number(a.final_value) : NaN;
  if ((o.kind === 'numeric' || isFinite(fv)) && isFinite(fv)) {
    it.type = 'numeric'; it.answer = fv; it.tolerance_pct = 2; it.require_unit = false;
    const u = a.unit || o.unit || ''; it.units = u ? [u] : []; it.unit_label = u;
    it.solution = a.answer || '';
    return it;
  }
  it.type = 'selfmark';
  it.markscheme = a?.answer || '';
  if (!a) it.needsAnswer = true;
  return it;
}

// ---------- saving & loading ----------
export async function savePaper(result, editedItems) {
  const c = await sb();
  const m = result.meta;
  const { data: paper, error } = await c.from('my_papers').upsert({
    code: result.code, subject: m.subject, session: m.session, year: m.year, component: m.component, variant: m.variant,
    title: result.code, pdf_path: result.pdfPath, ms_path: result.msPath, status: editedItems.some(i => i.needsAnswer) ? 'check' : 'ready',
    question_count: editedItems.length, total_marks: editedItems.reduce((s, i) => s + (i.marks || 0), 0),
  }, { onConflict: 'user_id,code' }).select().single();
  if (error) throw error;
  await c.from('my_items').delete().eq('paper_id', paper.id); // re-import replaces the paper's items
  const rows = editedItems.map(it => ({ paper_id: paper.id, code: it.code, subject: it.subject, topic: it.topic, difficulty: it.difficulty, marks: it.marks, qno: it.q, part: [it.part, it.sub].filter(Boolean).join('.'), sort: it.sort, item: it }));
  for (let i = 0; i < rows.length; i += 200) { const { error: e2 } = await c.from('my_items').insert(rows.slice(i, i + 200)); if (e2) throw e2; }
  return paper;
}
export async function listPapers() {
  const c = await sb();
  const { data, error } = await c.from('my_papers').select('*').order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}
export async function deletePaper(p) {
  const c = await sb();
  const user = await currentUser();
  const folder = `${user.id}/${slug(p.code)}`;
  const { data: files } = await c.storage.from('papers').list(folder, { limit: 1000 });
  if (files?.length) await c.storage.from('papers').remove(files.map(f => `${folder}/${f.name}`));
  const { error } = await c.from('my_papers').delete().eq('id', p.id);
  if (error) throw error;
}
// Replace every "sb:path" in the items with a signed URL that lasts a week.
export async function signImages(items) {
  const paths = new Set();
  const walk = v => { if (typeof v === 'string') { if (v.startsWith('sb:')) paths.add(v.slice(3)); } else if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') Object.values(v).forEach(walk); };
  walk(items);
  if (!paths.size) return items;
  const c = await sb();
  const list = [...paths], map = new Map();
  for (let i = 0; i < list.length; i += 500) {
    const { data, error } = await c.storage.from('papers').createSignedUrls(list.slice(i, i + 500), 7 * 86400);
    if (error) throw error;
    data.forEach(d => d.signedUrl && map.set(d.path, d.signedUrl));
  }
  const sub = v => (typeof v === 'string' ? (v.startsWith('sb:') ? map.get(v.slice(3)) || v : v) : Array.isArray(v) ? v.map(sub) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x)])) : v);
  return sub(items);
}
export async function signedPdf(path) {
  if (!path) return null;
  const c = await sb();
  const { data } = await c.storage.from('papers').createSignedUrl(path.replace(/^sb:/, ''), 3600);
  return data?.signedUrl || null;
}

// ---------- bulk import ----------
// Pair question papers with their mark schemes using the file names (e.g. 9702_s23_qp_12.pdf + 9702_s23_ms_12.pdf).
export function pairFiles(files) {
  const papers = new Map(), problems = [];
  for (const f of files) {
    const name = String(f.name || '');
    const lower = name.toLowerCase();
    const kind = /(^|[_\-\s.])ms([_\-\s.]|$)|mark ?scheme/.test(lower) ? 'ms' : /(^|[_\-\s.])qp([_\-\s.]|$)|question ?paper/.test(lower) ? 'qp' : 'qp';
    const m = metaFromName(name.replace(/(^|[_\-\s.])(qp|ms)(?=[_\-\s.]|$)/i, '$1'));
    if (!m.subject || !m.session || !m.year || !m.component) { problems.push({ name, reason: 'The file name needs a code like 9702_s23_qp_12.pdf' }); continue; }
    const code = canonicalCode(m);
    const entry = papers.get(code) || { code, meta: m, qp: null, ms: null };
    if (entry[kind]) problems.push({ name, reason: `Another ${kind === 'qp' ? 'question paper' : 'mark scheme'} has the same code ${code}` });
    else entry[kind] = f;
    papers.set(code, entry);
  }
  for (const e of papers.values()) if (!e.qp) problems.push({ name: e.ms?.name || e.code, reason: 'Mark scheme without its question paper' });
  const jobs = [...papers.values()].filter(e => e.qp).sort((a, b) => a.code.localeCompare(b.code));
  return { jobs, problems };
}

// Reopen a saved paper so its questions can be checked and corrected.
export async function loadPaperForReview(paper) {
  const c = await sb();
  const { data, error } = await c.from('my_items').select('item,sort').eq('paper_id', paper.id).order('sort');
  if (error) throw error;
  return {
    code: paper.code, items: data.map(r => r.item), pdfPath: paper.pdf_path, msPath: paper.ms_path, answersFound: null,
    meta: { subject: paper.subject, session: paper.session, year: paper.year, component: paper.component, variant: paper.variant },
  };
}
