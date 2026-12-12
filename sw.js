// Service worker. Strategie per tipo di risorsa:
//  - pagine, script, CSS, icone (stessa origine): rete prima, cache come ripiego offline
//  - data/<Regione>.json: rete prima, ultima copia in cache come ripiego offline (le risposte 404 non si mettono in cache)
//  - Leaflet (unpkg): cache prima. Le tile di OpenStreetMap NON si mettono in cache qui: ci pensa la cache HTTP del
//    browser, nel rispetto delle condizioni d'uso (vietati precaricamento e uso offline).
// Per invalidare tutte le cache dopo modifiche importanti, incrementare VERSION.
const VERSION = 'v14';
const STATIC_CACHE = `dtt-static-${VERSION}`;
const DATA_CACHE = `dtt-data-${VERSION}`;
const KNOWN_CACHES = [STATIC_CACHE, DATA_CACHE];
const SHELL = ['./', './icons/icon-192.png', './icons/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC_CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !KNOWN_CACHES.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

const cacheable = (res) => res && (res.ok || res.type === 'opaque');

async function trimCache(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  if (keys.length > max) {
    await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
  }
}

async function networkFirst(request, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  try {
    // 'no-cache': riverifica col server a ogni richiesta; senza, la cache HTTP di GitHub Pages (10 min) darebbe file vecchi.
    const fresh = await fetch(request, { cache: 'no-cache' });
    if (cacheable(fresh)) {
      await cache.put(request, fresh.clone());
      if (maxEntries) trimCache(cacheName, maxEntries);
    }
    return fresh;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw err;
  }
}

async function cacheFirst(request, cacheName, maxEntries) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  const res = await fetch(request);
  if (cacheable(res)) {
    await cache.put(request, res.clone());
    if (maxEntries) trimCache(cacheName, maxEntries);
  }
  return res;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  if (url.hostname === 'unpkg.com') {
    event.respondWith(cacheFirst(request, STATIC_CACHE));
  } else if (url.origin !== self.location.origin) {
    return; // altri domini: sempre rete
  } else if (url.pathname.endsWith('.json') && url.pathname.includes('/data/')) {
    event.respondWith(networkFirst(request, DATA_CACHE));
  } else {
    event.respondWith(networkFirst(request, STATIC_CACHE));
  }
});
