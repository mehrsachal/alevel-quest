import * as store from './store.js';

export function h(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }
export function $(sel, root = document) { return root.querySelector(sel); }
export function $$(sel, root = document) { return [...root.querySelectorAll(sel)]; }

export function toast(msg, ms = 2600) {
  const el = h(`<div class="toast"></div>`); el.textContent = msg; document.body.appendChild(el);
  setTimeout(() => el.remove(), ms);
}

export function modal(innerHTML, { onClose } = {}) {
  const bg = h(`<div class="modal-bg"><div class="modal">${innerHTML}</div></div>`);
  const close = silent => { bg.remove(); if (silent !== true && onClose) onClose(); };
  bg.addEventListener('click', e => { if (e.target === bg) close(); });
  document.body.appendChild(bg);
  return { el: bg.firstElementChild, close };
}

export function confirmBox(title, text, okLabel = 'OK', cancelLabel = 'Cancel', danger = false) {
  return new Promise(res => {
    const m = modal(`<h2>${title}</h2><p class="muted">${text}</p><button class="btn ${danger ? 'red' : 'green'}" data-ok>${okLabel}</button><button class="btn plain" data-no>${cancelLabel}</button>`, { onClose: () => res(false) });
    m.el.querySelector('[data-ok]').onclick = () => { m.close(true); res(true); };
    m.el.querySelector('[data-no]').onclick = () => { m.close(true); res(false); };
  });
}

// ---------- sound ----------
let ctx;
export function sound(kind) {
  if (!store.get().sound) return;
  try {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    const notes = { ok: [[660, 0], [880, .09]], bad: [[220, 0], [180, .12]], done: [[523, 0], [659, .1], [784, .2], [1047, .3]], tap: [[440, 0]] }[kind] || [];
    notes.forEach(([f, t]) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = kind === 'bad' ? 'square' : 'triangle'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(kind === 'bad' ? 0.05 : 0.12, ctx.currentTime + t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + t + 0.18);
      o.connect(g).connect(ctx.destination); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.2);
    });
  } catch { /* no audio */ }
  if (navigator.vibrate && kind === 'bad') navigator.vibrate(60);
}

// ---------- confetti ----------
export function confetti() {
  const c = document.createElement('canvas'); c.id = 'confetti'; document.body.appendChild(c);
  const x = c.getContext('2d'); c.width = innerWidth; c.height = innerHeight;
  const colors = ['#58cc02', '#1cb0f6', '#ffc800', '#ff4b4b', '#ce82ff', '#ff9600'];
  const ps = Array.from({ length: 140 }, () => ({ x: Math.random() * c.width, y: -20 - Math.random() * c.height * .5, r: 4 + Math.random() * 5, vy: 2 + Math.random() * 4, vx: -2 + Math.random() * 4, a: Math.random() * 6, c: colors[Math.floor(Math.random() * colors.length)] }));
  let t = 0;
  (function f() {
    x.clearRect(0, 0, c.width, c.height);
    ps.forEach(p => { p.y += p.vy; p.x += p.vx; p.a += .1; x.save(); x.translate(p.x, p.y); x.rotate(p.a); x.fillStyle = p.c; x.fillRect(-p.r, -p.r / 2, p.r * 2, p.r); x.restore(); });
    if (++t < 170) requestAnimationFrame(f); else c.remove();
  })();
}

export function fmtTime(ms) { const s = Math.max(0, Math.round(ms / 1000)); const m = Math.floor(s / 60); return `${m}:${String(s % 60).padStart(2, '0')}`; }
export function pct(x) { return Math.round((x || 0) * 100); }
