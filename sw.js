/* APEX GT — local asset cache service worker for smooth low-end & offline play */
const CACHE_NAME = 'apexgt-cache-v3';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './icon.svg',
  './js/math.js?v=3.1',
  './js/track.js?v=3.1',
  './js/physics.js?v=3.1',
  './js/glutil.js?v=3.1',
  './js/shaders.js?v=3.1',
  './js/r_props.js?v=3.1',
  './js/r_pbr.js?v=3.1',
  './js/r_atlas.js?v=3.1',
  './js/r_car.js?v=3.1',
  './js/r_world.js?v=3.1',
  './js/renderer.js?v=3.1',
  './js/audio.js?v=3.1',
  './js/hud.js?v=3.1',
  './js/ui.js?v=3.1',
  './js/game.js?v=3.1'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req).then((res) => {
        if (res && res.status === 200) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      }).catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
