# Góc nhìn quanh em · View of the World

[![Validate](https://github.com/Karvp/View-of-the-World/actions/workflows/validate.yml/badge.svg)](https://github.com/Karvp/View-of-the-World/actions/workflows/validate.yml)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)

**Góc nhìn quanh em** is a Vietnamese, accessibility-focused learning and communication web app designed around predictable interactions, visual support, and configurable assistance for children who benefit from a simpler interface.

## Features

- Child-first home and activity flows with large, visual controls.
- Guided learning activities with immediate feedback and adjustable support.
- A quick communication board for expressing needs.
- Local progress tracking and personalization.
- Family-created content packs using familiar images and optional voice data.
- Read-aloud in Vietnamese with the device's Vietnamese voice (chosen in Settings → Giọng đọc). Without one, the app stays silent instead of reading Vietnamese with a foreign voice, and Settings explains how to install one.
- Adult-facing progress, content, and settings areas behind an adult lock (press and hold for 2 seconds), which can be turned off in Settings.
- Optional camera movement games ("Chạm bong bóng", "Giơ tay chọn") with on-device hand tracking. Off by default; an adult turns them on in Settings. Every camera game can also be played by touch.
- Switch-scanning and reduced-complexity options for additional accessibility support.
- Installable PWA that works offline and offers a reload when a new version is available.

## Run locally

The production app has no npm, Composer, or database dependency. A PHP 8.1+ server is enough:

```bash
php -S 127.0.0.1:8080
```

Then open `http://127.0.0.1:8080/index.php`. Under WSL, the Windows browser can open the same address.

Without PHP, the Node test server serves the same page and security headers (Node 22, after `npm ci`):

```bash
npm run serve:test   # http://127.0.0.1:4173/index.php
```

### Testing on a phone

Service workers, offline mode and "Add to home screen" only work over HTTPS (or on `localhost`). The simplest way to open a local copy on a phone is a temporary HTTPS tunnel, for example [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/):

```bash
php -S 127.0.0.1:8080
cloudflared tunnel --url http://localhost:8080   # in a second terminal
```

Open the printed `https://….trycloudflare.com/index.php` address on the phone. The camera games also need HTTPS (or `localhost`). To check hand tracking, open the app with `?motion-debug=1`: it shows the detected hand points and frame rate, and a "Ghi tọa độ" button that downloads hand coordinates only (no images) for tuning. Anyone with the link can open it while the tunnel runs; stop it with Ctrl+C. Plain HTTP over the local network also works for layout checks, but without the service worker.

## Tests

The production app has no npm dependency; npm is only used for development tooling.

```bash
node --check app.js && node --check sw.js
php -l index.php && php -l manifest.php
python3 -m unittest discover -s tests -v   # static checks, incl. service-worker version
python3 tests/test_php_http.py             # needs PHP CLI

npm ci                                     # first time only
npx playwright install chromium            # first time only
npm test                                   # browser tests (Playwright, Chromium)
PORT=4180 npm test                         # if port 4173 is already used (e.g. by npm run serve:test)
```

`npm test` starts its own test server. Service-worker tests are tagged `@sw` and run one at a time. Camera-game tests replace the camera and MediaPipe with fakes (`tests/support/motion.js`); `tests/a6-mediapipe.spec.js` runs the real hand tracker on Chromium's fake camera. `tests/layout.spec.js` checks on phone, tablet and desktop sizes that no group of buttons or cards ends with a lone, off-centre item. To replay a failed test step by step: `npx playwright show-trace test-results/<folder>/trace.zip`.

## Project layout

```text
.
├── index.php                 # Production entry point
├── index.html                # Compatibility/fallback entry
├── app.js                    # Application behavior and local persistence
├── style.css                 # Core styles
├── design-system.css         # Design tokens and shared components
├── dialog-system.css         # Dialog and modal styling
├── ui-polish.css             # UI refinement layer
├── qa-polish.css             # Final QA fixes
├── motion.css                # Camera game styles
├── motion/                   # Camera games: camera, hand tracker, frame loop (loaded on demand)
├── sw.js                     # Service worker
├── manifest.webmanifest      # PWA manifest
├── manifest.php              # PHP manifest endpoint
├── assets/icon.svg           # Application icon
├── assets/vendor/mediapipe/  # Self-hosted MediaPipe hand tracking (~23 MB, see VENDOR.md)
├── tests/                    # Python static/HTTP checks and Playwright browser tests
│   └── support/              # Test server and shared test helpers
├── implement_docs/           # Approved implementation plans
├── package.json              # Development tooling only (Playwright)
└── playwright.config.js      # Browser test configuration
```

`python3 tests/test_php_http.py` starts PHP's local development server, verifies the production page, manifest, security headers and six assets, then stops the server. GitHub Actions runs it together with the static checks and the Playwright browser tests on every push and pull request.

## Deployment

The application can be served from a standard PHP 8.1+ web host. Place the runtime files in the site's document root and open `index.php`. No build step is required.

Only the runtime files are needed on the server: `index.php`, `index.html`, `manifest.php`, `manifest.webmanifest`, `app.js`, `sw.js`, the six stylesheets, `motion/` and `assets/` (including `assets/vendor/`, about 23 MB, needed only for the camera games). Development files (`tests/`, `implement_docs/`, `node_modules/`, `package*.json`, `playwright.config.js`) can be left out.

The camera games need the server to send `.wasm` files (as `application/wasm` ideally; other types still work, a little slower) and the `Content-Security-Policy` and `Permissions-Policy` headers set in `index.php`. The MediaPipe files are downloaded to a device only after an adult turns camera games on.

New releases reach users without clearing caches. The page comes from the network first, so a new release is used on the next load. Each release's page, scripts and styles are also kept as one complete offline copy, which the service worker builds in the background and switches to only when every file has arrived. Offline (or after 4 seconds on a slow connection), the app runs entirely from that copy, so files from two releases are never mixed. When a new version has been installed in the background, an open page shows "Có bản mới của ứng dụng. [Tải lại]", never during an activity.

For every release, bump `VERSION` in `sw.js` (`index.php` reads it for the `?v=` URLs) and add a matching `## x.y.z` heading at the top of `CHANGELOG.md`. CI fails if they differ, because without a new `VERSION` installed apps keep the old service worker.

## Data and privacy

Progress, preferences, and user-created content are stored in the browser on the device. The production code does not require an application database.

Camera games: the camera turns on only while a camera game is being played (after an adult enabled the games in Settings) and turns off during pauses, dialogs, breaks and when the app is in the background. A mirrored preview with "Camera đang bật" is always visible while it is on. Images are analysed on the device by the self-hosted MediaPipe hand tracker; they are never stored or sent anywhere.

## Contributing

Contributions are welcome. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request. Security-sensitive reports should follow [`SECURITY.md`](SECURITY.md).

## License

This project is licensed under the **GNU General Public License v3.0**. See [`LICENSE`](LICENSE).
