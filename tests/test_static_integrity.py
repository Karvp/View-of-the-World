import hashlib
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

class ProductionStaticIntegrity(unittest.TestCase):
    def test_manifest_paths(self):
        manifest = json.loads((ROOT / "manifest.webmanifest").read_text(encoding="utf-8"))
        self.assertEqual(manifest["lang"], "vi")
        self.assertTrue((ROOT / manifest["start_url"]).is_file())
        for icon in manifest["icons"]:
            self.assertTrue((ROOT / icon["src"]).is_file(), icon["src"])

    def test_service_worker_precache(self):
        service_worker = (ROOT / "sw.js").read_text(encoding="utf-8")
        shell = service_worker.split("const APP_SHELL = [", 1)[1].split("]", 1)[0]
        paths = re.findall(r"['\"]\./([^'\"]+)['\"]", shell)
        self.assertGreaterEqual(len(paths), 7)
        for rel in paths:
            with self.subTest(path=rel):
                self.assertTrue((ROOT / rel).is_file(), rel)

    def test_local_runtime_scripts_and_css(self):
        php = (ROOT / "index.php").read_text(encoding="utf-8")
        paths = re.findall(r"(?:src|href)=[\"']([^\"'?]+\.(?:js|css|svg))(?:\?[^\"']*)?[\"']", php)
        self.assertGreaterEqual(len(paths), 5)
        for rel in paths:
            if rel.startswith(("http:", "https:", "//")):
                continue
            with self.subTest(path=rel):
                self.assertTrue((ROOT / rel.lstrip("/")).is_file(), rel)

    def test_basic_response_security_headers(self):
        php = (ROOT / "index.php").read_text(encoding="utf-8")
        for header in ["Content-Security-Policy", "X-Content-Type-Options", "X-Frame-Options"]:
            self.assertIn(header, php)

    def test_scripts_and_styles_carry_the_release_version(self):
        # Review 2026-12-08: the service worker only reuses a cached script or
        # style for the same ?v=, so a page never mixes two releases.
        php = (ROOT / "index.php").read_text(encoding="utf-8")
        self.assertIn("file_get_contents(__DIR__ . '/sw.js')", php)
        # The service worker refuses to install a release whose page is another release.
        self.assertIn("header('X-App-Version: ' . $appVersion);", php)
        local = re.findall(r"(?:<script[^>]*src|<link[^>]*rel=\"stylesheet\"[^>]*href)=\"([^\"]+)\"", php)
        self.assertGreaterEqual(len(local), 7)
        for url in local:
            with self.subTest(url=url):
                self.assertTrue(url.endswith("?v=<?= $appVersion ?>"), url)
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        self.assertIn("script.src = `${src}?v=", app)


    def test_precached_script_and_style_hashes(self):
        worker = (ROOT / "sw.js").read_text(encoding="utf-8")
        table = worker.split("const SHELL_SHA256 = {", 1)[1].split("};", 1)[0]
        entries = re.findall(r'"\./([^"]+)": "([0-9a-f]{64})"', table)
        self.assertGreaterEqual(len(entries), 10)
        for path, expected in entries:
            with self.subTest(path=path):
                actual = hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
                self.assertEqual(expected, actual, f"Regenerate SHA-256 for {path} in sw.js")

    def test_browser_subresource_integrity_guards_code(self):
        php = (ROOT / "index.php").read_text(encoding="utf-8")
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        worker = (ROOT / "sw.js").read_text(encoding="utf-8")
        for rel in ["style.css", "design-system.css", "ui-polish.css",
                    "dialog-system.css", "qa-polish.css", "motion.css", "app.js"]:
            with self.subTest(file=rel):
                marker = 'integrity="<?= $releaseIntegrity[\'' + rel + '\'] ?>"'
                self.assertIn(marker, php)
        self.assertIn("script.integrity = sri;", app)
        self.assertIn('script.crossOrigin = "anonymous";', app)
        self.assertIn('data-motion-integrities="<?= htmlspecialchars(json_encode($motionIntegrity', php)
        self.assertIn('result.headers.get("X-App-Version") !== VERSION', worker)
        self.assertIn('networkFirst(event, () => fromRelease', worker)

    def test_service_worker_version_matches_changelog(self):
        # B7: forgetting to bump VERSION in sw.js means users never get the
        # release, so the newest CHANGELOG heading must name the same version.
        service_worker = (ROOT / "sw.js").read_text(encoding="utf-8")
        match = re.search(r'const VERSION = "([0-9]+(?:\.[0-9]+)+)";', service_worker)
        self.assertIsNotNone(match, "sw.js must define const VERSION = \"x.y.z\";")
        changelog = (ROOT / "CHANGELOG.md").read_text(encoding="utf-8")
        heading = next(line for line in changelog.splitlines() if line.startswith("## "))
        newest = re.search(r"[0-9]+(?:\.[0-9]+)+", heading)
        self.assertIsNotNone(newest, f"No version number in CHANGELOG heading: {heading}")
        self.assertEqual(match.group(1), newest.group(0),
                         "Bump VERSION in sw.js together with the newest CHANGELOG.md heading.")


class CameraGameVendorFiles(unittest.TestCase):
    """A6: self-hosted MediaPipe files must be exactly the documented ones."""

    VENDOR = ROOT / "assets" / "vendor" / "mediapipe"

    def vendor_table(self):
        text = (self.VENDOR / "VENDOR.md").read_text(encoding="utf-8")
        rows = re.findall(r"^\| `([^`]+)` \| (\d+) \| `([0-9a-f]{64})` \|$", text, re.M)
        self.assertGreaterEqual(len(rows), 4, "VENDOR.md table not found")
        return rows

    def test_checksums_match_vendor_md(self):
        import hashlib
        for rel, size, digest in self.vendor_table():
            with self.subTest(path=rel):
                path = self.VENDOR / rel
                self.assertTrue(path.is_file(), rel)
                self.assertEqual(path.stat().st_size, int(size), rel)
                self.assertEqual(hashlib.sha256(path.read_bytes()).hexdigest(), digest, rel)

    def test_app_download_list_matches_vendor_files(self):
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        files = re.findall(r"\{ path: `\$\{MOTION_VENDOR\}/([^`]+)`, bytes: (\d+) \}", app)
        self.assertEqual(len(files), 4, "MOTION_ASSETS.files in app.js")
        sizes = {rel: int(size) for rel, size, _ in self.vendor_table()}
        for rel, size in files:
            with self.subTest(path=rel):
                self.assertIn(rel, sizes)
                self.assertEqual(int(size), sizes[rel])

    def test_cache_name_matches_service_worker(self):
        app = (ROOT / "app.js").read_text(encoding="utf-8")
        service_worker = (ROOT / "sw.js").read_text(encoding="utf-8")
        app_name = re.search(r'cacheName: "(votw-motion-[^"]+)"', app)
        sw_name = re.search(r'const MOTION_CACHE = "(votw-motion-[^"]+)";', service_worker)
        self.assertIsNotNone(app_name)
        self.assertIsNotNone(sw_name)
        self.assertEqual(app_name.group(1), sw_name.group(1))

    def test_csp_allows_webassembly_and_camera(self):
        php = (ROOT / "index.php").read_text(encoding="utf-8")
        self.assertIn("'wasm-unsafe-eval'", php)
        self.assertIn("Permissions-Policy: camera=(self)", php)
