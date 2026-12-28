// Hält die komplette App auf dem Gerät vor, damit sie ohne Netz und ohne Server startet.
// Bei jeder Änderung an der App die Version erhöhen.
const VERSION = 'localmusic-1.3.0';
const FILES = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest',
  'js/actions.js', 'js/add.js', 'js/app.js', 'js/copy-worker.js', 'js/db.js', 'js/dom.js', 'js/files.js',
  'js/library.js', 'js/nowplaying.js', 'js/player.js', 'js/router.js', 'js/settings.js', 'js/state.js',
  'js/tags.js', 'js/tail.js', 'js/views.js',
  'icons/apple-touch-icon.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png',
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION)
    .then(cache => cache.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

// Nur eigene Caches aufräumen: Unter github.io teilen sich alle Apps eines Kontos die Adresse.
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('localmusic-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return;
  event.respondWith(caches.open(VERSION).then(async cache => {
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    try {
      return await fetch(request);
    } catch (e) {
      if (request.mode === 'navigate') return cache.match('index.html');
      throw e;
    }
  }));
});
