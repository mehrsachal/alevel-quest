// Answer checking for every question type the app supports.
// Each checker returns { correct: bool, partial?: number (0..1), note?: string }

const FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan,
  arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
  sec: x => 1 / Math.cos(x), cosec: x => 1 / Math.sin(x), csc: x => 1 / Math.sin(x), cot: x => 1 / Math.tan(x),
  ln: Math.log, log: Math.log10, exp: Math.exp, sqrt: Math.sqrt, abs: Math.abs,
};
const CONSTS = { pi: Math.PI, e: Math.E };

// ---------- tiny expression parser (safe, no eval) ----------
function tokenize(src) {
  const s = String(src)
    .replace(/\u2212/g, '-').replace(/[×·]/g, '*').replace(/÷/g, '/')
    .replace(/π/g, 'pi').replace(/√/g, 'sqrt').replace(/\*\*/g, '^')
    .replace(/\\left|\\right/g, '').replace(/\\cdot|\\times/g, '*')
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '(($1)/($2))')
    .replace(/\\sqrt\{([^{}]*)\}/g, 'sqrt($1)').replace(/\\(pi|sin|cos|tan|ln|log|exp)/g, '$1')
    .replace(/[{}]/g, m => (m === '{' ? '(' : ')'))
    .toLowerCase();
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++;
      if (s[j] === 'e' && /[-+0-9]/.test(s[j + 1] || '') && !/[a-z]/.test(s[j + 2] || '')) { // 3e5
        j++; if (/[-+]/.test(s[j])) j++; while (j < s.length && /[0-9]/.test(s[j])) j++;
      }
      out.push({ t: 'num', v: parseFloat(s.slice(i, j)) }); i = j; continue;
    }
    if (/\p{L}/u.test(c)) {
      let j = i; while (j < s.length && /[\p{L}0-9_]/u.test(s[j])) j++;
      let word = s.slice(i, j);
      // split words like "xy" or "2pi x" into known pieces
      const pieces = splitWord(word);
      pieces.forEach(p => out.push(p));
      i = j; continue;
    }
    if ('+-*/^(),'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    if (c === '[') { out.push({ t: 'op', v: '(' }); i++; continue; }
    if (c === ']') { out.push({ t: 'op', v: ')' }); i++; continue; }
    throw new Error('Unexpected "' + c + '"');
  }
  // implicit multiplication
  const res = [];
  for (let k = 0; k < out.length; k++) {
    const a = res[res.length - 1], b = out[k];
    const aEnds = a && (a.t === 'num' || a.t === 'var' || (a.t === 'op' && a.v === ')'));
    const bStarts = b.t === 'num' || b.t === 'var' || b.t === 'fn' || (b.t === 'op' && b.v === '(');
    if (aEnds && bStarts) res.push({ t: 'op', v: '*' });
    res.push(b);
  }
  return res;
}
function splitWord(w) {
  const names = Object.keys(FUNCS).concat(Object.keys(CONSTS)).sort((a, b) => b.length - a.length);
  const out = [];
  let i = 0;
  while (i < w.length) {
    const n = names.find(n => w.startsWith(n, i));
    if (n) { out.push(FUNCS[n] ? { t: 'fn', v: n } : { t: 'num', v: CONSTS[n] }); i += n.length; continue; }
    if (/[0-9]/.test(w[i])) { let j = i; while (/[0-9]/.test(w[j] || '')) j++; out.push({ t: 'num', v: +w.slice(i, j) }); i = j; continue; }
    out.push({ t: 'var', v: w[i] }); i++;
  }
  return out;
}
const PREC = { '+': 1, '-': 1, '*': 2, '/': 2, 'neg': 3, '^': 4 };
function toRPN(tokens) {
  const out = [], st = [];
  let prev = null;
  for (const tk of tokens) {
    if (tk.t === 'num' || tk.t === 'var') out.push(tk);
    else if (tk.t === 'fn') st.push(tk);
    else if (tk.v === '(') st.push(tk);
    else if (tk.v === ')') {
      while (st.length && st[st.length - 1].v !== '(') out.push(st.pop());
      if (!st.length) throw new Error('Bracket mismatch');
      st.pop();
      if (st.length && st[st.length - 1].t === 'fn') out.push(st.pop());
    } else {
      let op = tk.v;
      const unary = (op === '-' || op === '+') && (!prev || (prev.t === 'op' && prev.v !== ')'));
      if (unary) { if (op === '+') { prev = tk; continue; } op = 'neg'; }
      while (op !== 'neg' && st.length) {
        const top = st[st.length - 1];
        if (top.t === 'fn') { out.push(st.pop()); continue; }
        if (top.v === '(') break;
        const pt = PREC[top.v], pc = PREC[op];
        if (pt > pc || (pt === pc && op !== '^' && op !== 'neg')) out.push(st.pop()); else break;
      }
      st.push({ t: 'op', v: op });
    }
    prev = tk;
  }
  while (st.length) { const x = st.pop(); if (x.v === '(') throw new Error('Bracket mismatch'); out.push(x); }
  return out;
}
export function compile(expr) {
  const rpn = toRPN(tokenize(expr));
  return vars => {
    const st = [];
    for (const tk of rpn) {
      if (tk.t === 'num') st.push(tk.v);
      else if (tk.t === 'var') { if (!(tk.v in vars)) throw new Error('Unknown letter ' + tk.v); st.push(vars[tk.v]); }
      else if (tk.t === 'fn') st.push(FUNCS[tk.v](st.pop()));
      else if (tk.v === 'neg') st.push(-st.pop());
      else { const b = st.pop(), a = st.pop(); if (a === undefined || b === undefined) throw new Error('Incomplete expression');
        st.push(tk.v === '+' ? a + b : tk.v === '-' ? a - b : tk.v === '*' ? a * b : tk.v === '/' ? a / b : Math.pow(a, b)); }
    }
    if (st.length !== 1) throw new Error('Incomplete expression');
    return st[0];
  };
}
export function evalNumber(str) {
  // accepts "3.2e5", "3.2 × 10^5", "1/3", "2pi"
  const s = String(str).trim().replace(/x\s*10\s*\^/gi, '*10^').replace(/×\s*10\s*\^/g, '*10^');
  if (!s) return NaN;
  try { return compile(s)({}); } catch { return NaN; }
}

// ---------- units ----------
function normUnit(u) {
  return String(u || '').trim().toLowerCase()
    .replace(/\s+/g, '').replace(/\*|·/g, '').replace(/\^/g, '')
    .replace(/²/g, '2').replace(/³/g, '3').replace(/⁻¹/g, '-1').replace(/⁻²/g, '-2').replace(/⁻/g, '-')
    .replace(/ohms?|Ω/gi, 'ω').replace(/μ|µ/g, 'u').replace(/°/g, 'deg');
}
function splitValueUnit(raw) {
  const m = String(raw).trim().match(/^([-+−]?[\d.\s]*\d(?:\s*(?:e|x\s*10\^|×\s*10\^|\*\s*10\^)\s*[-+−]?\d+)?)\s*(.*)$/i);
  if (!m) return { num: String(raw).trim(), unit: '' };
  return { num: m[1], unit: m[2] };
}

export function sigFigs(str) {
  const s = String(str).replace(/^[-+]/, '').split(/e|x|×|\*/i)[0].trim();
  const digits = s.replace('.', '').replace(/^0+/, '');
  if (!s.includes('.')) return digits.replace(/0+$/, '').length || 1;
  return digits.length;
}

// ---------- checkers ----------
export function check(item, response) {
  try {
    switch (item.type) {
      case 'mcq': case 'truefalse': {
        const ok = Number(response) === Number(item.answer);
        return { correct: ok, note: !ok && item.rationales ? item.rationales[Number(response)] || undefined : undefined };
      }
      case 'multi': {
        const want = [...item.answer].map(Number).sort().join(',');
        const got = [...(response || [])].map(Number).sort().join(',');
        return { correct: want === got };
      }
      case 'numeric': return checkNumeric(item, response);
      case 'expression': return checkExpression(item, response);
      case 'text': {
        const accepted = [].concat(item.answer, item.accept || []).map(x => normText(x, item.case_sensitive));
        return { correct: accepted.includes(normText(response, item.case_sensitive)) };
      }
      case 'fill': {
        const resp = response || {};
        const ok = (item.blanks || []).every(b => (b.accepted || []).map(a => normText(a)).includes(normText(resp[b.id])));
        return { correct: ok };
      }
      case 'order': {
        const ok = Array.isArray(response) && response.length === item.items.length && response.every((v, i) => v === i);
        return { correct: ok };
      }
      case 'match': {
        // response: array where response[leftIndex] = rightIndex chosen; correct when identity
        const ok = Array.isArray(response) && item.pairs.every((_, i) => response[i] === i);
        return { correct: ok };
      }
      default: return { correct: false, note: 'Unknown question type' };
    }
  } catch (e) {
    return { correct: false, note: e.message };
  }
}

function checkNumeric(item, response) {
  let numStr = response?.value ?? response;
  let unit = response?.unit ?? '';
  if (!response?.unit && typeof numStr === 'string') { const sp = splitValueUnit(numStr); numStr = sp.num; unit = unit || sp.unit; }
  const v = evalNumber(numStr);
  if (!isFinite(v)) return { correct: false, note: 'That isn\'t a number I can read.' };
  const ans = Number(item.answer);
  let tol;
  if (item.tolerance != null) tol = Math.abs(Number(item.tolerance));
  else if (item.tolerance_pct != null) tol = Math.abs(ans) * Number(item.tolerance_pct) / 100;
  else tol = Math.max(Math.abs(ans) * 0.01, 1e-12); // default 1%
  const valueOk = Math.abs(v - ans) <= tol + 1e-12;
  let note;
  if (!valueOk) {
    const r = v / ans;
    for (const p of [1e3, 1e6, 1e9, 1e-3, 1e-6, 1e-9, 100, 0.01]) if (ans && Math.abs(r - p) / p < 0.02) note = 'Right digits, wrong power of ten. Check your unit prefixes.';
    if (!note && ans && Math.abs(v + ans) <= tol) note = 'Check the sign.';
  }
  let unitOk = true;
  const units = item.units ? [].concat(item.units) : [];
  if (units.length && item.require_unit !== false) {
    unitOk = units.map(normUnit).includes(normUnit(unit));
    if (valueOk && !unitOk) note = unit ? 'Value is right, but the unit isn\'t. Expected ' + units[0] + '.' : 'Value is right. Add the unit: ' + units[0] + '.';
  }
  if (valueOk && unitOk && item.sig_figs && sigFigs(numStr) !== Number(item.sig_figs)) {
    return { correct: true, note: 'Correct, but give it to ' + item.sig_figs + ' significant figures in the exam.' };
  }
  return { correct: valueOk && unitOk, note };
}

function normText(x, cs) {
  let t = String(x ?? '').trim().replace(/\s+/g, ' ').replace(/[.。]$/, '');
  if (!cs) t = t.toLowerCase();
  return t.replace(/\s*([\^/*()+\-])\s*/g, '$1');
}
function checkExpression(item, response) {
  const vars = (item.vars || inferVars(item.answer)).map(v => String(v).toLowerCase());
  const fa = compile(item.answer);
  const fr = compile(String(response || ''));
  let tested = 0;
  const fixed = (item.test_points || []).map(tp => Object.fromEntries(Object.entries(tp).map(([k, v]) => [k.toLowerCase(), Number(v)])));
  for (let k = 0; k < 12 + fixed.length && tested < 6 + fixed.length; k++) {
    let sample = fixed[k];
    if (!sample) { sample = {}; vars.forEach(vn => (sample[vn] = 0.3 + Math.random() * 2.2 * (k % 2 ? 1 : -1) + (k % 3) * 0.17)); }
    const a = fa(sample), b = fr(sample);
    if (!isFinite(a)) continue;
    tested++;
    if (!isFinite(b) || Math.abs(a - b) > 1e-6 * Math.max(1, Math.abs(a))) return { correct: false };
  }
  return { correct: tested > 0 };
}
function inferVars(expr) {
  const set = new Set();
  tokenize(expr).forEach(t => t.t === 'var' && set.add(t.v));
  return [...set];
}
