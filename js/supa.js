import { SUPABASE_URL, SUPABASE_KEY, PROGRESS_TABLE } from './config.js';
import * as store from './store.js';

let client = null, ready = null;
export async function sb() {
  if (client) return client;
  if (!ready) ready = import('https://esm.sh/@supabase/supabase-js@2').then(m => {
    client = m.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'alq-auth' } });
    return client;
  }).catch(e => { ready = null; throw e; });
  return ready;
}

export async function currentUser() {
  try { const c = await sb(); const { data } = await c.auth.getSession(); return data.session?.user || null; } catch { return null; }
}
export async function signIn(email, password) {
  const c = await sb();
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data.user;
}
export async function signUp(email, password) {
  const c = await sb();
  const { data, error } = await c.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
  if (error) throw error;
  return data; // data.session is null when email confirmation is required
}
export async function resetPassword(email) {
  const c = await sb();
  const { error } = await c.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) throw error;
}
export async function signOut() { try { const c = await sb(); await c.auth.signOut(); } catch { /* offline */ } }

// ---------- progress sync ----------
let pushTimer = null, lastSync = 0, syncState = 'idle';
const syncListeners = new Set();
export function onSync(fn) { syncListeners.add(fn); }
function setSync(s) { syncState = s; syncListeners.forEach(f => f(s, lastSync)); }
export function syncStatus() { return { state: syncState, at: lastSync }; }

export async function pull() {
  const user = await currentUser(); if (!user) return false;
  const c = await sb();
  setSync('syncing');
  const { data, error } = await c.from(PROGRESS_TABLE).select('state, updated_at').eq('user_id', user.id).maybeSingle();
  if (error) { setSync('error'); throw error; }
  if (data?.state) store.replace(store.merge(store.get(), data.state));
  await push(true);
  return true;
}
export async function push(now = false) {
  clearTimeout(pushTimer);
  const run = async () => {
    const user = await currentUser(); if (!user) return;
    try {
      setSync('syncing');
      const c = await sb();
      const { error } = await c.from(PROGRESS_TABLE).upsert({ user_id: user.id, state: store.get(), updated_at: new Date().toISOString() });
      if (error) throw error;
      lastSync = Date.now(); setSync('ok');
    } catch (e) { console.warn('sync failed', e); setSync('error'); }
  };
  if (now) return run();
  pushTimer = setTimeout(run, 2500);
}
