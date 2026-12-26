// Network first, so a push shows up without a version bump. Cache is the offline fallback.
const CACHE = 'happy-hour-v2';
const FILES = ['./', 'style.css', 'app.js', 'rota.js', 'manifest.json', 'apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => e.waitUntil(caches.delete('happy-hour-v1').then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(load(e.request));
});

async function load(request) {
  const cache = await caches.open(CACHE);
  const network = fetch(request.url, { cache: 'no-cache' }).then(async (res) => {
    if (res.ok) await cache.put(request, res.clone());
    return res;
  });
  const saved = await cache.match(request, { ignoreSearch: true });
  if (!saved) return network;
  network.catch(() => {});
  const slow = new Promise((done) => setTimeout(done, 4000, saved));
  return Promise.race([network.catch(() => saved), slow]);
}
