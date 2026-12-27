/*
 * Makes PenguLab installable and shows a page of its own when the server is away.
 * Only files with a version in their address (?v=…) are kept. Pages, live values and
 * everything behind the login always come from the server and are never stored.
 */
const CACHE = 'pengulab-files-1', OFFLINE = 'offline.html';
self.addEventListener('install', event => event.waitUntil(caches.open(CACHE).then(c => c.add(new Request(OFFLINE, {cache: 'reload'}))).then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('pengulab-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (request.mode === 'navigate') { event.respondWith(fetch(request).catch(() => caches.match(OFFLINE))); return; }
  if (!/\/assets\//.test(url.pathname) || !url.searchParams.has('v')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE), hit = await cache.match(request); if (hit) return hit;
    const response = await fetch(request);
    if (response.ok) {
      const copy = response.clone();
      event.waitUntil((async () => {
        // Files of the previous version are not needed any more.
        for (const old of await cache.keys()) { const o = new URL(old.url); if (o.pathname === url.pathname && o.search !== url.search) await cache.delete(old); }
        await cache.put(request, copy);
      })().catch(() => {}));
    }
    return response;
  })());
});
