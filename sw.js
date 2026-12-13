// Service worker: carga la app y los datos del estadio una vez y funciona sin señal.
const V = 'rg-v8';
const SHELL = ['./', 'index.html', 'app.css', 'config.js', 'manifest.webmanifest', 'datos/estadio.json', 'vendor/supabase.js',
  'js/app.js', 'js/model.js', 'js/reparto.js', 'js/backend.js', 'js/mapa.js', 'icons/icon.svg', 'icons/gorila.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: 'reload' }))))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
// Stale-while-revalidate para todo lo del mismo origen; lo demás (Supabase) pasa directo.
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  if (u.pathname.endsWith('/config.js')) { e.respondWith(fetch(r).catch(() => caches.match(r, { ignoreSearch: true }))); return; }
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(r, { ignoreSearch: true });
    const red = fetch(r, { cache: 'no-cache' }).then(x => { if (x.ok) c.put(r, x.clone()); return x; }).catch(() => null);
    return hit || (await red) || (r.mode === 'navigate' ? c.match('index.html') : Response.error());
  }));
});
