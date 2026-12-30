// Service worker de MovieFinder : rend l'application installable et garde l'interface
// disponible hors ligne. Les données (API, addon Stremio) ne sont jamais mises en cache.
//
// L'interface passe d'abord par le réseau (une mise à jour du serveur se voit tout de suite) ;
// la copie en cache ne sert que si le réseau manque. Les polices, elles, ne changent jamais.
const CACHE = 'mf-shell-v6';
const SHELL = [
  './',
  'a-propos',
  'changelog',
  'css/app.css',
  'js/app.js',
  'js/api.js',
  'js/components.js',
  'js/config.js',
  'js/engines.js',
  'js/footer.js',
  'js/state.js',
  'js/telemetry.js',
  'js/score.js',
  'js/rate.js',
  'js/ui.js',
  'js/people.js',
  'js/title-extras.js',
  'js/unzip.js',
  'js/views/about.js',
  'js/views/admin-config.js',
  'js/views/admin.js',
  'js/views/auth.js',
  'js/views/calibrate.js',
  'js/views/changelog.js',
  'js/views/history.js',
  'js/views/home.js',
  'js/views/library.js',
  'js/views/person.js',
  'js/views/reset.js',
  'js/views/results.js',
  'js/views/settings.js',
  'js/views/shared.js',
  'js/views/title.js',
  'js/views/welcome.js',
  'js/views/tonight.js',
  'js/views/match.js',
  'js/views/journal.js',
  'js/views/alerts.js',
  'js/views/subscriptions.js',
  'changelog.json',
  'favicon.svg',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'fonts/display.woff2',
  'fonts/text.woff2',
];

const scope = new URL(self.registration.scope);
const inScope = (url) => url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
const relPath = (url) => url.pathname.slice(scope.pathname.length);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      // Une ressource manquante (portail SSO, réseau instable) ne doit pas bloquer l'installation.
      .then((cache) => Promise.all(SHELL.map((p) => cache.add(new Request(p, { cache: 'no-cache', credentials: 'same-origin' })).catch(() => {}))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mf-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/** Seules les vraies réponses de l'application vont en cache, jamais une redirection vers le portail de connexion. */
const cacheable = (res) => res && res.ok && res.type === 'basic' && !res.redirected;

async function networkFirst(request, cacheKey = request) {
  const cache = await caches.open(CACHE);
  try {
    const res = await fetch(request);
    if (cacheable(res)) cache.put(cacheKey, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (cacheable(res)) cache.put(request, res.clone());
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!inScope(url)) return;
  const rel = relPath(url);
  if (rel.startsWith('api/') || rel.startsWith('stremio/') || rel === 'sw.js') return;

  if (request.mode === 'navigate') {
    const path = rel.replace(/\/$/, '');
    if (path === '' || path === 'a-propos' || path === 'changelog') {
      event.respondWith(networkFirst(request, new URL(path || './', scope).href));
    } else {
      // Les fiches ont leurs propres adresses. Hors ligne, la coque suffit à afficher l'état de la connexion.
      event.respondWith(fetch(request).catch(async () => {
        const cache = await caches.open(CACHE);
        return (await cache.match(new URL('./', scope).href)) || Response.error();
      }));
    }
  } else if (rel.startsWith('fonts/')) {
    event.respondWith(cacheFirst(request));
  } else {
    event.respondWith(networkFirst(request));
  }
});
