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
    await cache.addAll(APP_SHELL.map((url) => new Request(url, { cache: "reload" })));
    // Upgrading from v3.2: that page has no update banner, so take over
    // straight away. Otherwise wait until the page asks (SKIP_WAITING).
    const keys = await caches.keys();
    if (keys.some((key) => key.startsWith(LEGACY_CACHE_PREFIX))) await self.skipWaiting();
  })());
});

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
  // release is used on the next load and HTML and JS always match.
  // Images can be slightly stale: answer from the cache, refresh in the background.
  const isCode = request.mode === "navigate" || /\.(?:php|js|css|webmanifest)$/.test(url.pathname) || url.pathname.endsWith("/");
  event.respondWith(isCode ? networkFirst(event) : staleWhileRevalidate(event));
});

async function putInCache(request, response) {
  if (!response || response.status !== 200 || response.type !== "basic") return;
  const cache = await caches.open(CACHE_NAME);
  await cache.put(request, response);
}

async function cachedFallback(request) {
  return (await caches.match(request, { ignoreSearch: request.mode === "navigate" }))
    || (request.mode === "navigate" ? await caches.match("./index.php") : undefined);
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
    const cached = await cachedFallback(request);
    return cached || await network;
  } catch (error) {
    const cached = await cachedFallback(request);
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
