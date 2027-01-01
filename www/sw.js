// Offline support: network first (so updates show up right away), cache as fallback.
const CACHE = 'fretfree-v9';
const SHELL = [
  './', 'index.html', 'css/style.css', 'manifest.webmanifest', 'icons/icon.svg',
  'js/app.js', 'js/pitch.js', 'js/notes.js', 'js/tunings.js',
  'js/songwriting.js', 'js/chordpanel.js', 'js/chordshapes.js', 'js/songlistener.js', 'js/chroma.js', 'js/keyfinder.js', 'js/notetracker.js', 'js/theory.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        // Only keep good copies of our own files, so an error page never replaces a working file
        if (res.ok && new URL(e.request.url).origin === location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(e.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),   // "/?debug" offline still finds "/"
  );
});
