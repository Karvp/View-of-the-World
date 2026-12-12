// Minimal static server for browser tests. PHP is not required: index.php is
// served with its PHP prelude removed and the same security headers that the
// prelude sends, so the page behaves like production.
//
// Test-only endpoint:
//   GET /__test__/build?v=<label>[&slow=page|code]  simulates a deployment:
//   - index.php gets <meta name="test-build" content="<label>">;
//   - the release version (sw.js VERSION and the ?v= of scripts and styles)
//     becomes "<VERSION>-<label>", as if the version had been bumped;
//   - app.js ends with window.__testBuild = "<label>", so a test can see
//     which release's script runs;
//   - slow=page delays index.php, slow=code delays .js/.css (not sw.js) by
//     SLOW_MS, longer than the service worker's network timeout;
//   - stale=app.js serves a previous build with HTTP 200;
//     stale=style.css or stale=motion/camera.js changes code bytes with HTTP 200.
//   - fail=<path> answers 503 for that file (e.g. an update interrupted
//     while the new service worker downloads its files).
// The release version also changes whenever a script, style or index.php
// changes, so a phone testing via this server gets every edit as an update
// (in production, VERSION is bumped for every release).

const crypto = require("node:crypto");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const PORT = Number(process.env.PORT || 4173);

const CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self'; " +
  "worker-src 'self' blob:; manifest-src 'self'; object-src 'none'; base-uri 'self'; " +
  "form-action 'self'; frame-ancestors 'none'";

const TYPES = {
  ".html": "text/html; charset=UTF-8",
  ".js": "text/javascript; charset=UTF-8",
  ".css": "text/css; charset=UTF-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json; charset=UTF-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
  ".task": "application/octet-stream"
};

const PERMISSIONS_POLICY = "camera=(self), microphone=(self), geolocation=()";

let build = "v1";
let slow = "";
let fail = "";
let stale = "";
const SLOW_MS = 6000;

const CODE_FILES = () => [
  "index.php", "sw.js", "app.js",
  ...fs.readdirSync(ROOT).filter((name) => name.endsWith(".css")),
  ...fs.readdirSync(path.join(ROOT, "motion")).map((name) => `motion/${name}`)
];

function editStamp() {
  let stamp = 0;
  for (const file of CODE_FILES()) {
    const stats = fs.statSync(path.join(ROOT, file));
    stamp = (stamp * 31 + Math.floor(stats.mtimeMs) + stats.size) % 2147483647;
  }
  return stamp.toString(36);
}

function releaseVersion() {
  const source = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  return `${source.match(/const VERSION = "([^"]+)";/)[1]}-${build}-${editStamp()}`;
}

function appJsForBuild(label) {
  return fs.readFileSync(path.join(ROOT, "app.js"), "utf8") + "\nwindow.__testBuild = " + JSON.stringify(label) + ";\n";
}

function releaseIntegrity() {
  const worker = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  const sri = Object.fromEntries(
    [...worker.matchAll(/"\.\/([^"]+)": "([a-f0-9]{64})"/g)]
      .map(([, file, hex]) => [file, "sha256-" + Buffer.from(hex, "hex").toString("base64")])
  );
  sri["app.js"] = "sha256-" + crypto.createHash("sha256")
    .update(appJsForBuild(build)).digest("base64");
  return sri;
}

function renderIndex() {
  const source = fs.readFileSync(path.join(ROOT, "index.php"), "utf8");
  const sri = releaseIntegrity();
  const motion = Object.fromEntries(Object.entries(sri)
    .filter(([file]) => file.startsWith("motion/")));
  const html = source.replace(/^<\?php[\s\S]*?\?>\s*/, "")
    .replaceAll("<?= $appVersion ?>", releaseVersion())
    .replace(/<\?= \$releaseIntegrity\['([^']+)'\] \?>/g, (_match, file) => {
      if (!sri[file]) throw new Error("Missing release SRI: " + file);
      return sri[file];
    })
    .replace("<?= htmlspecialchars(json_encode($motionIntegrity, JSON_UNESCAPED_SLASHES), ENT_QUOTES, 'UTF-8') ?>",
      JSON.stringify(motion).replaceAll('"', "&quot;"));
  if (html.includes("<?= ")) throw new Error("Unrendered PHP placeholder");
  return html.replace("<head>", `<head>\n  <meta name="test-build" content="${build}">`);
}

function later(ms, callback) {
  if (ms) setTimeout(callback, ms);
  else callback();
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/__test__/build") {
    build = url.searchParams.get("v") || build;
    slow = url.searchParams.get("slow") || "";
    fail = url.searchParams.get("fail") || "";
    stale = url.searchParams.get("stale") || "";
    res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    res.end(build);
    return;
  }

  if (url.pathname === "/" || url.pathname === "/index.php") {
    later(slow === "page" ? SLOW_MS : 0, () => serveIndex(res));
    return;
  }

  if (url.pathname === "/manifest.php") {
    res.writeHead(200, { "Content-Type": TYPES[".webmanifest"] });
    res.end(fs.readFileSync(path.join(ROOT, "manifest.webmanifest")));
    return;
  }

  // sw.js carries the release version and build marker too, so a new
  // "deployment" also looks like a new service worker version to the browser.
  if (url.pathname === "/sw.js") {
    const expected = crypto.createHash("sha256").update(appJsForBuild(build)).digest("hex");
    const source = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8")
      .replace(/const VERSION = "[^"]+";/, `const VERSION = "${releaseVersion()}";`)
      .replace(/("\.\/app\.js": ")[0-9a-f]{64}(")/, (_whole, before, after) => before + expected + after);
    res.writeHead(200, { "Content-Type": TYPES[".js"], "Cache-Control": "no-cache" });
    res.end(`${source}\n// test-build: ${build}\n`);
    return;
  }

  const filePath = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!filePath.startsWith(ROOT + path.sep) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
    return;
  }

  if (fail && url.pathname === `/${fail}`) {
    res.writeHead(503, { "Content-Type": "text/plain" });
    res.end("Unavailable");
    return;
  }

  const isCode = /\.(?:js|css)$/.test(filePath);
  later(slow === "code" && isCode ? SLOW_MS : 0, () => {
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    if (url.pathname === "/app.js") {
      res.end(appJsForBuild(stale === "app.js" ? "v1" : build));
    } else if (stale && url.pathname === "/" + stale && isCode) {
      res.end(fs.readFileSync(filePath, "utf8") + "\n/* stale release */\n");
    } else {
      fs.createReadStream(filePath).pipe(res);
    }
  });
});

function serveIndex(res) {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=UTF-8",
    "X-App-Version": releaseVersion(),
    "Content-Security-Policy": CSP,
    "Permissions-Policy": PERMISSIONS_POLICY,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-cache, max-age=0, must-revalidate"
  });
  res.end(renderIndex());
}

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Test server on http://127.0.0.1:${PORT}`);
});
