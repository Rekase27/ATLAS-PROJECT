// ATLAS — release-scoped shell cache; never caches vault contents.
const BASE = new URL('./', self.location).pathname;
const PREFIX = `atlas-shell:${BASE}:`;
const CACHE = PREFIX + '__BUILD_VERSION__';
const BUILD_ASSETS = [];
const PRECACHE = ['', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/apple-touch-icon.png', ...BUILD_ASSETS].map(p => BASE + p);

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache =>
    cache.addAll(PRECACHE.map(url => new Request(new URL(url, self.location), { cache: 'reload' })))
  ));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))
  )));
});

// Do not activate over other open editors. The current editor requests this only after flushing.
self.addEventListener('message', event => {
  if (event.data?.type !== 'ATLAS_APPLY_UPDATE') return;
  event.waitUntil((async () => {
    const clients = (await self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .filter(c => new URL(c.url).origin === self.location.origin && new URL(c.url).pathname.startsWith(BASE));
    if (clients.length !== 1 || clients[0].id !== event.source?.id) {
      event.ports[0]?.postMessage({ ok: false });
      return;
    }
    event.ports[0]?.postMessage({ ok: true });
    await self.skipWaiting();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  if (req.mode === 'navigate') {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(BASE)) || fetch(req)));
    return;
  }
  if (PRECACHE.includes(url.pathname) && !url.search) {
    event.respondWith(caches.open(CACHE).then(async cache => (await cache.match(req)) || fetch(req)));
  }
});
