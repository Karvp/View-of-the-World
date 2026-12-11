// Bump VERSION with every release. CI checks that it matches the newest
// version heading in CHANGELOG.md (tests/test_static_integrity.py).
const VERSION = "3.3.0";
const CACHE_NAME = `votw-${VERSION}`;
// Images and other media (not tied to a release).
const MEDIA_CACHE = "votw-media";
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
// set by index.php).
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

// Each release has one complete cache (CACHE_NAME) with the page and every
// script and style of that release. It is filled once, at install, and only
// if every file arrived and the page reports this release (X-App-Version);
// otherwise the install fails and the previous release's cache stays in use.
// The worker switches to it only after a successful install (and, for an
// open page, after "Tải lại"). Nothing from another release is ever written
// into it, so an interrupted update can't leave missing or mixed files.
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    // "reload" skips the HTTP cache so the new version is really fetched.
    const entries = await Promise.all(APP_SHELL.map(async (path) => {
      const request = new Request(withVersion(path), { cache: "reload" });
      const response = await fetch(request);
      if (!response.ok) throw new Error(`install: ${path} ${response.status}`);
      const release = response.headers.get("X-App-Version");
      // Deploy still in progress (old page, new worker): try again later.
      if (release && release !== VERSION) throw new Error(`install: ${path} is release ${release}`);
      return [request, response];
    }));
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(entries.map(([request, response]) => cache.put(request, response)));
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
    // Older releases' caches go; the camera-game cache (versioned files)
    // and the media cache stay.
    await Promise.all(keys
      .filter((key) => key !== CACHE_NAME && key !== MEDIA_CACHE && !key.startsWith(MOTION_CACHE_PREFIX))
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

  // The page comes from the network first, so a new release is used on the
  // next load; offline (or after 4 s) it is this release's cached page.
  if (request.mode === "navigate" || url.pathname.endsWith("/") || url.pathname.endsWith("/index.php")) {
    event.respondWith(networkFirst(event, () => fromRelease(request.mode === "navigate" ? "./index.php" : request)));
    return;
  }

  if (VERSIONED_CODE.test(url.pathname)) {
    // This release's scripts and styles: from its complete cache.
    // Another release's (a newer page loaded before this worker was
    // replaced): from the network only, never mixed with this release.
    event.respondWith(url.searchParams.get("v") === VERSION
      ? fromReleaseOrNetwork(request)
      : fetch(request));
    return;
  }

  if (/\.(?:php|webmanifest)$/.test(url.pathname)) {
    event.respondWith(networkFirst(event, () => fromRelease(request)));
    return;
  }

  // Images can be slightly stale: answer from the cache, refresh in the background.
  event.respondWith(staleWhileRevalidate(event));
});

function fromRelease(request) {
  return caches.match(request, { cacheName: CACHE_NAME, ignoreSearch: typeof request !== "string" && request.mode === "navigate" });
}

async function fromReleaseOrNetwork(request) {
  return (await fromRelease(request)) || fetch(request);
}

async function networkFirst(event, fallback) {
  const network = fetch(event.request);
  event.waitUntil(network.catch(() => {}));

  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, NETWORK_TIMEOUT_MS, "timeout"); });
  try {
    const result = await Promise.race([network, timeout]);
    if (result !== "timeout") return result;
    return (await fallback()) || await network;
  } catch (error) {
    const cached = await fallback();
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

// Images and other media are not tied to a release; kept in a shared cache.
async function staleWhileRevalidate(event) {
  const { request } = event;
  const cached = (await caches.match(request, { cacheName: MEDIA_CACHE })) || (await fromRelease(request));
  const network = fetch(request).then((response) => {
    if (response.status === 200 && response.type === "basic") {
      const copy = response.clone();
      event.waitUntil(caches.open(MEDIA_CACHE).then((cache) => cache.put(request, copy)));
    }
    return response;
  });
  event.waitUntil(network.catch(() => {}));
  return cached || network;
}
