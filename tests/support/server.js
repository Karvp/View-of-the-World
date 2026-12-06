// Minimal static server for browser tests. PHP is not required: index.php is
// served with its PHP prelude removed and the same security headers that the
// prelude sends, so the page behaves like production.
//
// Test-only endpoint:
//   GET /__test__/build?v=<label>  changes the build marker injected into
//   index.php (<meta name="test-build" content="<label>">). Used to simulate
//   a new deployment when testing the service worker update flow. The same
//   label is appended to sw.js as a comment.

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

function renderIndex() {
  const source = fs.readFileSync(path.join(ROOT, "index.php"), "utf8");
  const html = source.replace(/^<\?php[\s\S]*?\?>\s*/, "");
  return html.replace("<head>", `<head>\n  <meta name="test-build" content="${build}">`);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/__test__/build") {
    build = url.searchParams.get("v") || build;
    res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    res.end(build);
    return;
  }

  if (url.pathname === "/" || url.pathname === "/index.php") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=UTF-8",
      "Content-Security-Policy": CSP,
      "Permissions-Policy": PERMISSIONS_POLICY,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-cache, max-age=0, must-revalidate"
    });
    res.end(renderIndex());
    return;
  }

  if (url.pathname === "/manifest.php") {
    res.writeHead(200, { "Content-Type": TYPES[".webmanifest"] });
    res.end(fs.readFileSync(path.join(ROOT, "manifest.webmanifest")));
    return;
  }

  // sw.js carries the build marker too, so a new "deployment" also looks like
  // a new service worker version to the browser.
  if (url.pathname === "/sw.js") {
    res.writeHead(200, { "Content-Type": TYPES[".js"], "Cache-Control": "no-cache" });
    res.end(`${fs.readFileSync(path.join(ROOT, "sw.js"), "utf8")}\n// test-build: ${build}\n`);
    return;
  }

  const filePath = path.join(ROOT, decodeURIComponent(url.pathname));
  if (!filePath.startsWith(ROOT + path.sep) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("Not found");
    return;
  }

  res.writeHead(200, {
    "Content-Type": TYPES[path.extname(filePath)] || "application/octet-stream",
    "Cache-Control": "no-cache"
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Test server on http://127.0.0.1:${PORT}`);
});
