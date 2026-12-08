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
//     SLOW_MS, longer than the service worker's network timeout.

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
const SLOW_MS = 6000;

function releaseVersion() {
  const source = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
  return `${source.match(/const VERSION = "([^"]+)";/)[1]}-${build}`;
}

function renderIndex() {
  const source = fs.readFileSync(path.join(ROOT, "index.php"), "utf8");
  const html = source.replace(/^<\?php[\s\S]*?\?>\s*/, "").replaceAll("<?= $appVersion ?>", releaseVersion());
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
    const source = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8")
      .replace(/const VERSION = "[^"]+";/, `const VERSION = "${releaseVersion()}";`);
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

  const isCode = /\.(?:js|css)$/.test(filePath);
  later(slow === "code" && isCode ? SLOW_MS : 0, () => {
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-cache"
    });
    if (url.pathname === "/app.js") {
      res.end(`${fs.readFileSync(filePath, "utf8")}\nwindow.__testBuild = ${JSON.stringify(build)};\n`);
    } else {
      fs.createReadStream(filePath).pipe(res);
    }
  });
});

function serveIndex(res) {
  res.writeHead(200, {
    "Content-Type": "text/html; charset=UTF-8",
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
