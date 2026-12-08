// Bump VERSION with every release. CI checks that it matches the newest
// version heading in CHANGELOG.md (tests/test_static_integrity.py).
const VERSION = "3.3.0";
const CACHE_NAME = `votw-${VERSION}`;
// Cache name used by the v3.2 worker, which cannot show the update banner.
const LEGACY_CACHE_PREFIX = "view-of-the-world-";
// A6 camera games: the MediaPipe files (~23 MB) live in their own cache,
// filled only when an adult turns camera games on (app.js MOTION_ASSETS).
// Kept across app updates; must match MOTION_ASSETS.cacheName in app.js.
const MOTION_CACHE = "votw-motion-1.3.0";
const MOTION_CACHE_PREFIX = "votw-motion-";
const VENDOR_PATH = "/assets/vendor/";
// On a slow connection, answer from the cache after this long.
const NETWORK_TIMEOUT_MS = 4000;
// Scripts and styles are requested with the release version (?v=VERSION,
// set by index.php), so a cached copy is only used for the same release.
const VERSIONED_CODE = /\.(?:js|css)$/;

const APP_SHELL = [
  "./index.php",
  "./style.css",
  "./design-system.css",
  "./ui-polish.css",
  "./dialog-system.css",
  "./qa-polish.css",
  "./motion.css",
  "./app.js",
  "./motion/camera.js",
  "./motion/hand-tracker.js",
  "./motion/motion-input.js",
  "./manifest.php",
  "./assets/icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // "reload" skips the HTTP cache so the new version is really fetched.
    await cache.addAll(APP_SHELL.map((url) => new Request(withVersion(url), { cache: "reload" })));
    // Upgrading from v3.2: that page has no update banner, so take over
    // straight away. Otherwise wait until the page asks (SKIP_WAITING).
    const keys = await caches.keys();
    if (keys.some((key) => key.startsWith(LEGACY_CACHE_PREFIX))) await self.skipWaiting();
  })());
});

function withVersion(url) {
  return VERSIONED_CODE.test(url) ? `${url}?v=${VERSION}` : url;
}

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // The camera-game cache survives app updates (the files are versioned).
    await Promise.all(keys
      .filter((key) => key !== CACHE_NAME && !key.startsWith(MOTION_CACHE_PREFIX))
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Versioned vendor files never change: cache first. Only the camera-game
  // cache holds them, so they are stored once an adult turned the games on.
  if (url.pathname.includes(VENDOR_PATH)) {
    event.respondWith(vendorCacheFirst(event));
    return;
  }

  // Page, scripts, styles and manifest come from the network first so a new
  // release is used on the next load. A page that had to be answered from
  // the cache also gets its scripts and styles from the cache, so it never
  // runs with files from a newer release.
  // Images can be slightly stale: answer from the cache, refresh in the background.
  const isCode = request.mode === "navigate" || /\.(?:php|js|css|webmanifest)$/.test(url.pathname) || url.pathname.endsWith("/");
  if (isCode && pagesFromCache.has(event.clientId) && url.searchParams.has("v")) {
    event.respondWith(sameReleaseFromCache(event));
    return;
  }
  event.respondWith(isCode ? networkFirst(event) : staleWhileRevalidate(event));
});

// Pages (client ids) answered from the cache. A few at most; the oldest are
// dropped. If the worker restarts, the set is empty and the normal
// network-first rule applies.
const pagesFromCache = new Set();

function rememberPageFromCache(clientId) {
  if (!clientId) return;
  pagesFromCache.add(clientId);
  if (pagesFromCache.size > 20) pagesFromCache.delete(pagesFromCache.values().next().value);
}

async function sameReleaseFromCache(event) {
  // Exact URL, version included: the file of the page's own release.
  return (await caches.match(event.request)) || fetch(event.request);
}

async function putInCache(request, response) {
  if (!response || response.status !== 200 || response.type !== "basic") return;
  const cache = await caches.open(CACHE_NAME);
  await cache.put(request, response);
}

// Only a navigation ignores the query (index.php?motion-debug=1 is the same
// page). Scripts and styles match with their ?v=, i.e. only the same release.
async function cachedFallback(event) {
  const { request } = event;
  const cached = (await caches.match(request, { ignoreSearch: request.mode === "navigate" }))
    || (request.mode === "navigate" ? await caches.match("./index.php") : undefined);
  if (cached && request.mode === "navigate") rememberPageFromCache(event.resultingClientId);
  return cached;
}

async function networkFirst(event) {
  const { request } = event;
  const network = fetch(request).then((response) => {
    event.waitUntil(putInCache(request, response.clone()));
    return response;
  });
  event.waitUntil(network.catch(() => {}));

  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, NETWORK_TIMEOUT_MS, "timeout"); });
  try {
    const result = await Promise.race([network, timeout]);
    if (result !== "timeout") return result;
    const cached = await cachedFallback(event);
    return cached || await network;
  } catch (error) {
    const cached = await cachedFallback(event);
    if (cached) return cached;
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function vendorCacheFirst(event) {
  const { request } = event;
  const cached = await caches.match(request, { cacheName: MOTION_CACHE });
  if (cached) return cached;
  const response = await fetch(request);
  // Fill the camera-game cache only if the adult already started using it.
  // The page's own download (header X-Motion-Download) stores the file itself.
  if (response.status === 200 && response.type === "basic"
      && !request.headers.has("X-Motion-Download") && await caches.has(MOTION_CACHE)) {
    const copy = response.clone();
    event.waitUntil(caches.open(MOTION_CACHE).then((cache) => cache.put(request, copy)));
  }
  return response;
}

async function staleWhileRevalidate(event) {
  const { request } = event;
  const cached = await caches.match(request);
  const network = fetch(request).then((response) => {
    event.waitUntil(putInCache(request, response.clone()));
    return response;
  });
  event.waitUntil(network.catch(() => {}));
  return cached || network;
}
