// Bump VERSION with every release. CI checks that it matches the newest
// version heading in CHANGELOG.md (tests/test_static_integrity.py).
const VERSION = "3.3.2";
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

// Pin the exact bytes of every release-bound script and stylesheet.
// A stale asset returning HTTP 200 must not enter a new release cache.
const SHELL_SHA256 = {
  "./style.css": "c0df757568e42ded0f73bb749d8367bbc081047993b063751f6c68daa0b39eb0",
  "./design-system.css": "322755a7ae9c6acc2a9adabbb99db59f9760e1e391e833bae63ba114a6959de6",
  "./ui-polish.css": "302588f2189cafd35b00e3401addfcaa450d705413aac97026a98340cbbba719",
  "./dialog-system.css": "738f89d1273bf0faa43579526453a66f8453df5322ba345cb05c881aa86f67db",
  "./qa-polish.css": "51479fa0f2f6eabb40c6998e7676ce77ba9c91d1333d47728deaf9f0c1c245c2",
  "./motion.css": "59dd43eee1912150bacf6a320d2f9ecc72d3dac317daed4a0405840483af8fc4",
  "./app.js": "7343d263f7dbb7f503331309085dd84edf952a219919d885a41047db9a7333a9",
  "./motion/camera.js": "c4b75e093fc514c1484c6d90c4ba9f2f97cbecc17031ae7f3faefc2b5efd245d",
  "./motion/hand-tracker.js": "654e4d91af70ae957bc07abc347270b9b333a8dfc1201e7a2050b02808273d6e",
  "./motion/motion-input.js": "72f035c80c380364b14ddcfaa45e4b4b7d0bba590e95f6e8cdf35d25d42464fe",
};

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
      // The HTML must identify this release. Static JS/CSS usually do not
      // have X-App-Version, so check their content hashes instead.
      if (path === "./index.php" && release !== VERSION) throw new Error("install: wrong page release");
      if (release && release !== VERSION) throw new Error("install: release mismatch");
      const expected = SHELL_SHA256[path];
      if (expected) {
        const bytes = await response.clone().arrayBuffer();
        const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const actual = Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
        if (actual !== expected) throw new Error("install: stale or unexpected asset: " + path);
      }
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

  // Keep the active release's complete page while another release is
  // deploying or waiting for activation. A 200 for newer HTML is not proof
  // that its JS/CSS is ready. The next release's worker installs atomically.
  const appPage = url.pathname.endsWith("/") || url.pathname.endsWith("/index.php");
  if (request.mode === "navigate" || appPage) {
    event.respondWith(networkFirst(event, () => fromRelease(request.mode === "navigate" ? "./index.php" : request), appPage));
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

async function networkFirst(event, fallback, guardRelease = false) {
  const network = fetch(event.request);
  event.waitUntil(network.catch(() => {}));

  let timer;
  const timeout = new Promise((resolve) => { timer = setTimeout(resolve, NETWORK_TIMEOUT_MS, "timeout"); });
  try {
    const result = await Promise.race([network, timeout]);
    if (result !== "timeout") {
      // Do not show the next release's HTML under this release's controller.
      // Its code may not have finished deploying yet, even with HTTP 200.
      // Also recover from a transient 503 during a partial deployment.
      const mismatched = guardRelease && result.ok
        && result.headers.get("X-App-Version") !== VERSION;
      if ((guardRelease && !result.ok) || mismatched) return (await fallback()) || result;
      return result;
    }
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
