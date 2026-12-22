// Garde l'application sur le téléphone. Une nouvelle version est téléchargée en entier,
// puis utilisée au lancement suivant, ou dès que l'on touche « Actualiser » : jamais de mélange entre deux versions.
const PREFIX = 'mon-budget-', CACHE = PREFIX + '1b0f458435c7';
const FILES = ['./', 'index.html', 'style.css', 'logic.js', 'import.js', 'mobile.js', 'plus.js', 'app.js', 'manifest.webmanifest', 'icone-180.png', 'icone-192.png', 'icone-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== CACHE).map(k => caches.delete(k))))));
self.addEventListener('message', e => { if (e.data === 'actualiser') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  if (e.request.method === 'GET') e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
