// Offline support: app files are cached; network first for the page so updates arrive quickly.
const VERSION = 'alq-v7';
const CORE = ['./', 'index.html', 'css/app.css', 'js/main.js', 'js/store.js', 'js/data.js', 'js/supa.js', 'js/config.js', 'js/question.js',
  'js/marking.js', 'js/render.js', 'js/ui.js', 'js/find.js', 'js/importer.js', 'data/9701.json', 'data/9702.json', 'data/9709.json', 'data/sample.json', 'manifest.webmanifest', 'icons/icon-192.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  const signedImg = url.hostname.endsWith('supabase.co') && url.pathname.includes('/storage/v1/object/sign/') && !url.pathname.endsWith('.pdf');
  if (e.request.method !== 'GET' || (url.hostname.endsWith('supabase.co') && !signedImg)) return; // never cache API calls
  const sameOrigin = url.origin === location.origin;
  const cdn = /jsdelivr|esm\.sh|fonts\.(googleapis|gstatic)/.test(url.hostname);
  if (!sameOrigin && !cdn && !signedImg) return;
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    try {
      // same-origin files are revalidated every time so updates show at once
      const res = await fetch(e.request, sameOrigin ? { cache: 'no-cache' } : undefined);
      if (res.ok && (sameOrigin || res.type === 'cors' || res.type === 'opaque')) cache.put(e.request, res.clone());
      return res;
    } catch {
      const hit = await cache.match(e.request, { ignoreSearch: sameOrigin });
      if (hit) return hit;
      if (e.request.mode === 'navigate') return cache.match('index.html');
      throw new Error('offline');
    }
  })());
});
