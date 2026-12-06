// Bump VERSION with every release. CI checks that it matches the newest
// version heading in CHANGELOG.md (tests/test_static_integrity.py).
const VERSION = "3.2.1";
const CACHE_NAME = `votw-${VERSION}`;
// Cache name used by the v3.2 worker, which cannot show the update banner.
const LEGACY_CACHE_PREFIX = "view-of-the-world-";
// On a slow connection, answer from the cache after this long.
const NETWORK_TIMEOUT_MS = 4000;

const APP_SHELL = [
  "./index.php",
  "./style.css",
  "./design-system.css",
  "./ui-polish.css",
  "./dialog-system.css",
  "./qa-polish.css",
  "./app.js",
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
    await Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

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
