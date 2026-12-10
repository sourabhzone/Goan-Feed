// Offline support: the app shell is cached; news.json is fetched fresh, with the
// last copy used when offline. Bump VERSION when shell files change.
const VERSION = 'goanfeed-v3';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './towns.json',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;

  if (url.pathname.endsWith('/news.json')) {
    // Network first, fall back to the last saved copy.
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(new URL('news.json', self.registration.scope).href, copy));
          }
          return res;
        })
        .catch(() => caches.match(new URL('news.json', self.registration.scope).href))
    );
    return;
  }

  // App shell: serve from cache, refresh it in the background.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res.ok) caches.open(VERSION).then((c) => c.put(req, res.clone()));
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
