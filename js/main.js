import * as store from './store.js';
import * as data from './data.js';
import * as supa from './supa.js';
import { mountQuestion, markResponse, answerHTML, TYPE_LABEL, itemTag } from './question.js';
import { h, $, $$, toast, modal, confirmBox, sound, confetti, fmtTime, pct } from './ui.js';
import { md, esc, rich } from './render.js';
import * as importer from './importer.js';
import * as find from './find.js';
import { LESSON_SIZE } from './config.js';

const app = document.getElementById('app');
let user = null;
let cleanup = []; // functions to run when leaving a screen
let leaveGuard = null; // returns true to allow leaving

// ---------- boot ----------
async function boot() {
  app.innerHTML = '<div class="welcome"><div class="mascot">🦉</div><p class="muted">Loading…</p></div>';
  await data.loadSyllabi();
  await data.loadItems({ onUpdate: () => { toast('Question bank updated'); route(); } });
  user = await supa.currentUser();
  if (user) supa.pull().catch(() => {});
  store.onChange(() => { if (user) supa.push(); });
  supa.onSync(() => { const el = $('#syncdot'); if (el) el.textContent = syncLabel(); });
  window.addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { store.regenHearts(); if (!location.hash.startsWith('#/lesson') && !location.hash.startsWith('#/mock/')) refreshTopbar(); } });
  route();
}

function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

async function route() {
  if (leaveGuard && !leaveGuard()) return; // guard handles its own restore
  leaveGuard = null;
  cleanup.forEach(f => f()); cleanup = [];
  window.scrollTo(0, 0);
  const st = store.get();
  const hash = location.hash || '#/';
  if (!st.onboarded && !user && !hash.startsWith('#/auth')) return renderWelcome();
  if (!st.subject && !hash.startsWith('#/auth')) return renderSubjectPicker(true);
  const [, name, ...args] = hash.split('/');
  switch (name) {
    case '': case undefined: return renderLearn();
    case 'lesson': return startLesson(decodeURIComponent(args.join('/')), 'lesson');
    case 'practice': return startLesson(decodeURIComponent(args.join('/')), 'practice');
    case 'review': return args[0] === 'go' ? startReview() : renderReview();
    case 'mock': return args.length ? startMock(args[0], +args[1]) : renderPapers();
    case 'find': return renderFind(decodeURIComponent(args.join('/')));
    case 'import': return args[0] === 'bulk' ? renderBulk() : renderImport();
    case 'stats': return renderStats();
    case 'me': return renderProfile();
    case 'auth': return renderAuth(args[0] || 'signin');
    default: return renderLearn();
  }
}

// ---------- chrome ----------
function subj() { return data.subjectInfo(store.get().subject) || data.SUBJECTS[0]; }
function applyTheme() { const s = subj(); document.documentElement.style.setProperty('--accent', s.color); document.documentElement.style.setProperty('--accent-d', s.dark); document.querySelector('meta[name=theme-color]')?.setAttribute('content', s.color); }

function topbar() {
  const st = store.get(), s = subj(), streak = store.currentStreak(), hearts = store.heartsLeft();
  return `<header class="topbar">
    <button class="stat subjpick" data-act="subject" aria-label="Change subject">${s.icon}<span class="small">${s.short}</span></button>
    <button class="stat streak ${streak && st.streak.lastDay === store.today() ? '' : 'off'}" data-act="streak">🔥 ${streak}</button>
    <button class="stat xp" data-act="xp">💎 ${st.xp}</button>
    <button class="stat hearts" data-act="hearts">❤️ ${hearts === Infinity ? '∞' : hearts}</button>
  </header>`;
}
function bindTopbar(root) {
  $$('[data-act]', root).forEach(b => (b.onclick = () => {
    const a = b.dataset.act, st = store.get();
    if (a === 'subject') return renderSubjectPicker(false);
    if (a === 'streak') return modal(`<div class="center"><div style="font-size:64px">🔥</div><h2>${store.currentStreak()} day streak</h2><p class="muted">Finish one lesson or review a day to keep it going. Best: ${st.streak.best} days.</p>
      <p><b>Today:</b> ${store.todayXP()} / ${st.goal} XP</p><div class="bar gold"><i style="width:${Math.min(100, store.todayXP() / st.goal * 100)}%"></i></div></div>`);
    if (a === 'xp') return go('#/stats');
    if (a === 'hearts') return heartsModal();
  }));
}
function refreshTopbar() { const t = $('.topbar'); if (t) { const n = h(topbar()); t.replaceWith(n); bindTopbar(n.parentElement || document); } }
function nav(active) {
  const items = [['', '🏠', 'Learn'], ['review', '🔁', 'Review'], ['mock', '📝', 'Papers'], ['stats', '📊', 'Progress'], ['me', '👤', 'Me']];
  return `<nav class="nav"><div class="nav-in">${items.map(([k, i, l]) => `<a href="#/${k}" class="${k === active ? 'on' : ''}"><span>${i}</span>${l}</a>`).join('')}</div></nav>`;
}
function shell(active, body) {
  applyTheme();
  app.innerHTML = topbar() + `<main class="screen">${body}</main>` + nav(active);
  bindTopbar(app);
  return $('main', app);
}

function heartsModal() {
  const st = store.get();
  if (!st.heartsOn) return modal(`<h2>Hearts are off</h2><p class="muted">Mistakes won't stop your lessons. You can turn hearts back on in Me.</p>`);
  const n = store.heartsLeft(), wait = store.nextHeartIn();
  const m = modal(`<div class="center"><div style="font-size:40px">${'❤️'.repeat(n)}${'🤍'.repeat(store.MAX_HEARTS - n)}</div><h2>${n} of ${store.MAX_HEARTS} hearts</h2>
    <p class="muted">You lose a heart for each mistake in a lesson. ${n < store.MAX_HEARTS ? `Next heart in <b id="hwait">${fmtTime(wait)}</b>.` : 'You are full.'}</p></div>
    <button class="btn green" data-r>Review to earn a heart</button><button class="btn plain" data-x>Close</button>`);
  m.el.querySelector('[data-r]').onclick = () => { m.close(); go('#/review/go'); };
  m.el.querySelector('[data-x]').onclick = m.close;
}

// ---------- welcome & auth ----------
function renderWelcome() {
  applyTheme();
  app.innerHTML = `<div class="welcome">
    <div class="mascot">🦉</div>
    <h1>A Level Quest</h1>
    <p class="muted">Bite-size practice for Cambridge A Level Physics, Chemistry and Maths. Earn XP, keep your streak, and master every topic.</p>
    <button class="btn green" data-a="signup">Create account</button>
    <button class="btn ghost" data-a="signin">I already have an account</button>
    <button class="btn plain" data-a="guest">Try without an account</button>
  </div>`;
  $$('[data-a]', app).forEach(b => (b.onclick = () => {
    if (b.dataset.a === 'guest') { store.set({ onboarded: true }); go('#/'); }
    else go('#/auth/' + b.dataset.a);
  }));
}

function renderAuth(mode) {
  applyTheme();
  const signup = mode === 'signup';
  app.innerHTML = `<div class="welcome" style="text-align:left">
    <button class="iconbtn" data-back style="align-self:flex-start">✕</button>
    <h1>${signup ? 'Create your account' : 'Sign in'}</h1>
    <p class="muted small">${signup ? 'Your XP, streak and progress will be saved to your account and follow you to any device.' : 'Welcome back. Your progress syncs once you sign in.'}</p>
    <form id="af"><label class="lbl">Email</label><input class="field" type="email" name="email" autocomplete="email" required>
    <label class="lbl">Password</label><input class="field" type="password" name="password" autocomplete="${signup ? 'new-password' : 'current-password'}" minlength="6" required>
    <p class="err" id="aerr"></p>
    <button class="btn green" type="submit">${signup ? 'Create account' : 'Sign in'}</button></form>
    <button class="btn plain" data-sw>${signup ? 'I already have an account' : 'Create an account instead'}</button>
    ${signup ? '' : '<button class="btn plain small" data-forgot style="align-self:center">Forgot password?</button>'}
  </div>`;
  $('[data-back]', app).onclick = () => go(store.get().onboarded ? '#/me' : '#/');
  $('[data-sw]', app).onclick = () => go('#/auth/' + (signup ? 'signin' : 'signup'));
  const err = $('#aerr', app);
  $('[data-forgot]', app)?.addEventListener('click', async () => {
    const email = $('[name=email]', app).value.trim(); if (!email) { err.textContent = 'Type your email first.'; return; }
    try { await supa.resetPassword(email); toast('Check your email for a reset link.'); } catch (e) { err.textContent = e.message; }
  });
  $('#af', app).onsubmit = async e => {
    e.preventDefault(); err.textContent = '';
    const f = new FormData(e.target), email = f.get('email').trim(), pw = f.get('password');
    const btn = e.target.querySelector('button'); btn.disabled = true; btn.textContent = 'Please wait…';
    try {
      if (signup) {
        const res = await supa.signUp(email, pw);
        if (!res.session) {
          app.innerHTML = `<div class="welcome"><div style="font-size:64px">📧</div><h2>Check your email</h2><p class="muted">We sent a confirmation link to <b>${esc(email)}</b>. Open it, then come back and sign in.</p><button class="btn green" onclick="location.hash='#/auth/signin'">Go to sign in</button></div>`;
          store.set({ onboarded: true });
          return;
        }
        user = res.user;
      } else user = await supa.signIn(email, pw);
      store.set({ onboarded: true });
      try { await supa.pull(); toast('Signed in. Progress synced.'); } catch (e2) { toast('Signed in. Progress will sync once the server is reachable.'); console.warn(e2); }
      data.refresh().catch(() => {});
      go('#/');
    } catch (ex) {
      err.textContent = ex.message === 'Invalid login credentials' ? 'That email and password don\'t match.' : ex.message || String(ex);
      btn.disabled = false; btn.textContent = signup ? 'Create account' : 'Sign in';
    }
  };
}

function renderSubjectPicker(first) {
  applyTheme();
  const body = `<h1>${first ? 'What do you want to learn?' : 'Choose a subject'}</h1><div class="subj-list">${data.SUBJECTS.map(s => {
    const n = data.itemsFor(s.code).length;
    const m = store.mastery(data.itemsFor(s.code));
    return `<div class="card tap" data-s="${s.code}"><div class="subj-icon" style="background:${s.color}">${s.icon}</div><div class="grow"><h3 style="margin:0">${s.name} <span class="muted small">${s.code}</span></h3>
      <div class="muted small">${n} questions · ${pct(m)}% mastered</div></div></div>`;
  }).join('')}</div>`;
  if (first) { app.innerHTML = `<main class="screen full">${body}</main>`; }
  else { const m = modal(body); $$('[data-s]', m.el).forEach(c => (c.onclick = () => { store.set({ subject: c.dataset.s }); m.close(); route(); })); return; }
  $$('[data-s]', app).forEach(c => (c.onclick = () => { store.set({ subject: c.dataset.s }); go('#/'); }));
}

// ---------- exam coverage from the past-paper index ----------
const covLoading = {};
function cov(subject) {
  const have = find.coverageCached(subject);
  if ((!have || Date.now() - have.at > 86400000) && !covLoading[subject]) {
    covLoading[subject] = find.coverage(subject).then(() => {
      const h = location.hash || '#/';
      if (store.get().subject === subject && (h === '#/' || h.startsWith('#/stats') || h === '#/mock')) route();
    }).catch(e => console.info('coverage not reachable', e)).finally(() => { setTimeout(() => (covLoading[subject] = null), 60000); });
  }
  return have;
}
const sharePct = x => (x >= 0.1 ? Math.round(x * 100) : Math.round(x * 1000) / 10);

// ---------- learn: the path ----------
function renderLearn() {
  const s = subj(), tree = data.topicTree(s.code);
  const C = cov(s.code);
  let firstOpen = null;
  const sections = tree.map(sec => {
    const leaves = sec.children.length ? [...sec.children, ...(data.unitsFor(s.code, sec.code).length ? [{ ...sec, title: sec.title + ' (mixed)' }] : [])] : [sec];
    const withItems = leaves.filter(t => data.unitsFor(s.code, t.code).length);
    const empty = leaves.filter(t => !data.unitsFor(s.code, t.code).length);
    const secItems = data.itemsFor(s.code, sec.code);
    const m = store.mastery(secItems);
    const sc = find.topicCoverage(C, sec.code);
    let html = `<div class="section-banner" style="background:${s.color}"><div class="lvl">${sec.level === 'A' ? 'A Level' : 'AS Level'} · Topic ${esc(sec.code)}</div><h2>${esc(sec.title)}</h2>
      ${sc && sc.n ? `<div class="examline">📄 ${sharePct(sc.share)}% of past-paper marks · ${sc.n} question parts since ${C.from}</div>` : ''}
      <div class="row small"><div class="bar grow"><i style="width:${pct(m)}%"></i></div><span>${pct(m)}%</span></div></div>`;
    withItems.forEach(t => {
      const units = data.unitsFor(s.code, t.code);
      const tc = t.code === sec.code ? null : find.topicCoverage(C, t.code);
      html += `<div class="topic-label">${esc(t.code)} · ${esc(t.title)}${tc ? `<div class="examtag">${tc.n ? `In ${tc.paperCount} of ${C.paperCount} past papers · ${sharePct(tc.share)}% of marks` : 'Not in the past-paper index'}</div>` : ''}</div><div class="path">`;
      units.forEach((u, i) => {
        const info = store.unitInfo(u.id);
        const prevDone = i === 0 || store.unitInfo(units[i - 1].id).crowns > 0;
        const locked = !prevDone;
        const isCurrent = !locked && info.crowns === 0 && !firstOpen;
        if (isCurrent) firstOpen = u.id;
        const offset = Math.round(Math.sin(i * 1.1) * 70);
        const icon = locked ? '🔒' : info.crowns >= 5 ? '👑' : info.crowns > 0 ? '⭐' : ['📘', '🧠', '🎯'][Math.min(2, Math.floor((u.difficulty - 1) / 1.5))];
        html += `<div class="node-wrap" style="transform:translateX(${offset}px)"><button class="node ${locked ? 'locked' : info.crowns >= 5 ? 'gold' : ''} ${isCurrent ? 'current' : ''}" data-u="${esc(u.id)}">${icon}${info.crowns ? `<span class="crowns">👑${info.crowns}</span>` : ''}</button></div>`;
      });
      html += '</div>';
    });
    if (empty.length) html += `<details class="empty-topics"><summary>${empty.length}${withItems.length ? ' more' : ''} ${empty.length === 1 ? 'subtopic' : 'subtopics'} with no questions yet</summary><ul>${empty.map(t => `<li>${esc(t.code)} ${esc(t.title)}</li>`).join('')}</ul></details>`;
    return html;
  }).join('');
  const due = store.dueItems(data.itemsFor(s.code)).length;
  const src = data.contentSource();
  const none = !data.itemsFor(s.code).length;
  const main = shell('', `${none ? `<div class="card center"><div style="font-size:48px">📄</div><h2>Add your first ${s.name} paper</h2>
      <p class="muted small">Import a past paper and its mark scheme. Every question becomes a lesson on its topic, tagged with its code, ready for practice and mocks.</p>
      <button class="btn green" data-go="#/import">Import a paper</button>${data.showing() === 'papers' && src.practice ? '<button class="btn plain small" data-show="both">Show Claude\'s practice questions too</button>' : ''}</div>` : ''}
    ${filterBar()}
    ${src.mine === 0 && !none ? `<div class="card small row"><span style="font-size:24px">✏️</span><div class="grow"><b>These are Claude's practice questions, not past-paper ones.</b> <span class="muted">Import your past papers to practise the real thing too.</span></div><button class="btn small" data-go="#/import" style="width:auto">Import</button></div>` : ''}
    ${due ? `<div class="card tap row" data-go="#/review/go"><span style="font-size:28px">🔁</span><div class="grow"><b>${due} ${due === 1 ? 'question' : 'questions'} to review</b><div class="muted small">Keep them fresh before you forget</div></div><span>›</span></div>` : ''}
    ${goalCard()}
    ${sections}`);
  $$('[data-go]', main).forEach(c => (c.onclick = () => go(c.dataset.go)));
  bindFilter(main);
  $$('.node', main).forEach(b => (b.onclick = e => { e.stopPropagation(); unitPopover(b); }));
  const cur = $('.node.current', main);
  if (cur && !sessionStorage.getItem('alq-scrolled-' + s.code)) { cur.scrollIntoView({ block: 'center' }); sessionStorage.setItem('alq-scrolled-' + s.code, '1'); }
  const off = () => $$('.pop', main).forEach(p => p.remove());
  document.addEventListener('click', off); cleanup.push(() => document.removeEventListener('click', off));
}
function filterBar() {
  const f = data.showing();
  return `<div class="seg" role="tablist">${[['both', 'All questions'], ['papers', '📄 Past papers'], ['practice', '✏️ Practice']].map(([k, l]) => `<button data-show="${k}" class="${f === k ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}
function bindFilter(root) { $$('[data-show]', root).forEach(b => (b.onclick = () => { data.setShowing(b.dataset.show); route(); })); }
function goalCard() {
  const st = store.get(), x = store.todayXP();
  return `<div class="card row"><span style="font-size:28px">${x >= st.goal ? '🏆' : '🎯'}</span><div class="grow"><b>Daily goal</b> <span class="muted small">${x} / ${st.goal} XP</span><div class="bar gold" style="margin-top:6px"><i style="width:${Math.min(100, x / st.goal * 100)}%"></i></div></div></div>`;
}
function findUnit(id) {
  const [subject, topic] = id.split(':');
  return data.unitsFor(subject, topic).find(u => u.id === id);
}
function unitPopover(btn) {
  $$('.pop').forEach(p => p.remove());
  const u = findUnit(btn.dataset.u); if (!u) return;
  const info = store.unitInfo(u.id), locked = btn.classList.contains('locked');
  const pop = h(`<div class="pop" style="${locked ? 'background:var(--line);color:var(--muted)' : ''}"><h3 style="${locked ? 'color:var(--text)' : ''}">${esc(u.title)}</h3>
    <p>${esc(data.topicTitle(u.subject, u.topic))} · ${u.items.length} questions${info.crowns ? ` · level ${info.crowns}/5` : ''}</p>
    ${(() => { const tc = find.topicCoverage(find.coverageCached(u.subject), u.topic); return tc && tc.n ? `<p>📄 Comes up in ${tc.paperCount} past papers, most recently ${tc.last}.</p>` : ''; })()}
    ${locked ? '<p>Finish the lesson before this one to unlock it.</p><button class="btn small" data-jump style="width:100%">Unlock anyway</button>' : `<button class="btn" data-start>${info.crowns ? (info.crowns >= 5 ? 'Practise' : 'Next level') : 'Start'} +${unitXP(u)} XP</button>`}</div>`);
  pop.onclick = e => e.stopPropagation();
  $$('.node-wrap.open').forEach(w => w.classList.remove('open'));
  btn.parentElement.classList.add('open');
  btn.parentElement.appendChild(pop);
  pop.querySelector('[data-start]')?.addEventListener('click', () => go('#/lesson/' + encodeURIComponent(u.id)));
  pop.querySelector('[data-jump]')?.addEventListener('click', () => go('#/lesson/' + encodeURIComponent(u.id)));
}
function unitXP(u) { return Math.min(LESSON_SIZE, u.items.length) * Math.round(u.items.reduce((s, i) => s + i.xp, 0) / u.items.length); }

// ---------- lesson engine (lessons, practice, review) ----------
function pickLessonItems(u) {
  // favour items you haven't seen or got wrong, then due ones, then the rest
  const st = store.get();
  const scored = u.items.map(it => {
    const r = st.items[it.id];
    const score = !r ? 0 : r.wrong > r.correct ? 1 : r.due <= Date.now() ? 2 : 3 + Math.random();
    return { it, score: score + Math.random() * 0.5 };
  }).sort((a, b) => a.score - b.score);
  const n = Math.min(LESSON_SIZE, u.items.length);
  return scored.slice(0, n).map(x => x.it).sort((a, b) => a.difficulty - b.difficulty);
}

function startLesson(unitId, mode) {
  const u = findUnit(unitId);
  if (!u) { toast('That lesson is not available.'); return go('#/'); }
  if (store.get().heartsOn && store.heartsLeft() <= 0) { go('#/'); return outOfHearts(); }
  runSession({ title: u.title, items: pickLessonItems(u), mode: 'lesson', unit: u });
}
function startReview() {
  const s = subj();
  let items = store.dueItems(data.itemsFor(s.code)).slice(0, 12);
  let label = 'Review';
  if (items.length < 4) {
    // top up with your weakest seen questions
    const seen = data.itemsFor(s.code).filter(i => store.get().items[i.id] && !items.includes(i)).sort((a, b) => store.itemStrength(a.id) - store.itemStrength(b.id));
    items = items.concat(seen.slice(0, 8 - items.length));
    label = 'Practice your weak spots';
  }
  if (!items.length) { toast('Do a lesson first. Questions you have seen come back here to review.'); return go('#/review'); }
  runSession({ title: label, items: data.shuffle(items), mode: 'review' });
}

function runSession({ title, items, mode, unit }) {
  applyTheme();
  const queue = items.map(it => ({ it, retry: false }));
  const total = queue.length;
  let resolved = 0, firstTry = 0, wrongCount = 0, xpEarned = 0, startedAt = Date.now(), comboRun = 0, bestCombo = 0;
  const seenWrong = new Set();
  let ctl = null, current = null, phase = 'answer', hintShown = false;

  app.innerHTML = `<div class="lesson">
    <div class="lesson-top"><button class="iconbtn" data-quit aria-label="Quit">✕</button><div class="bar"><i style="width:0%"></i></div>
      <span class="stat hearts" id="lh">${mode === 'lesson' && store.get().heartsOn ? '❤️ ' + store.heartsLeft() : mode === 'review' ? '🔁' : ''}</span></div>
    <div class="lesson-body" id="qhost"></div>
    <div class="footer" id="foot"><div class="footer-in"></div></div></div>`;
  const host = $('#qhost', app), foot = $('#foot', app), footIn = $('.footer-in', foot), bar = $('.lesson-top .bar > i', app);

  let allowLeave = false;
  const quit = async () => {
    if (!(await confirmBox('Quit this lesson?', 'You will lose the XP you have earned in this lesson.', 'Quit', 'Keep learning', true))) return;
    allowLeave = true; go('#/');
  };
  $('[data-quit]', app).onclick = quit;
  const myHash = location.hash;
  leaveGuard = () => { if (allowLeave) return true; history.pushState(null, '', myHash); quit(); return false; };

  const onKey = e => {
    if (e.target.tagName === 'INPUT' && e.key !== 'Enter') return;
    if (e.key === 'Enter') { e.preventDefault(); footIn.querySelector('.btn:not(:disabled)')?.click(); return; }
    if (phase === 'answer' && ctl) ctl.key(e);
  };
  document.addEventListener('keydown', onKey); cleanup.push(() => document.removeEventListener('keydown', onKey));

  function setFooterAnswer() {
    phase = 'answer'; foot.className = 'footer';
    footIn.innerHTML = `<div class="row"><button class="btn ghost" data-hint style="flex:0 0 auto;width:auto">💡</button><button class="btn green" data-check disabled>Check</button></div>`;
    const hb = footIn.querySelector('[data-hint]');
    hb.classList.add('hidden');
    const stepHint = ctl && ctl.isMulti ? current.it.steps[ctl.step]?.hint : '';
    const hintText = stepHint || current.it.hint;
    if (hintText) hb.classList.remove('hidden');
    hb.onclick = () => { hb.disabled = true; host.insertAdjacentHTML('beforeend', `<div class="hintbox">💡 ${md(hintText)}</div>`); };
    const cb = footIn.querySelector('[data-check]');
    if (current.it.type === 'selfmark') cb.textContent = 'Show mark scheme';
    cb.onclick = doCheck;
  }
  const updateReady = () => { const b = footIn.querySelector('[data-check]'); if (b) b.disabled = !ctl.ready(); };

  function next() {
    hintShown = false;
    if (!queue.length) return finish();
    current = queue.shift();
    host.innerHTML = '';
    if (current.retry) host.insertAdjacentHTML('beforeend', '<div class="pill" style="background:var(--bad-bg);color:var(--red-d)">↻ Previous mistake</div>');
    const qdiv = document.createElement('div'); host.appendChild(qdiv);
    ctl = mountQuestion(qdiv, current.it, { onChange: updateReady });
    setFooterAnswer();
    setTimeout(() => ctl.focus && ctl.focus(), 50);
  }

  function doCheck() {
    const res = ctl.check();
    const it = current.it;
    if (res.selfmark) return selfMarkFooter(it, res);
    finishCheck(res, it);
  }
  function selfMarkFooter(it, res) {
    phase = 'feedback'; foot.className = 'footer';
    footIn.innerHTML = `<div class="verdict">📋 Mark scheme</div><div class="feedback"><div class="ms">${res.answer}</div>${it.solution ? md(it.solution) : ''}</div>
      <p class="small muted" style="margin:4px 0 8px">How did you do? ${it.marks > 1 ? `(${it.marks} marks)` : ''}</p>
      <div class="selfrate"><button class="btn red" data-r="0">Missed it</button><button class="btn gold" data-r="0.5">Partly</button><button class="btn green" data-r="1">Got it</button></div>`;
    footIn.querySelectorAll('[data-r]').forEach(b => (b.onclick = () => {
      const r = +b.dataset.r;
      finishCheck({ correct: r === 1, partial: r, final: true, answer: res.answer, selfmarked: true }, it);
    }));
  }
  function finishCheck(res, it) {
    const good = ctl.isMulti ? res.stepCorrect : res.correct;
    phase = 'feedback';
    sound(good ? 'ok' : 'bad');
    if (good) { comboRun++; bestCombo = Math.max(bestCombo, comboRun); } else { comboRun = 0; }
    if (!good && mode === 'lesson' && !res.selfmarked) { store.loseHeart(); const lh = $('#lh', app); if (lh && store.get().heartsOn) lh.textContent = '❤️ ' + store.heartsLeft(); }
    const isFinal = res.final;
    if (isFinal) {
      const overall = ctl.isMulti ? res.allCorrect : res.correct;
      const wasWrong = seenWrong.has(it.id);
      store.recordAnswer(it, overall, { mode });
      if (res.partial === 0.5) xpEarned += Math.round(it.xp / 2);
      if (overall) { resolved++; if (!current.retry && !wasWrong) { firstTry++; xpEarned += it.xp; } else xpEarned += Math.round(it.xp / 2); }
      else { wrongCount++; seenWrong.add(it.id); if (!current.retry) queue.push({ it, retry: true }); else resolved++; }
      bar.style.width = (resolved / total * 100) + '%';
    }
    const praise = ['Nice!', 'Great job!', 'Correct!', 'Excellent!', 'You got it!'][Math.floor(Math.random() * 5)];
    foot.className = 'footer ' + (good ? 'ok' : 'bad');
    const sol = it.solution || it.explanation;
    footIn.innerHTML = `<div class="verdict">${good ? '✅ ' + (comboRun >= 3 ? `${comboRun} in a row!` : praise) : '❌ Not quite'}</div>
      <div class="feedback">${!good && !res.selfmarked ? `<div><span class="label">Correct answer:</span> ${res.answer}</div>` : ''}${res.note ? `<div>${md(res.note)}</div>` : ''}
        ${res.stepExplanation && !isFinal ? md(res.stepExplanation) : ''}${!good && isFinal && it.mistakes ? md('**Common mistake:** ' + it.mistakes) : ''}
        <div class="sol hidden">${it.solution ? md('**Worked solution.** ' + it.solution) : ''}${it.explanation ? md('**Why:** ' + it.explanation) : ''}</div></div>
      <div class="row">${sol && isFinal ? `<button class="btn ghost" data-why style="flex:0 0 auto;width:auto">Why?</button>` : ''}<button class="btn ${good ? 'green' : 'red'}" data-next>Continue</button></div>`;
    footIn.querySelector('[data-why]')?.addEventListener('click', e => { footIn.querySelector('.sol').classList.toggle('hidden'); e.target.remove(); });
    if (!good && isFinal && sol) footIn.querySelector('.sol').classList.remove('hidden'), footIn.querySelector('[data-why]')?.remove();
    footIn.querySelector('[data-next]').onclick = () => {
      if (!isFinal) { ctl.next(); setFooterAnswer(); updateReady(); return; }
      if (mode === 'lesson' && store.get().heartsOn && store.heartsLeft() <= 0) { allowLeave = true; outOfHearts(true); return; }
      next();
    };
  }

  function finish() {
    allowLeave = true;
    const acc = firstTry / total;
    const perfect = wrongCount === 0;
    const bonus = perfect ? 5 : 0;
    xpEarned += bonus;
    store.addXP(xpEarned);
    const extended = store.markActiveDay();
    let unitInfo = null;
    if (unit) unitInfo = store.completeUnit(unit.id, acc);
    if (mode === 'review') store.gainHeart(1);
    if (user) supa.push(true);
    sound('done'); confetti();
    const st = store.get();
    app.innerHTML = `<div class="celebrate">
      <div class="big">${perfect ? '🏆' : acc >= 0.6 ? '🎉' : '💪'}</div>
      <h1>${perfect ? 'Perfect lesson!' : mode === 'review' ? 'Review complete!' : 'Lesson complete!'}</h1>
      ${unitInfo && acc >= 0.6 ? `<p class="muted">${esc(unit.title)} is now level ${unitInfo.crowns}/5 👑</p>` : unit && acc < 0.6 ? `<p class="muted">Score 60% or more to level up this lesson.</p>` : ''}
      <div class="tiles3"><div class="tilebox"><div class="h">Total XP</div><div class="v">💎 ${xpEarned}</div></div>
        <div class="tilebox g"><div class="h">Accuracy</div><div class="v">🎯 ${pct(acc)}%</div></div>
        <div class="tilebox b"><div class="h">Time</div><div class="v">⏱ ${fmtTime(Date.now() - startedAt)}</div></div></div>
      ${extended ? `<p><b style="color:var(--orange)">🔥 ${store.currentStreak()} day streak!</b></p>` : ''}
      ${store.todayXP() >= st.goal && store.todayXP() - xpEarned < st.goal ? '<p><b>🏆 Daily goal reached!</b></p>' : ''}
      ${bestCombo >= 5 ? `<p class="muted">Best run: ${bestCombo} correct in a row</p>` : ''}
      ${mode === 'review' ? '<p class="muted">+1 ❤️ for reviewing</p>' : ''}
      <button class="btn green" data-c>Continue</button></div>`;
    $('[data-c]', app).onclick = () => go(mode === 'review' ? '#/review' : '#/');
  }

  next();
}

function outOfHearts(fromLesson) {
  const wait = store.nextHeartIn();
  const m = modal(`<div class="center"><div style="font-size:60px">💔</div><h2>You ran out of hearts</h2><p class="muted">Next heart in ${fmtTime(wait)}. Review earlier questions to earn one now, or turn hearts off in Me.</p></div>
    <button class="btn green" data-r>Review to earn a heart</button><button class="btn plain" data-x>${fromLesson ? 'End lesson' : 'Close'}</button>`, { onClose: () => fromLesson && go('#/') });
  m.el.querySelector('[data-r]').onclick = () => { m.close(true); go('#/review/go'); };
  m.el.querySelector('[data-x]').onclick = () => m.close();
}

// ---------- review screen ----------
function renderReview() {
  const s = subj(), its = data.itemsFor(s.code);
  const due = store.dueItems(its);
  const seen = its.filter(i => store.get().items[i.id]);
  const weak = seen.filter(i => store.itemStrength(i.id) < 0.5);
  const soon = seen.filter(i => store.get().items[i.id].due > Date.now()).sort((a, b) => store.get().items[a.id].due - store.get().items[b.id].due)[0];
  const main = shell('review', `<h1>Review</h1>
    <p class="muted">Questions come back just before you'd forget them. Reviews never cost hearts, and each one you finish gives a heart back.</p>
    <div class="grid2"><div class="statcard"><span class="e">⏰</span><div><b>${due.length}</b><small>due now</small></div></div>
      <div class="statcard"><span class="e">🩹</span><div><b>${weak.length}</b><small>weak spots</small></div></div></div>
    <button class="btn green" style="margin-top:16px" data-go ${seen.length ? '' : 'disabled'}>${due.length ? `Review ${Math.min(12, due.length)} now` : 'Practise weak spots'}</button>
    ${!seen.length ? '<p class="muted small center">Finish a lesson first. The questions you see come back here.</p>' : ''}
    ${!due.length && soon ? `<p class="muted small center">Next review due ${new Date(store.get().items[soon.id].due).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })}</p>` : ''}
    ${weak.length ? `<h3 style="margin-top:22px">Weakest topics</h3>${weakTopics(s.code, seen)}` : ''}`);
  $('[data-go]', main).onclick = () => go('#/review/go');
}
function weakTopics(subject, seen) {
  const by = new Map(); seen.forEach(i => { if (!by.has(i.topic)) by.set(i.topic, []); by.get(i.topic).push(i); });
  return [...by.entries()].map(([t, list]) => [t, store.mastery(list)]).sort((a, b) => a[1] - b[1]).slice(0, 6)
    .map(([t, m]) => `<div class="mrow"><span class="t">${esc(t)} ${esc(data.topicTitle(subject, t))}</span><div class="bar"><i style="width:${pct(m)}%"></i></div><span class="pc">${pct(m)}%</span></div>`).join('');
}

// ---------- papers: your imported past papers, code search, mocks ----------
let papersCache = null;
async function loadPapers(force) { if (!user) return []; if (papersCache && !force) return papersCache; try { papersCache = await importer.listPapers(); } catch (e) { console.warn(e); papersCache = papersCache || []; } return papersCache; }
const itemsOfPaper = pid => data.poolItems().filter(i => i.paperId === pid).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));

async function renderPapers() {
  const s = subj();
  const comps = data.mockComponents(s.code);
  const hist = store.get().mocks.filter(m => m.subject === s.code).slice(0, 8);
  const main = shell('mock', `<h1>Past papers</h1>
    <form class="search" id="sf"><input class="field grow" name="q" placeholder="Find a question, e.g. Q1 9702/mj/11" autocomplete="off" autocapitalize="off"><button class="btn small" style="width:auto">Find</button></form>
    ${(() => { const C = cov(s.code); return C ? `<p class="muted small">Search ${C.paperCount} indexed ${s.name} papers from ${C.from} to ${C.to} by code. The index has each question's topic, marks and difficulty, not its wording.</p>` : ''; })()}
    ${bulkBar()}
    <div class="row"><button class="btn green" data-import>＋ Import a paper</button><button class="btn ghost" data-bulk style="width:auto">Many</button></div>
    <div id="plist"><p class="muted small center">Loading your papers…</p></div>
    <h3 style="margin-top:22px">Mixed mocks</h3><p class="muted small">Built from all your questions on the topics each paper examines, timed to the real paper.</p>
    ${comps.map(c => { const plan = data.buildMock(s.code, c); return `<div class="card tap" data-c="${c.component}"><div class="row"><b class="grow">Paper ${c.component}: ${esc(c.name)}</b><span class="pill">${c.level === 'A' ? 'A Level' : 'AS'}</span></div>
      <div class="muted small">${c.duration_min} min · ${c.total_marks} marks · ${plan.poolSize} questions available</div></div>`; }).join('')}
    ${hist.length ? `<h3>Your mocks</h3>${hist.map(m => `<div class="mrow"><span class="t">${esc(m.title || 'Paper ' + m.component)} · ${new Date(m.date).toLocaleDateString()}</span><div class="bar ${m.pct >= 70 ? '' : 'gold'}"><i style="width:${m.pct}%"></i></div><span class="pc">${m.pct}%</span></div>`).join('')}` : ''}`);
  $('#sf', main).onsubmit = e => { e.preventDefault(); const q = new FormData(e.target).get('q').trim(); if (q) go('#/find/' + encodeURIComponent(q)); };
  $('[data-import]', main).onclick = () => go('#/import');
  $('[data-bulk]', main).onclick = () => go('#/import/bulk');
  $$('[data-c]', main).forEach(c => (c.onclick = () => mockIntro(s.code, +c.dataset.c)));
  const list = $('#plist', main);
  if (!user) { list.innerHTML = `<div class="card"><b>Sign in to import papers</b><p class="muted small">Imported papers are saved privately to your account, so only you can see them.</p><button class="btn small green" onclick="location.hash='#/auth/signin'">Sign in</button></div>`; return; }
  const papers = (await loadPapers()).filter(p => p.subject === s.code);
  if (!$('#plist')) return; // left the screen
  list.innerHTML = papers.length ? papers.map(p => `<div class="card paper"><div class="grow"><b>${esc(p.code)}</b><div class="muted small">${p.question_count} questions · ${p.total_marks} marks${p.status === 'check' ? ' · <span style="color:var(--orange)">needs a check</span>' : ''}</div></div>
      <button class="btn small" data-mock="${p.id}" style="width:auto">Mock</button><button class="iconbtn" data-more="${p.id}" aria-label="More">⋯</button></div>`).join('')
    : `<p class="muted small center">No ${s.name} papers imported yet.</p>`;
  $$('[data-mock]', list).forEach(b => (b.onclick = () => paperMock(papers.find(p => p.id === b.dataset.mock))));
  $$('[data-more]', list).forEach(b => (b.onclick = () => paperMenu(papers.find(p => p.id === b.dataset.more))));
}

function paperMenu(p) {
  const m = modal(`<h2>${esc(p.code)}</h2><p class="muted">${p.question_count} questions · ${p.total_marks} marks</p>
    <button class="btn green" data-a="practise">Practise these questions</button>
    <button class="btn ghost" data-a="check">Check and fix questions</button>
    ${p.pdf_path ? '<button class="btn ghost" data-a="qp">Open the question paper</button>' : ''}${p.ms_path ? '<button class="btn ghost" data-a="ms">Open the mark scheme</button>' : ''}
    <button class="btn plain" data-a="del" style="color:var(--red)">Delete this paper</button>`);
  m.el.querySelectorAll('[data-a]').forEach(b => (b.onclick = async () => {
    const a = b.dataset.a;
    if (a === 'practise') { m.close(true); const its = itemsOfPaper(p.id); if (!its.length) return toast('No questions saved for this paper.'); runSession({ title: p.code, items: its.slice(0, 15), mode: 'practice' }); }
    if (a === 'check') { m.close(true); return reviewSavedPaper(p); }
    if (a === 'qp' || a === 'ms') { const url = await importer.signedPdf(a === 'qp' ? p.pdf_path : p.ms_path); if (url) window.open(url, '_blank', 'noopener'); }
    if (a === 'del') { m.close(true); if (await confirmBox('Delete ' + esc(p.code) + '?', 'Its questions, diagrams and PDFs will be removed from your account. Your progress on them stays in your history.', 'Delete', 'Cancel', true)) { try { await importer.deletePaper(p); papersCache = null; await data.refresh(); toast('Paper deleted'); route(); } catch (e) { toast('Could not delete: ' + (e.message || e)); } } }
  }));
}

function paperMock(p) {
  const its = itemsOfPaper(p.id);
  if (!its.length) return toast('No questions saved for this paper.');
  const comp = data.mockComponents(p.subject).find(c => c.component === p.component) || data.syllabus(p.subject)?.components.find(c => c.component === p.component);
  const minutes = comp?.duration_min || Math.max(10, Math.round(its.length * 1.5));
  const m = modal(`<h2>${esc(p.code)}</h2><p>${its.length} questions · ${its.reduce((a, i) => a + (i.marks || 1), 0)} marks · ${minutes} minutes</p>
    <p class="muted small">Questions are in paper order. Multiple-choice and numeric answers are marked automatically; written answers you mark yourself against the mark scheme at the end.</p>
    <button class="btn green" data-go>Start mock</button><button class="btn plain" data-x>Not now</button>`);
  m.el.querySelector('[data-go]').onclick = () => { m.close(true); sessionStorage.setItem('alq-mock', JSON.stringify({ ids: its.map(i => [i.id, i.marks || 1]), minutes, title: p.code })); go(`#/mock/${p.subject}/${p.component || 0}`); };
  m.el.querySelector('[data-x]').onclick = () => m.close();
}

function mockIntro(subject, compNo) {
  const comp = data.mockComponents(subject).find(c => c.component === compNo);
  const plan = data.buildMock(subject, comp);
  if (!plan.items.length) return toast('No questions for this paper yet. Import a paper first.');
  const scaled = Math.max(5, Math.round(comp.duration_min * plan.marks / comp.total_marks));
  const short = plan.marks < comp.total_marks;
  const m = modal(`<h2>Paper ${comp.component}: ${esc(comp.name)}</h2>
    <p>${plan.items.length} questions · ${plan.marks} marks · ${short ? scaled : comp.duration_min} minutes</p>
    ${short ? `<p class="muted small">The real paper is ${comp.total_marks} marks in ${comp.duration_min} minutes. You have enough questions for ${plan.marks} marks so far, so the time is scaled to match.</p>` : ''}
    <p class="muted small">Answers are only marked at the end. Leaving the exam ends it.</p>
    <button class="btn green" data-go>Start mock</button><button class="btn plain" data-x>Not now</button>`);
  m.el.querySelector('[data-go]').onclick = () => { m.close(true); sessionStorage.setItem('alq-mock', JSON.stringify({ ids: plan.items.map(i => [i.id, i._marks]), minutes: short ? scaled : comp.duration_min, title: `Paper ${compNo} mixed` })); go(`#/mock/${subject}/${compNo}`); };
  m.el.querySelector('[data-x]').onclick = () => m.close();
}

function startMock(subject, compNo) {
  let saved; try { saved = JSON.parse(sessionStorage.getItem('alq-mock')); } catch { /* */ }
  if (!saved) return go('#/mock');
  sessionStorage.removeItem('alq-mock');
  const items = saved.ids.map(([id, mk]) => { const it = data.itemById(id); return it && { ...it, _marks: mk }; }).filter(Boolean);
  const endAt = Date.now() + saved.minutes * 60000, startedAt = Date.now();
  const flags = new Set();
  let cur = 0, submitted = false;
  applyTheme();
  app.innerHTML = `<div class="lesson"><div class="lesson-top"><button class="iconbtn" data-quit>✕</button><b class="grow">${esc(saved.title || 'Mock')}</b><span class="timer" id="tm"></span></div>
    <div style="padding:0 16px"><div class="qnav" id="qn"></div></div><div class="lesson-body" id="mh" style="padding-bottom:120px"></div>
    <div class="footer"><div class="footer-in row"><button class="btn ghost" data-prev style="width:auto">‹</button><button class="btn ghost" data-flag style="width:auto">🚩</button><button class="btn" data-next>Next</button></div></div></div>`;
  const mh = $('#mh', app), qn = $('#qn', app);
  const hosts = [], ctls = [];
  items.forEach((it, i) => {
    const d = document.createElement('div'); d.className = 'hidden';
    d.insertAdjacentHTML('beforeend', `<div class="row"><span class="pill">Question ${i + 1}</span><span class="pill">[${it._marks} mark${it._marks > 1 ? 's' : ''}]</span></div>`);
    const q = document.createElement('div'); d.appendChild(q); mh.appendChild(d); hosts.push(d);
    const c = mountQuestion(q, it, { onChange: drawNav }); if (c.unlockAll) c.unlockAll(); ctls.push(c);
  });
  function answered(i) { const c = ctls[i]; if (items[i].type === 'selfmark') return !!String(c.response() || '').trim(); return c.isMulti ? c.response().some(x => x != null) : c.ready(); }
  function drawNav() { qn.innerHTML = items.map((_, i) => `<button class="${answered(i) ? 'ans' : ''} ${i === cur ? 'cur' : ''} ${flags.has(i) ? 'flag' : ''}" data-i="${i}">${i + 1}</button>`).join(''); $$('button', qn).forEach(b => (b.onclick = () => show(+b.dataset.i))); }
  function show(i) { cur = i; hosts.forEach((h2, k) => h2.classList.toggle('hidden', k !== i)); drawNav(); $('[data-next]', app).textContent = i === items.length - 1 ? 'Finish' : 'Next'; window.scrollTo(0, 0); }
  $('[data-prev]', app).onclick = () => cur > 0 && show(cur - 1);
  $('[data-flag]', app).onclick = () => { flags.has(cur) ? flags.delete(cur) : flags.add(cur); drawNav(); };
  $('[data-next]', app).onclick = () => (cur < items.length - 1 ? show(cur + 1) : submit());
  const tm = $('#tm', app);
  const tick = setInterval(() => { const left = endAt - Date.now(); tm.textContent = fmtTime(left); tm.classList.toggle('low', left < 5 * 60000); if (left <= 0) submit(true); }, 500);
  cleanup.push(() => clearInterval(tick));
  let allowLeave = false;
  const myHash = location.hash;
  leaveGuard = () => allowLeave || (history.pushState(null, '', myHash), confirmQuit(), false);
  async function confirmQuit() { if (await confirmBox('Leave the mock?', 'Your answers so far will be marked now.', 'Submit and leave', 'Keep going')) submit(); }
  $('[data-quit]', app).onclick = confirmQuit;
  async function submit(timeUp = false) {
    if (submitted) return;
    if (!timeUp) { const left = items.filter((_, i) => !answered(i)).length; if (left && !(await confirmBox('Submit your paper?', `${left} question${left > 1 ? 's are' : ' is'} unanswered.`, 'Submit', 'Go back'))) return; }
    submitted = true; allowLeave = true; clearInterval(tick);
    const results = items.map((it, i) => ({ it, ...markResponse(it, ctls[i].response()) }));
    const meta = { subject, compNo, title: saved.title, startedAt, timeUp };
    if (results.some(r => r.pending)) selfMarkMock(results, meta); else finishMock(results, meta);
  }
  show(0);
}

function selfMarkMock(results, meta) {
  const pend = results.filter(r => r.pending);
  applyTheme();
  app.innerHTML = `<main class="screen full"><h1>Mark your written answers</h1><p class="muted">Compare each answer with the mark scheme and pick the marks you'd get.</p>
    ${pend.map((r, k) => `<div class="card"><div class="row">${itemTag(r.it)}</div><div class="stem">${rich(r.it.stem)}</div>
      <p class="small"><b>Your answer:</b> ${r.response ? esc(r.response) : '<span class="muted">(blank)</span>'}</p>
      <div class="ms small">${answerHTML(r.it)}</div>
      <div class="row wrap" style="margin-top:8px">${Array.from({ length: r.total + 1 }, (_, m) => `<button class="key" data-k="${k}" data-m="${m}">${m}</button>`).join('')}<span class="muted small">/ ${r.total}</span></div></div>`).join('')}
    <button class="btn green" data-done>See my score</button></main>`;
  const picks = pend.map(() => null);
  $$('[data-k]', app).forEach(b => (b.onclick = () => { const k = +b.dataset.k; picks[k] = +b.dataset.m; $$(`[data-k="${k}"]`, app).forEach(x => x.classList.toggle('sel', x === b)); x_style(); }));
  function x_style() { $$('.key.sel', app).forEach(x => { x.style.background = 'var(--blue)'; x.style.color = '#fff'; }); $$('.key:not(.sel)', app).forEach(x => { x.style.background = ''; x.style.color = ''; }); }
  $('[data-done]', app).onclick = () => {
    pend.forEach((r, k) => { r.earned = picks[k] ?? 0; r.correct = r.earned === r.total; r.pending = false; });
    finishMock(results, meta);
  };
}

function finishMock(results, { subject, compNo, title, startedAt, timeUp }) {
  results.forEach(r => store.recordAnswer(r.it, r.correct, { mode: 'mock' }));
  const earned = results.reduce((s, r) => s + r.earned, 0), total = results.reduce((s, r) => s + r.total, 0);
  const p = total ? Math.round(earned / total * 100) : 0;
  const xp = Math.round(earned * 3);
  store.addXP(xp); store.markActiveDay();
  store.addMock({ id: 'm' + Date.now(), subject, component: compNo, title, score: earned, total, pct: p, date: Date.now(), sec: Math.round((Date.now() - startedAt) / 1000) });
  sound('done'); if (p >= 70) confetti();
  const band = p >= 80 ? 'A*/A range' : p >= 70 ? 'A/B range' : p >= 60 ? 'B/C range' : p >= 50 ? 'C/D range' : 'below D';
  const by = new Map(); results.forEach(r => { const k = r.it.topic; const v = by.get(k) || [0, 0]; v[0] += r.earned; v[1] += r.total; by.set(k, v); });
  app.innerHTML = `<main class="screen full"><div class="center"><div style="font-size:60px">${p >= 70 ? '🏆' : p >= 50 ? '📈' : '💪'}</div><h1>${earned} / ${total} marks</h1>
    <p class="muted">${timeUp ? 'Time\'s up. ' : ''}${p}% · roughly ${band} (a rough guide, not official grade boundaries) · +${xp} XP</p></div>
    <h3>By topic</h3>${[...by.entries()].sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1]).map(([t, [e, tt]]) => `<div class="mrow"><span class="t">${esc(t)} ${esc(data.topicTitle(subject, t))}</span><div class="bar ${e / tt >= .7 ? '' : 'gold'}"><i style="width:${pct(e / tt)}%"></i></div><span class="pc">${e}/${tt}</span></div>`).join('')}
    <h3>Your answers</h3>
    ${results.map((r, i) => `<details class="card"><summary class="row"><b class="grow">${r.correct ? '✅' : r.earned ? '🟡' : '❌'} ${esc(r.it.source === 'import' ? r.it.code : 'Question ' + (i + 1))}</b><span class="pill">${r.earned}/${r.total}</span></summary>
      ${itemTag(r.it)}<div class="stem">${rich(r.it.stem)}</div>${r.it.type === 'multistep' ? r.it.steps.map((s2, k) => `<p><b>Step ${k + 1}:</b> ${answerHTML(s2)}</p>`).join('') : `<div><b>Answer:</b> ${answerHTML(r.it)}</div>`}
      ${r.it.solution ? md('**Worked solution.** ' + r.it.solution) : ''}${r.it.explanation ? md('**Why:** ' + r.it.explanation) : ''}</details>`).join('')}
    <button class="btn green" onclick="location.hash='#/mock'">Done</button></main>`;
}

// ---------- find a question by its code ----------
async function renderFind(q) {
  const main = shell('mock', `<button class="iconbtn" onclick="location.hash='#/mock'">‹</button><h1>Find a question</h1>
    <form class="search" id="sf"><input class="field grow" name="q" value="${esc(q)}" autocomplete="off" autocapitalize="off"><button class="btn small" style="width:auto">Find</button></form><div id="res"><p class="muted small">Searching…</p></div>`);
  $('#sf', main).onsubmit = e => { e.preventDefault(); const v = new FormData(e.target).get('q').trim(); if (v) go('#/find/' + encodeURIComponent(v)); };
  const res = $('#res', main);
  const parsed = find.parseCode(q);
  if (!parsed.subject) { res.innerHTML = '<p class="muted">Include the subject code (9701, 9702 or 9709), the session and the paper, e.g. <b>Q1 9702/11/M/J/11</b> or <b>9702_s11_qp_11 Q1</b>.</p>'; return; }
  let html = '';
  // 1) your imported questions
  const papers = user ? await loadPapers() : [];
  const mine = papers.filter(p => p.subject === parsed.subject && (!parsed.session || find.normSession(p.session) === parsed.session) && parsed.readings.some(r => (!r.year || p.year === r.year) && (!r.paper || (p.component === r.paper.component && (r.paper.variant == null || p.variant === r.paper.variant)))));
  for (const p of mine.slice(0, 6)) {
    let its = itemsOfPaper(p.id);
    if (parsed.q) its = its.filter(i => Number(i.q) === parsed.q && (!parsed.part || String(i.part).toLowerCase() === parsed.part));
    html += `<div class="card"><b>${esc(p.code)}</b> <span class="muted small">your import</span>
      ${its.length ? its.slice(0, 20).map(i => `<div class="mrow"><span class="t">${esc(i.label || i.code)} · ${esc(i.topic)} ${esc(data.topicTitle(i.subject, i.topic))}</span><span class="pill">${i.marks} mk · diff ${i.difficulty}</span><button class="btn small" data-open="${i.id}" style="width:auto">Open</button></div>`).join('') : '<p class="muted small">That question is not in this paper.</p>'}</div>`;
  }
  // 2) the shared code index (topic and difficulty only)
  try {
    const r = await find.findPapers(parsed);
    if (r.error) html += `<p class="muted">${esc(r.error)}</p>`;
    for (const p of (r.papers || []).slice(0, 6)) {
      if (mine.some(m => m.component === p.component && m.variant === p.variant && m.year === p.year && find.normSession(m.session) === p.sess)) continue;
      let qs = await find.questionsFor(p.id);
      if (parsed.q) qs = qs.filter(x => find.qNum(x) === parsed.q && (!parsed.part || String(x.part).toLowerCase().startsWith(parsed.part)));
      html += `<div class="card"><b>${esc(find.paperLabel(p))}</b> <span class="muted small">index only · import the paper to practise these exact questions</span>${qs.slice(0, 40).map(x => {
        const code = x.qb_topics?.code || ''; const its = data.itemsFor(parsed.subject, code).filter(i => Math.abs(i.difficulty - (x.difficulty || 3)) <= 1); const nPrac = its.filter(i => i.source !== 'import').length;
        return `<div class="idxrow"><div class="row"><b class="grow">Q${esc(x.question_no)}${x.part ? '(' + esc(x.part) + ')' : ''}</b><span class="pill">${x.marks ?? '?'} mark${x.marks === 1 ? '' : 's'} · difficulty ${x.difficulty ?? '?'}/5</span></div>
          ${x.descriptor ? `<div>${esc(x.descriptor)}${x.question_type ? ` <span class="muted small">· ${esc(x.question_type)}</span>` : ''}</div>` : ''}
          <div class="muted small">Topic ${esc(code)} ${esc(x.qb_topics?.title || data.topicTitle(parsed.subject, code))}</div>
          ${its.length ? `<button class="btn small ghost" data-sim="${esc(code)}|${x.difficulty || 3}" style="margin-top:6px">Practise similar (${its.length - nPrac} past-paper, ${nPrac} practice)</button>` : ''}</div>`;
      }).join('') || '<p class="muted small">No matching question in the index.</p>'}
      ${p.qp_url ? `<p class="small"><a href="${esc(p.qp_url)}" target="_blank" rel="noopener">Question paper PDF</a>${p.ms_url ? ` · <a href="${esc(p.ms_url)}" target="_blank" rel="noopener">Mark scheme</a>` : ''}</p>` : ''}</div>`;
    }
  } catch (e) { console.info('index search failed', e); }
  res.innerHTML = html || `<p class="muted">Nothing found for that code yet. Import the paper to practise it here.</p><button class="btn green" onclick="location.hash='#/import'">Import a paper</button>`;
  $$('[data-open]', res).forEach(b => (b.onclick = () => { const it = data.itemById(b.dataset.open); const sim = data.itemsFor(it.subject, it.topic).filter(i => i.id !== it.id && Math.abs(i.difficulty - it.difficulty) <= 1); runSession({ title: it.code, items: [it, ...data.shuffle(sim).slice(0, 5)], mode: 'practice' }); }));
  $$('[data-sim]', res).forEach(b => (b.onclick = () => { const [code, d] = b.dataset.sim.split('|'); const sim = data.itemsFor(parsed.subject, code).filter(i => Math.abs(i.difficulty - +d) <= 1); runSession({ title: 'Similar questions', items: data.shuffle(sim).slice(0, 8), mode: 'practice' }); }));
}


// ---------- bulk import: a queue that keeps running while you use the rest of the app ----------
const bulk = { jobs: [], running: false, skipped: [], listeners: new Set(), wake: null };
function bulkChanged() { bulk.listeners.forEach(f => f()); const b = document.getElementById('bulkbar'); if (b) b.outerHTML = bulkBar(); }
function bulkBar() {
  if (!bulk.jobs.length) return '<div id="bulkbar"></div>';
  const done = bulk.jobs.filter(j => ['saved', 'check', 'failed', 'skipped'].includes(j.status)).length;
  return `<div id="bulkbar" class="card tap row" onclick="location.hash='#/import/bulk'"><span style="font-size:24px">${bulk.running ? '⏳' : '✅'}</span><div class="grow"><b>${bulk.running ? `Importing papers: ${done} of ${bulk.jobs.length} done` : `Bulk import finished: ${done} of ${bulk.jobs.length}`}</b>
    <div class="bar" style="margin-top:6px"><i style="width:${Math.round(done / bulk.jobs.length * 100)}%"></i></div></div><span>›</span></div>`;
}
const STATUS_LABEL = { queued: '⏸ Waiting', working: '⏳ Reading', saved: '✅ Saved', check: '⚠️ Saved, needs a check', failed: '❌ Failed', skipped: '⏭ Already imported' };

async function runBulk() {
  if (bulk.running) return;
  bulk.running = true; bulkChanged();
  try { if ('wakeLock' in navigator) bulk.wake = await navigator.wakeLock.request('screen'); } catch { /* not allowed */ }
  const existing = new Set((await loadPapers(true)).map(p => p.code));
  for (const job of bulk.jobs) {
    if (job.status !== 'queued') continue;
    if (job.skipExisting && existing.has(job.code)) { job.status = 'skipped'; bulkChanged(); continue; }
    job.status = 'working'; job.note = 'Starting…'; bulkChanged();
    try {
      const m = job.meta;
      const topics = data.topicTree(m.subject).flatMap(sec => (sec.children.length ? sec.children : [sec]));
      const result = await importer.extractPaper({ qpFile: job.qp, msFile: job.ms, meta: m, subjectName: data.subjectInfo(m.subject).name, topics, onStatus: t => { job.note = t; bulkChanged(); } });
      await applyIndex(result);
      const leaf = new Set(topics.map(t => t.code));
      const items = result.items.filter(it => it.stem || it.stemMedia || it.choices);
      await importer.savePaper(result, items);
      const flagged = items.filter(it => it.needsAnswer || !leaf.has(it.topic)).length;
      job.status = flagged ? 'check' : 'saved';
      job.note = `${items.length} questions${flagged ? `, ${flagged} to check` : ''}`;
    } catch (e) { job.status = 'failed'; job.note = e.message || String(e); }
    bulkChanged();
  }
  bulk.running = false;
  try { await bulk.wake?.release(); } catch { /* */ }
  papersCache = null; await data.refresh().catch(() => {});
  bulkChanged(); sound('done');
  const n = bulk.jobs.filter(j => j.status === 'saved' || j.status === 'check').length;
  toast(`Bulk import finished: ${n} paper${n === 1 ? '' : 's'} saved`);
}
// Use the shared code index's topic and difficulty where it has this paper.
async function applyIndex(result) {
  const m = result.meta;
  try {
    const idx = await find.findPapers({ subject: m.subject, session: m.session, readings: [{ year: m.year, paper: { component: m.component, variant: m.variant } }] });
    if (!idx.papers?.length) return;
    const qs = await find.questionsFor(idx.papers[0].id);
    result.items.forEach(it => { const x = qs.find(q => find.qNum(q) === it.q && (!q.part || String(q.part).toLowerCase().startsWith(String(it.part || '').toLowerCase()))); if (x) { if (x.qb_topics?.code) it.topic = x.qb_topics.code; if (x.difficulty) it.difficulty = x.difficulty; } });
  } catch { /* index is optional */ }
}

function renderBulk() {
  if (!user) { toast('Sign in first: imported papers are saved privately to your account.'); return go('#/auth/signin'); }
  applyTheme();
  const draw = () => {
    const jobs = bulk.jobs;
    app.innerHTML = `<main class="screen full"><button class="iconbtn" onclick="location.hash='#/mock'">✕</button><h1>Import many papers</h1>
      ${importer.getKey() ? '' : `<div class="card"><b>Add your OpenRouter key first</b><p class="muted small">It stays on this phone and is only sent to OpenRouter.</p><input class="field" id="okey" placeholder="sk-or-…" autocomplete="off"><button class="btn small green" id="okeysave" style="margin-top:8px">Save key</button></div>`}
      ${!jobs.length || !bulk.running ? `<p class="muted small">Pick all the question papers and mark schemes you want, in one go. The app pairs them by file name, like <b>9702_s23_qp_12.pdf</b> with <b>9702_s23_ms_12.pdf</b>, then reads and saves them one at a time.</p>
        <label class="btn ghost" style="position:relative">Choose PDFs<input type="file" id="bfiles" accept="application/pdf" multiple style="position:absolute;inset:0;opacity:0"></label>
        <div class="switch"><span>Skip papers I've already imported</span><input type="checkbox" id="bskip" checked></div>` : ''}
      ${bulk.skipped.length ? `<details class="card small"><summary><b>${bulk.skipped.length} file${bulk.skipped.length > 1 ? 's' : ''} left out</b></summary>${bulk.skipped.map(p => `<div class="mrow"><span class="t">${esc(p.name)}</span></div><div class="muted small" style="margin:-6px 0 6px">${esc(p.reason)}</div>`).join('')}</details>` : ''}
      ${jobs.length ? `<h3>${jobs.length} paper${jobs.length > 1 ? 's' : ''}</h3>${jobs.map(j => `<div class="card"><div class="row"><b class="grow">${esc(j.code)}</b><span class="pill">${j.ms ? 'with mark scheme' : 'no mark scheme'}</span></div>
          <div class="small">${STATUS_LABEL[j.status]}${j.note ? ` · <span class="muted">${esc(j.note)}</span>` : ''}</div></div>`).join('')}` : ''}
      ${jobs.some(j => j.status === 'queued') && !bulk.running ? `<button class="btn green" id="bgo">Import ${jobs.filter(j => j.status === 'queued').length} paper${jobs.filter(j => j.status === 'queued').length > 1 ? 's' : ''}</button>
        <p class="muted small center">Keep the app open while it runs. You can use the rest of the app meanwhile; the screen stays on.</p>` : ''}
      ${bulk.running ? '<p class="muted small center">Keep the app open. You can carry on learning; progress shows on the Papers tab.</p><button class="btn ghost" onclick="location.hash=\'#/\'">Learn while it runs</button>' : ''}
      ${!bulk.running && jobs.length && !jobs.some(j => j.status === 'queued') ? '<button class="btn green" onclick="location.hash=\'#/mock\'">See my papers</button>' : ''}
    </main>`;
    $('#okeysave', app)?.addEventListener('click', () => { const v = $('#okey', app).value.trim(); if (!v) return; importer.setKey(v); toast('Key saved on this phone'); draw(); });
    $('#bfiles', app)?.addEventListener('change', e => {
      const { jobs: found, problems } = importer.pairFiles([...e.target.files]);
      const skip = $('#bskip', app)?.checked !== false;
      bulk.jobs = found.map(j => ({ ...j, status: 'queued', note: '', skipExisting: skip }));
      bulk.skipped = problems;
      draw();
    });
    $('#bskip', app)?.addEventListener('change', e => bulk.jobs.forEach(j => { if (j.status === 'queued') j.skipExisting = e.target.checked; }));
    $('#bgo', app)?.addEventListener('click', () => { if (!importer.getKey()) return toast('Add your OpenRouter key first.'); runBulk(); draw(); });
  };
  const redraw = () => { if (location.hash === '#/import/bulk') draw(); };
  bulk.listeners.add(redraw); cleanup.push(() => bulk.listeners.delete(redraw));
  draw();
}

async function reviewSavedPaper(p) {
  try {
    const result = await importer.loadPaperForReview(p);
    const topics = data.topicTree(p.subject).flatMap(sec => (sec.children.length ? sec.children : [sec]));
    renderImportReview(result, topics, { existing: true });
  } catch (e) { toast('Could not open this paper: ' + (e.message || e)); }
}

// ---------- importing a paper ----------
function renderImport() {
  if (!user) { toast('Sign in first: imported papers are saved privately to your account.'); return go('#/auth/signin'); }
  const s = subj();
  applyTheme();
  app.innerHTML = `<main class="screen full"><button class="iconbtn" onclick="location.hash='#/mock'">✕</button><h1>Import a paper</h1>
    <button class="btn ghost" onclick="location.hash='#/import/bulk'" style="margin-bottom:10px">Import many papers at once</button>
    <p class="muted small">Pick a question paper PDF from your phone, and its mark scheme if you have it. The app reads each question with your own OpenRouter key, cuts out the diagrams, links the answers and saves it all privately to your account.</p>
    ${importer.getKey() ? '' : `<div class="card"><b>Add your OpenRouter key first</b><p class="muted small">It stays on this phone and is only sent to OpenRouter.</p><input class="field" id="okey" placeholder="sk-or-…" autocomplete="off"><button class="btn small green" id="okeysave" style="margin-top:8px">Save key</button></div>`}
    <label class="lbl">Subject</label><select class="field" id="isub">${data.SUBJECTS.map(x => `<option value="${x.code}" ${x.code === s.code ? 'selected' : ''}>${x.name} (${x.code})</option>`).join('')}</select>
    <label class="lbl">Question paper (PDF)</label><input class="field" type="file" id="iqp" accept="application/pdf">
    <label class="lbl">Mark scheme (PDF, optional)</label><input class="field" type="file" id="ims" accept="application/pdf">
    <div class="grid2"><div><label class="lbl">Session</label><select class="field" id="isess"><option value="s">May/June</option><option value="w">Oct/Nov</option><option value="m">Feb/March</option></select></div>
      <div><label class="lbl">Year</label><input class="field" id="iyear" inputmode="numeric" placeholder="2023"></div>
      <div><label class="lbl">Paper</label><input class="field" id="icomp" inputmode="numeric" placeholder="1"></div>
      <div><label class="lbl">Variant</label><input class="field" id="ivar" inputmode="numeric" placeholder="1"></div></div>
    <p class="small muted">Code: <b id="icode">–</b></p>
    <p class="err" id="ierr"></p><p class="importlog" id="ilog"></p>
    <button class="btn green" id="igo">Read the paper</button></main>`;
  $('#okeysave', app)?.addEventListener('click', () => { const v = $('#okey', app).value.trim(); if (!v) return; importer.setKey(v); toast('Key saved on this phone'); renderImport(); });
  const f = { sub: $('#isub', app), sess: $('#isess', app), year: $('#iyear', app), comp: $('#icomp', app), vr: $('#ivar', app) };
  const meta = () => ({ subject: f.sub.value, session: f.sess.value, year: +f.year.value || null, component: +f.comp.value || null, variant: f.vr.value ? +f.vr.value : null });
  const showCode = () => { const m = meta(); $('#icode', app).textContent = m.year && m.component ? importer.canonicalCode(m) : '–'; };
  Object.values(f).forEach(x => (x.oninput = x.onchange = showCode));
  $('#iqp', app).onchange = e => {
    const file = e.target.files[0]; if (!file) return;
    const m = importer.metaFromName(file.name);
    if (m.subject) f.sub.value = m.subject; if (m.session) f.sess.value = m.session; if (m.year) f.year.value = m.year; if (m.component) f.comp.value = m.component; if (m.variant != null) f.vr.value = m.variant;
    showCode();
  };
  $('#igo', app).onclick = async () => {
    const err = $('#ierr', app), log = $('#ilog', app), btn = $('#igo', app); err.textContent = '';
    const qp = $('#iqp', app).files[0], ms = $('#ims', app).files[0], m = meta();
    if (!importer.getKey()) return (err.textContent = 'Add your OpenRouter key first.');
    if (!qp) return (err.textContent = 'Pick the question paper PDF.');
    if (!m.year || !m.component) return (err.textContent = 'Fill in the year and paper number so the questions get the right codes.');
    btn.disabled = true; btn.textContent = 'Working…';
    let leave = false; leaveGuard = () => leave || confirm('Stop importing this paper?');
    try {
      const subjectName = data.subjectInfo(m.subject).name;
      const topics = data.topicTree(m.subject).flatMap(sec => (sec.children.length ? sec.children : [sec]));
      const result = await importer.extractPaper({ qpFile: qp, msFile: ms, meta: m, subjectName, topics, onStatus: t => (log.textContent = t) });
      await applyIndex(result);
      leave = true; leaveGuard = null;
      renderImportReview(result, topics);
    } catch (e) {
      leave = true; leaveGuard = null;
      err.textContent = e.message || String(e); btn.disabled = false; btn.textContent = 'Try again'; log.textContent = '';
    }
  };
}

async function renderImportReview(result, topics, { existing = false } = {}) {
  applyTheme();
  const items = result.items;
  const shown = await importer.signImages(items).catch(() => items);
  const leafCodes = new Set(topics.map(t => t.code));
  const draw = () => {
    app.innerHTML = `<main class="screen full"><h1>Check ${esc(result.code)}</h1>
      <p class="muted small">${existing ? `${items.length} questions saved` : `${items.length} questions found${result.answersFound ? `, ${result.answersFound} mark scheme answers read` : ', no mark scheme'}`}. Fix any topic, difficulty or answer, delete anything that isn't a question, then save.</p>
      ${items.map((it, i) => `<div class="revitem ${it.needsAnswer || !leafCodes.has(it.topic) ? 'warn' : ''}" data-i="${i}">
        <div class="row wrap"><span class="pill code">${esc(it.code)}</span><span class="pill">${esc(it.type)}</span><span class="pill">${it.marks} mk</span><span class="grow"></span><button class="iconbtn" data-del="${i}" aria-label="Delete">🗑</button></div>
        <div class="stem">${it.context?.text ? `<div class="muted small">${rich(it.context.text)}</div>` : ''}${rich(shown[i].stem)}${shown[i].stemMedia ? rich(shown[i].stemMedia) : ''}
          ${it.type === 'mcq' ? `<ol type="A">${shown[i].choices.map(c => `<li>${rich(c, true)}</li>`).join('')}</ol>` : ''}</div>
        <div class="row wrap small" style="margin-top:6px">
          <select data-topic="${i}">${!leafCodes.has(it.topic) ? `<option value="${esc(it.topic)}">? ${esc(it.topic)}</option>` : ''}${topics.map(t => `<option value="${esc(t.code)}" ${t.code === it.topic ? 'selected' : ''}>${esc(t.code)} ${esc(t.title)}</option>`).join('')}</select>
          <select data-diff="${i}">${[1, 2, 3, 4, 5].map(d => `<option ${d === it.difficulty ? 'selected' : ''}>${d}</option>`).join('')}</select>
          ${it.type === 'mcq' ? `<span>Answer</span><select data-ans="${i}"><option value="">?</option>${it.choices.map((_, k) => `<option value="${k}" ${k === it.answer ? 'selected' : ''}>${esc(it.labels?.[k] || 'ABCD'[k])}</option>`).join('')}</select>`
            : it.type === 'numeric' ? `<span>Answer</span><input data-num="${i}" value="${esc(it.answer)}" size="8"> ${esc(it.unit_label || '')}`
            : `<span class="${it.needsAnswer ? '' : 'muted'}">${it.needsAnswer ? '⚠ no mark scheme answer' : 'self-marked'}</span>`}
        </div></div>`).join('')}
      <button class="btn green" data-save>Save ${items.length} questions</button><button class="btn plain" data-cancel>${existing ? 'Close without changes' : 'Discard'}</button></main>`;
    $$('[data-del]', app).forEach(b => (b.onclick = () => { const i = +b.dataset.del; items.splice(i, 1); shown.splice(i, 1); draw(); }));
    $$('[data-topic]', app).forEach(x => (x.onchange = () => (items[+x.dataset.topic].topic = x.value)));
    $$('[data-diff]', app).forEach(x => (x.onchange = () => { const it = items[+x.dataset.diff]; it.difficulty = +x.value; it.xp = 10 + 5 * (it.difficulty - 1); }));
    $$('[data-ans]', app).forEach(x => (x.onchange = () => { const it = items[+x.dataset.ans]; it.answer = x.value === '' ? null : +x.value; it.needsAnswer = it.answer == null; }));
    $$('[data-num]', app).forEach(x => (x.onchange = () => { const it = items[+x.dataset.num]; const v = parseFloat(x.value); if (isFinite(v)) it.answer = v; }));
    $('[data-cancel]', app).onclick = async () => { if (existing) return go('#/mock'); if (await confirmBox('Discard this import?', 'Nothing will be saved.', 'Discard', 'Keep checking', true)) go('#/mock'); };
    $('[data-save]', app).onclick = async e => {
      const missing = items.filter(it => it.type === 'mcq' && it.answer == null).length;
      if (missing && !(await confirmBox('Some answers are missing', `${missing} multiple-choice question${missing > 1 ? 's have' : ' has'} no answer and won't appear in lessons until you add one.`, 'Save anyway', 'Go back'))) return;
      e.target.disabled = true; e.target.textContent = 'Saving…';
      try {
        await importer.savePaper(result, items.map(it => ({ ...it, needsAnswer: (it.type === 'mcq' && it.answer == null) || (it.type === 'selfmark' && !it.markscheme) || undefined })));
        papersCache = null; await data.refresh();
        toast('Saved ' + result.code); store.set({ subject: result.meta.subject }); go('#/mock');
      } catch (ex) { toast('Could not save: ' + (ex.message || ex)); e.target.disabled = false; e.target.textContent = 'Save'; }
    };
  };
  draw();
}
// ---------- progress dashboard ----------
function renderStats() {
  const st = store.get();
  const att = st.attempts;
  const acc = att.length ? att.filter(a => a.ok).length / att.length : 0;
  const days = [...Array(7)].map((_, i) => { const d = new Date(Date.now() - (6 - i) * 86400000); return { k: store.today(d), l: d.toLocaleDateString([], { weekday: 'short' }).slice(0, 2) }; });
  const vals = days.map(d => st.daily[d.k] || 0), max = Math.max(st.goal, ...vals);
  const W = 320, H = 140, bw = 30, gap = (W - bw * 7) / 8;
  const chart = `<svg class="chart" viewBox="0 0 ${W} ${H + 20}">${vals.map((v, i) => { const bh = Math.max(3, v / max * H); const x = gap + i * (bw + gap); return `<rect x="${x}" y="${H - bh}" width="${bw}" height="${bh}" rx="6" fill="${v >= st.goal ? 'var(--gold)' : 'var(--accent)'}" opacity="${v ? 1 : .25}"/><text x="${x + bw / 2}" y="${H + 15}" text-anchor="middle">${days[i].l}</text>${v ? `<text x="${x + bw / 2}" y="${H - bh - 4}" text-anchor="middle">${v}</text>` : ''}`; }).join('')}<line x1="0" x2="${W}" y1="${H - st.goal / max * H}" y2="${H - st.goal / max * H}" stroke="var(--gold)" stroke-dasharray="4 4"/></svg>`;
  const subjRows = data.SUBJECTS.map(s => { const its = data.itemsFor(s.code); const m = store.mastery(its); const seen = its.filter(i => st.items[i.id]).length; return `<div class="mrow"><span class="t">${s.icon} ${s.name} <span class="muted small">${seen}/${its.length} seen</span></span><div class="bar"><i style="width:${pct(m)}%;background:${s.color}"></i></div><span class="pc">${pct(m)}%</span></div>`; }).join('');
  const s = subj();
  const topics = data.topicTree(s.code).flatMap(sec => (sec.children.length ? sec.children : [sec])).map(t => ({ t, its: data.itemsFor(s.code, t.code) })).filter(x => x.its.length);
  const main = shell('stats', `<h1>Progress</h1>
    <div class="grid2"><div class="statcard"><span class="e">🔥</span><div><b>${store.currentStreak()}</b><small>day streak</small></div></div>
      <div class="statcard"><span class="e">💎</span><div><b>${st.xp}</b><small>total XP</small></div></div>
      <div class="statcard"><span class="e">🎯</span><div><b>${pct(acc)}%</b><small>accuracy</small></div></div>
      <div class="statcard"><span class="e">✍️</span><div><b>${att.length}</b><small>answers</small></div></div>
      <div class="statcard"><span class="e">👑</span><div><b>${Object.values(st.units).reduce((a, u) => a + u.crowns, 0)}</b><small>lesson levels</small></div></div>
      <div class="statcard"><span class="e">🏅</span><div><b>${st.streak.best}</b><small>best streak</small></div></div></div>
    <div class="card"><div class="row"><b class="grow">XP this week</b><span class="muted small">goal ${st.goal}/day</span></div>${chart}</div>
    <div class="card"><b>Mastery by subject</b>${subjRows}</div>
    <div class="card"><b>${s.name} topics</b>${topics.length ? topics.map(({ t, its }) => { const m = store.mastery(its); return `<div class="mrow"><span class="t">${esc(t.code)} ${esc(t.title)}</span><div class="bar"><i style="width:${pct(m)}%"></i></div><span class="pc">${pct(m)}%</span></div>`; }).join('') : '<p class="muted small">No questions yet.</p>'}</div>
    ${examCard(s)}
    ${st.mocks.length ? `<div class="card"><b>Recent mocks</b>${st.mocks.slice(0, 6).map(m => `<div class="mrow"><span class="t">${data.subjectInfo(m.subject)?.short} P${m.component} · ${new Date(m.date).toLocaleDateString()}</span><div class="bar"><i style="width:${m.pct}%"></i></div><span class="pc">${m.pct}%</span></div>`).join('')}</div>` : ''}`);
  void main;
}

function examCard(s) {
  const C = cov(s.code);
  if (!C) return `<div class="card"><b>Where the marks are</b><p class="muted small">Loading the past-paper index…</p></div>`;
  const leaves = data.topicTree(s.code).flatMap(sec => (sec.children.length ? sec.children : [sec]));
  const rows = leaves.map(t => ({ t, c: find.topicCoverage(C, t.code), m: store.mastery(data.itemsFor(s.code, t.code)) })).filter(x => x.c.n).sort((a, b) => b.c.marks - a.c.marks);
  if (!rows.length) return '';
  const top = rows[0].c.share;
  // topics worth the most marks where you're weakest
  const focus = rows.slice(0, 15).filter(x => x.m < 0.5).slice(0, 3);
  return `<div class="card"><b>Where the marks are</b><p class="muted small">Share of ${s.name} marks per topic across ${C.paperCount} past papers (${C.from} to ${C.to}). The bar is exam weight; the % on the right is your mastery.</p>
    ${focus.length ? `<p class="small">Worth focusing on: ${focus.map(x => `<b>${esc(x.t.code)} ${esc(x.t.title)}</b>`).join(', ')}.</p>` : ''}
    ${rows.slice(0, 12).map(x => `<div class="mrow"><span class="t">${esc(x.t.code)} ${esc(x.t.title)} <span class="muted small">${sharePct(x.c.share)}%</span></span><div class="bar gold"><i style="width:${Math.round(x.c.share / top * 100)}%"></i></div><span class="pc">${pct(x.m)}%</span></div>`).join('')}
    ${rows.length > 12 ? `<details><summary class="small">All ${rows.length} topics</summary>${rows.slice(12).map(x => `<div class="mrow"><span class="t">${esc(x.t.code)} ${esc(x.t.title)} <span class="muted small">${sharePct(x.c.share)}%</span></span><div class="bar gold"><i style="width:${Math.round(x.c.share / top * 100)}%"></i></div><span class="pc">${pct(x.m)}%</span></div>`).join('')}</details>` : ''}</div>`;
}

// ---------- profile & settings ----------
function syncLabel() { const s = supa.syncStatus(); return !user ? 'Not signed in' : s.state === 'syncing' ? 'Syncing…' : s.state === 'error' ? 'Sync failed, will retry' : s.at ? 'Synced ' + new Date(s.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'Signed in'; }
function renderProfile() {
  const st = store.get(), src = data.contentSource();
  const main = shell('me', `<h1>Me</h1>
    <div class="card">${user ? `<b>${esc(user.email)}</b><div class="muted small" id="syncdot">${syncLabel()}</div>
      <div class="row" style="margin-top:10px"><button class="btn small ghost" data-sync>Sync now</button><button class="btn small plain" data-out>Sign out</button></div>`
      : `<b>Not signed in</b><p class="muted small">Progress is only saved on this phone. Sign in to back it up and use it anywhere.</p><div class="row"><button class="btn small green" data-in>Sign in</button><button class="btn small ghost" data-up>Create account</button></div>`}</div>
    <div class="card"><h3>Settings</h3>
      <div class="switch"><span>Daily goal</span><select class="field" data-goal style="width:auto">${[[10, 'Casual · 10 XP'], [20, 'Regular · 20 XP'], [30, 'Serious · 30 XP'], [50, 'Intense · 50 XP'], [100, 'Exam crunch · 100 XP']].map(([v, l]) => `<option value="${v}" ${st.goal === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="switch"><span>Hearts<br><span class="muted small">Lose a heart for each mistake</span></span><input type="checkbox" data-hearts ${st.heartsOn ? 'checked' : ''}></div>
      <div class="switch"><span>Sound effects</span><input type="checkbox" data-sound ${st.sound ? 'checked' : ''}></div>
      <div class="switch" style="border:0"><span>Subject</span><button class="btn small ghost" data-subj>${subj().name}</button></div></div>
    <div class="card"><h3>Questions</h3><p class="muted small">${src.mine} from your imported papers, ${src.practice} practice questions written by Claude${src.loadedAt ? '. Updated ' + new Date(src.loadedAt).toLocaleString() : ''}.</p>
      <div class="switch"><span>Show<br><span class="muted small">Practice questions are marked ✏️; past-paper ones show their code</span></span><select class="field" data-showsel style="width:auto">${[['both', 'All questions'], ['papers', 'Past papers only'], ['practice', 'Practice only']].map(([k, l]) => `<option value="${k}" ${data.showing() === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <button class="btn small ghost" data-refresh style="margin-top:10px">Check for new questions</button></div>
    <div class="card"><h3>Paper import</h3><p class="muted small">Your OpenRouter key reads the papers you import. It's kept only on this phone.</p>
      <label class="lbl">OpenRouter key</label><input class="field" data-key type="password" placeholder="${importer.getKey() ? 'Saved on this phone' : 'sk-or-…'}" autocomplete="off">
      <label class="lbl">Model</label><input class="field" data-model value="${esc(importer.getModel())}" autocomplete="off" autocapitalize="off">
      <div class="row" style="margin-top:10px"><button class="btn small green" data-savekey>Save</button>${importer.getKey() ? '<button class="btn small plain" data-clearkey>Remove key</button>' : ''}</div></div>
    <div class="card"><h3>Install on your phone</h3><p class="muted small">In Chrome, open the ⋮ menu and tap <b>Add to Home screen</b> or <b>Install app</b>. It then opens full screen like a normal app.</p>
      <button class="btn small green hidden" data-install>Install now</button></div>
    <button class="btn plain" data-reset style="color:var(--red)">Reset all progress</button>`);
  $('[data-in]', main)?.addEventListener('click', () => go('#/auth/signin'));
  $('[data-up]', main)?.addEventListener('click', () => go('#/auth/signup'));
  $('[data-out]', main)?.addEventListener('click', async () => { await supa.push(true); await supa.signOut(); user = null; papersCache = null; data.clearCache(); data.setItems([]); toast('Signed out. Progress stays on this phone.'); route(); });
  $('[data-sync]', main)?.addEventListener('click', async () => { try { await supa.pull(); toast('Synced'); route(); } catch (e) { toast('Sync failed: ' + (e.message || e)); } });
  $('[data-showsel]', main).onchange = e => { data.setShowing(e.target.value); route(); };
  $('[data-savekey]', main).onclick = () => { const k = $('[data-key]', main).value.trim(); if (k) importer.setKey(k); importer.setModel($('[data-model]', main).value.trim()); toast('Saved on this phone'); route(); };
  $('[data-clearkey]', main)?.addEventListener('click', () => { importer.setKey(''); toast('Key removed'); route(); });
  $('[data-goal]', main).onchange = e => store.set({ goal: +e.target.value });
  $('[data-hearts]', main).onchange = e => { store.set({ heartsOn: e.target.checked }); refreshTopbar(); };
  $('[data-sound]', main).onchange = e => store.set({ sound: e.target.checked });
  $('[data-subj]', main).onclick = () => renderSubjectPicker(false);
  $('[data-refresh]', main).onclick = async e => { e.target.disabled = true; e.target.textContent = 'Checking…'; const ok = await data.refresh(); toast(ok ? 'Question bank updated' : 'No new questions found yet'); route(); };
  $('[data-reset]', main).onclick = async () => { if (await confirmBox('Reset all progress?', 'XP, streaks, levels and review history will be wiped on this phone and in your account.', 'Reset', 'Cancel', true)) { store.reset(); toast('Progress reset'); route(); } };
  if (deferredInstall) { const b = $('[data-install]', main); b.classList.remove('hidden'); b.onclick = async () => { deferredInstall.prompt(); deferredInstall = null; b.classList.add('hidden'); }; }
}

// ---------- PWA ----------
let deferredInstall = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredInstall = e; });
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));

boot().catch(e => { console.error(e); app.innerHTML = `<div class="welcome"><h2>Something went wrong</h2><p class="muted">${esc(e.message || e)}</p><button class="btn" onclick="location.reload()">Reload</button></div>`; });
