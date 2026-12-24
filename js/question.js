// Renders one question with its answer controls, and checks it.
import { md, mdInline, esc, safeSVG, rich, isMedia, imgHTML, tableHTML } from './render.js';
import { check } from './marking.js';
import { shuffle } from './data.js';

export const TYPE_LABEL = {
  mcq: 'Select the correct answer', truefalse: 'True or false?', multi: 'Select all that apply', numeric: 'Calculate',
  expression: 'Type the expression', text: 'Type your answer', fill: 'Fill in the blanks', selfmark: 'Answer, then check the mark scheme', order: 'Put these in order', match: 'Tap the matching pairs', multistep: 'Work it through step by step',
};

export function exprToTeX(s) {
  let t = String(s ?? '');
  for (let k = 0; k < 4; k++) t = t.replace(/\^\(([^()]*)\)/g, '^{$1}');
  t = t.replace(/\^(-?[\w.]+)/g, '^{$1}').replace(/sqrt\(([^()]*)\)/g, '\\sqrt{$1}').replace(/\*/g, ' \\cdot ')
    .replace(/\bpi\b/g, '\\pi ').replace(/\b(sin|cos|tan|ln|log|exp)\b/g, '\\$1 ');
  return t;
}

// Past-paper questions show their code; Claude-written ones say so plainly.
export function itemTag(item) {
  if (item.source === 'import') return `<span class="pill code">📄 ${esc(item.code || 'Past paper')}${item.marks ? ` · ${item.marks} mark${item.marks > 1 ? 's' : ''}` : ''}</span>`;
  return '<span class="pill practice">✏️ Practice question · not from a past paper</span>';
}
export function answerHTML(item) {
  switch (item.type) {
    case 'mcq': case 'truefalse': return rich(item.choices[item.answer], true);
    case 'multi': return item.answer.map(i => rich(item.choices[i], true)).join('; ');
    case 'numeric': return esc(fmtNum(item.answer)) + (item.units?.length ? ' ' + unitTeX([].concat(item.units)[0]) : '');
    case 'selfmark': return item.markscheme ? md(item.markscheme) : '<span class="muted">No mark scheme linked yet.</span>';
    case 'fill': return (item.blanks || []).map(b => `(${b.id}) ${esc((b.accepted || [])[0] || '')}`).join(' · ');
    case 'expression': return md('$' + exprToTeX(item.answer) + '$').replace(/<\/?p>/g, '');
    case 'text': return esc(item.answer);
    case 'order': return item.items.map((x, i) => `${i + 1}. ${rich(x, true)}`).join('<br>');
    case 'match': return item.pairs.map(p => `${rich(p[0], true)} → ${rich(p[1], true)}`).join('<br>');
    default: return '';
  }
}
// "m s^-1" -> m s⁻¹ style via KaTeX
export function unitTeX(u) {
  if (!u) return '';
  const t = String(u).replace(/\^\(?(-?\d+)\)?/g, '^{$1}').replace(/(\w)(-\d)\b/g, '$1^{$2}').replace(/ /g, '\\,');
  return md('$\\mathrm{' + t + '}$').replace(/<\/?p>/g, '');
}
function fmtNum(n) { n = Number(n); if (!isFinite(n)) return String(n); const a = Math.abs(n); return a !== 0 && (a < 1e-3 || a >= 1e6) ? n.toExponential(3).replace(/\.?0+e/, 'e') : String(+n.toPrecision(6)); }

// Build the answer UI for a single (non multistep) question part. Returns { el, response(), ready(), lock(result) }
function partUI(part, onChange) {
  const el = document.createElement('div');
  let resp = null;
  const changed = () => onChange && onChange();
  const t = part.type;

  if (t === 'mcq' || t === 'truefalse' || t === 'multi') {
    const order = t === 'truefalse' || part.keepOrder ? part.choices.map((_, i) => i) : shuffle(part.choices.map((_, i) => i));
    resp = t === 'multi' ? new Set() : null;
    el.className = 'choices' + (part.choices.some(isMedia) ? ' media' : '');
    order.forEach((ci, k) => {
      const b = document.createElement('button');
      b.className = 'choice'; b.dataset.ci = ci;
      b.innerHTML = `<span class="k">${t === 'truefalse' ? k + 1 : (part.labels && part.labels[ci]) || 'ABCDEFGH'[k]}</span><span class="ct">${rich(part.choices[ci], true)}</span>`;
      b.onclick = () => {
        if (t === 'multi') { resp.has(ci) ? resp.delete(ci) : resp.add(ci); b.classList.toggle('sel'); }
        else { resp = ci; el.querySelectorAll('.choice').forEach(x => x.classList.toggle('sel', x === b)); }
        changed();
      };
      el.appendChild(b);
    });
    el._key = e => { let n = +e.key; if (!n) n = 'abcdefgh'.indexOf(String(e.key).toLowerCase()) + 1; if (n >= 1 && n <= order.length) el.children[n - 1].click(); };
    return {
      el, ready: () => (t === 'multi' ? resp.size > 0 : resp !== null), response: () => (t === 'multi' ? [...resp] : resp),
      lock(res) {
        el.querySelectorAll('.choice').forEach(b => {
          b.disabled = true; const ci = +b.dataset.ci;
          const isAns = t === 'multi' ? part.answer.includes(ci) : ci === Number(part.answer);
          const picked = t === 'multi' ? resp.has(ci) : ci === resp;
          if (res && isAns) b.classList.add('right'); else if (res && picked) b.classList.add('wrong');
        });
      },
    };
  }

  if (t === 'numeric') {
    const units = part.units ? [].concat(part.units) : [];
    const needUnit = units.length > 0 && part.require_unit !== false;
    el.innerHTML = `<div class="inputs"><input class="field v" inputmode="decimal" autocomplete="off" placeholder="Answer"> ${needUnit ? '<input class="field unit" autocomplete="off" autocapitalize="off" placeholder="Unit">' : ''}</div>
      <div class="keys"><button class="key" data-k="e">×10ⁿ</button><button class="key" data-k="-">−</button>${needUnit ? '' : (units.length ? `<span class="unitsfx">${unitTeX(units[0])}</span>` : '')}</div>`;
    const v = el.querySelector('.v'), u = el.querySelector('.unit');
    el.querySelectorAll('.key').forEach(k => (k.onclick = () => { v.value += k.dataset.k; v.focus(); changed(); }));
    [v, u].forEach(x => x && (x.oninput = changed));
    return {
      el, ready: () => v.value.trim() !== '' && (!needUnit || u.value.trim() !== ''),
      response: () => ({ value: v.value, unit: u ? u.value : '' }), focus: () => v.focus(),
      lock() { v.disabled = true; if (u) u.disabled = true; },
    };
  }

  if (t === 'expression' || t === 'text') {
    el.innerHTML = `<div class="inputs"><input class="field v" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${t === 'expression' ? 'e.g. 3x^2 - 2x' : 'Your answer'}"></div>
      ${t === 'expression' ? `<div class="preview"></div><div class="keys">${['x', '^', '(', ')', '/', 'sqrt(', 'pi', 'e^(', 'ln('].map(k => `<button class="key" data-k="${k}">${k === 'sqrt(' ? '√' : k === 'pi' ? 'π' : k}</button>`).join('')}</div>` : ''}`;
    const v = el.querySelector('.v'), pv = el.querySelector('.preview');
    const upd = () => { if (pv) pv.innerHTML = v.value ? md('$' + exprToTeX(v.value) + '$').replace(/<\/?p>/g, '') : '<span class="muted small">Preview</span>'; changed(); };
    v.oninput = upd; upd();
    el.querySelectorAll('.key').forEach(k => (k.onclick = () => { v.value += k.dataset.k; v.focus(); upd(); }));
    return { el, ready: () => v.value.trim() !== '', response: () => v.value, focus: () => v.focus(), lock() { v.disabled = true; } };
  }

  if (t === 'order') {
    const chosen = [];
    const order = shuffle(part.items.map((_, i) => i));
    el.innerHTML = '<div class="answer-line"></div><div class="bank"></div>';
    const line = el.querySelector('.answer-line'), bank = el.querySelector('.bank');
    const draw = () => {
      line.innerHTML = ''; chosen.forEach((ii, pos) => {
        const b = document.createElement('button'); b.className = 'tile'; b.innerHTML = `<span class="n">${pos + 1}</span>${rich(part.items[ii], true)}`;
        b.onclick = () => { if (el._locked) return; chosen.splice(pos, 1); draw(); changed(); }; line.appendChild(b);
      });
      bank.querySelectorAll('.tile').forEach(b => b.classList.toggle('used', chosen.includes(+b.dataset.i)));
    };
    order.forEach(ii => { const b = document.createElement('button'); b.className = 'tile'; b.dataset.i = ii; b.innerHTML = rich(part.items[ii], true); b.onclick = () => { if (el._locked || chosen.includes(ii)) return; chosen.push(ii); draw(); changed(); }; bank.appendChild(b); });
    return { el, ready: () => chosen.length === part.items.length, response: () => chosen.slice(), lock() { el._locked = true; } };
  }

  if (t === 'match') {
    const n = part.pairs.length;
    const rights = shuffle(part.pairs.map((_, i) => i));
    const map = new Array(n).fill(null); // map[left] = right
    let selL = null, selR = null;
    el.className = 'match';
    const lefts = part.pairs.map((p, i) => { const b = document.createElement('button'); b.className = 'tile'; b.innerHTML = rich(p[0], true); b.dataset.l = i; return b; });
    const rbtns = rights.map(ri => { const b = document.createElement('button'); b.className = 'tile'; b.innerHTML = rich(part.pairs[ri][1], true); b.dataset.r = ri; return b; });
    for (let k = 0; k < n; k++) { el.appendChild(lefts[k]); el.appendChild(rbtns[k]); }
    const paint = () => {
      const pairIndex = new Map(); let c = 0; map.forEach((r, l) => { if (r !== null) pairIndex.set(l, c++); });
      lefts.forEach((b, l) => { b.className = 'tile' + (l === selL ? ' sel' : '') + (map[l] !== null ? ' done p' + pairIndex.get(l) : ''); });
      rbtns.forEach(b => { const r = +b.dataset.r; const l = map.indexOf(r); b.className = 'tile' + (r === selR ? ' sel' : '') + (l >= 0 ? ' done p' + pairIndex.get(l) : ''); });
    };
    const tryPair = () => { if (selL !== null && selR !== null) { const prev = map.indexOf(selR); if (prev >= 0) map[prev] = null; map[selL] = selR; selL = selR = null; changed(); } paint(); };
    lefts.forEach(b => (b.onclick = () => { if (el._locked) return; const l = +b.dataset.l; if (map[l] !== null && selR === null) { map[l] = null; selL = null; changed(); paint(); return; } selL = l; tryPair(); }));
    rbtns.forEach(b => (b.onclick = () => { if (el._locked) return; selR = +b.dataset.r; tryPair(); }));
    return { el, ready: () => map.every(x => x !== null), response: () => map.slice(), lock() { el._locked = true; } };
  }
  if (t === 'fill') {
    const marks = [];
    let tpl = String(part.template || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, id) => { marks.push(id); return `FILLBLANK${id}END`; });
    let html = md(tpl).replace(/FILLBLANK(\w+)END/g, (_, id) => `<input class="blank" data-b="${esc(id)}" autocomplete="off" autocapitalize="off" spellcheck="false" size="9">`);
    el.innerHTML = `<div class="fill stem">${html}</div>`;
    const ins = [...el.querySelectorAll('.blank')];
    ins.forEach(i => (i.oninput = changed));
    return {
      el, ready: () => ins.every(i => i.value.trim() !== ''), focus: () => ins[0] && ins[0].focus(),
      response: () => Object.fromEntries(ins.map(i => [i.dataset.b, i.value])),
      lock(res) { ins.forEach(i => { i.disabled = true; if (res) { const b = part.blanks.find(x => String(x.id) === i.dataset.b); const ok = b && (b.accepted || []).some(a => String(a).trim().toLowerCase() === i.value.trim().toLowerCase()); i.classList.add(ok ? 'ok' : 'bad'); } }); },
    };
  }
  if (t === 'selfmark') {
    el.innerHTML = `<textarea class="field v" rows="4" placeholder="Write your answer here (optional), then check it against the mark scheme"></textarea>`;
    const v = el.querySelector('.v');
    return { el, ready: () => true, response: () => v.value, focus: () => {}, lock() { v.disabled = true; } };
  }
  el.textContent = 'This question type is not supported yet.';
  return { el, ready: () => true, response: () => null, lock() {} };
}

// Mount a full question. In 'exam' mode nothing is revealed.
export function mountQuestion(host, item, { onChange, showType = true } = {}) {
  host.innerHTML = '';
  const wrap = document.createElement('div');
  const ctxHTML = item.context ? `<details class="context" ${item.part === 'a' || !item.part ? 'open' : ''}><summary>Question ${esc(String(item.q ?? ''))} context</summary>${rich(item.context)}</details>` : '';
  const codeChip = itemTag(item);
  wrap.innerHTML = `${showType ? `<div class="qtype">${TYPE_LABEL[item.type] || ''}</div>` : ''}${codeChip}${ctxHTML}<div class="stem">${rich(item.stem)}${item.stemMedia ? rich(item.stemMedia) : ''}</div>${safeSVG(item.svg) ? `<div class="diagram">${safeSVG(item.svg)}</div>` : ''}`;
  host.appendChild(wrap);

  if (item.type !== 'multistep') {
    const ui = partUI(item, onChange);
    host.appendChild(ui.el);
    return {
      steps: 1, step: 0, isMulti: false,
      ready: ui.ready, response: ui.response, key: e => ui.el._key && ui.el._key(e), focus: () => ui.focus && ui.focus(),
      check() {
        if (item.type === 'selfmark') { ui.lock(false); return { selfmark: true, final: true, correct: null, answer: answerHTML(item) }; }
        const r = check(item, ui.response()); ui.lock(true); return { ...r, final: true, answer: answerHTML(item) };
      },
      lockSilently() { ui.lock(false); },
      next() { return false; },
    };
  }

  // multistep: each step is its own part, shown one after another
  const steps = item.steps.map((s, i) => ({ ...s, id: item.id + '#' + i }));
  const stepEls = [], uis = [];
  steps.forEach((s, i) => {
    const box = document.createElement('div'); box.className = 'step' + (i ? ' off' : '');
    box.innerHTML = `<div class="tag">Step ${i + 1} of ${steps.length}</div><div class="stem">${rich(s.prompt || s.stem || '')}${s.stemMedia ? rich(s.stemMedia) : ''}</div>${safeSVG(s.svg) ? `<div class="diagram">${safeSVG(s.svg)}</div>` : ''}`;
    const ui = partUI(s, onChange); box.appendChild(ui.el); host.appendChild(box); stepEls.push(box); uis.push(ui);
  });
  const results = [];
  const ctl = {
    steps: steps.length, step: 0, isMulti: true,
    ready: () => uis[ctl.step].ready(), response: () => uis.map(u => (u.ready() ? u.response() : null)),
    key: e => uis[ctl.step].el._key && uis[ctl.step].el._key(e), focus: () => uis[ctl.step].focus && uis[ctl.step].focus(),
    check() {
      const i = ctl.step, r = check(steps[i], uis[i].response()); uis[i].lock(true); results[i] = r.correct;
      stepEls[i].classList.add(r.correct ? 'ok' : 'bad');
      const final = i === steps.length - 1;
      return { ...r, final, stepExplanation: steps[i].explanation || '', stepHint: steps[i].hint || '', stepCorrect: r.correct, correct: final ? results.every(Boolean) : r.correct, answer: answerHTML(steps[i]), allCorrect: results.every(Boolean) };
    },
    next() { if (ctl.step >= steps.length - 1) return false; ctl.step++; stepEls[ctl.step].classList.remove('off'); stepEls[ctl.step].scrollIntoView({ behavior: 'smooth', block: 'center' }); return true; },
    lockSilently() { uis.forEach(u => u.lock(false)); },
    unlockAll() { stepEls.forEach(s => s.classList.remove('off')); },
  };
  return ctl;
}

// Marks a stored response for exams. Returns marks earned out of item._marks.
export function markResponse(item, response) {
  const total = item._marks || 1;
  if (item.type === 'multistep') {
    const steps = item.steps; let ok = 0;
    steps.forEach((s, i) => { if (response && response[i] != null && check(s, response[i]).correct) ok++; });
    return { earned: Math.round((ok / steps.length) * total), total, correct: ok === steps.length };
  }
  if (item.type === 'selfmark') return { earned: 0, total, correct: false, pending: true, response };
  if (response == null || (Array.isArray(response) && !response.length)) return { earned: 0, total, correct: false };
  const r = check(item, response);
  return { earned: r.correct ? total : 0, total, correct: r.correct };
}
