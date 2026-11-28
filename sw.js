const CACHE_NAME = 'nutriai-v4-offline-v1';
const CDN_CACHE = 'nutriai-v4-cdn-v1';

const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.json',
  './icon-180.png',
  './icon-512.png',
  './js/storage.js',
  './js/ai.js',
  './js/avatar.js',
  './js/app.js'
];

const CACHEABLE_CDN_HOSTS = [
  'cdn.tailwindcss.com',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'unpkg.com'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  const valid = new Set([CACHE_NAME, CDN_CACHE]);
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => !valid.has(key)).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const url = new URL(event.request.url);

  // Cache trusted CDN resources (Tailwind, Google Fonts, html5-qrcode) for full offline styling
  if (url.origin !== self.location.origin) {
    if (CACHEABLE_CDN_HOSTS.some((h) => url.hostname.includes(h))) {
      event.respondWith(
        caches.open(CDN_CACHE).then((cache) =>
          cache.match(event.request).then((cached) => {
            const networkFetch = fetch(event.request)
              .then((res) => {
                if (res && (res.ok || res.type === 'opaque')) {
                  cache.put(event.request, res.clone());
                }
                return res;
              })
              .catch(() => cached);
            return cached || networkFetch;
          })
        )
      );
    }
    return;
  }

  // Navigation requests: network-first with proper Promise fallback
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy));
          }
          return res;
        })
        .catch(() =>
          caches.match('./index.html').then((r) => r || caches.match('./'))
        )
    );
    return;
  }

  // Same-origin static assets: stale-while-revalidate
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const fetchPromise = fetch(event.request)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
