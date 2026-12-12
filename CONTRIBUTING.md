# Contributing

Thank you for helping improve Góc nhìn quanh em.

## Development principles

Changes should preserve the project's core qualities: predictable interactions, accessible controls, clear Vietnamese copy, local-first data handling, and compatibility with simple PHP hosting.

When changing the child-facing experience, prefer small and obvious interactions over additional interface complexity. Preserve keyboard access, visible focus behavior, touch usability, reduced-motion behavior, and switch-scanning support where applicable.

## Local checks

The production application does not require a package install; npm is only used for the development test tooling. Before submitting a change, run the checks available on your system (see the README's "Tests" section for first-time setup):

```bash
node --check app.js && node --check sw.js
php -l index.php && php -l manifest.php
python3 -m unittest discover -s tests
npm test
```

All checks also run in GitHub Actions. A bug fix should come with a Playwright test in `tests/` that fails before the fix and passes after it. Tests that change the test server's shared build marker must carry the `@sw` tag so they never run in parallel.

Also exercise the changed flow in a browser at desktop, tablet (portrait and landscape) and phone sizes, in both preschool and general mode. When a group of buttons or cards can change size (settings, number of visible games or support buttons), add it to `tests/layout.spec.js`. For service-worker changes, test once with a clean site cache and once upgrading from the previous release.

Camera games (`motion/`): keep every game playable by touch, keep the camera off whenever no camera round is being played, and try changes in front of a real webcam (and with `?motion-debug=1`). To update MediaPipe, follow `assets/vendor/mediapipe/VENDOR.md`; never overwrite a vendor file in place.

When preparing a release, bump `VERSION` in `sw.js` and add the matching heading at the top of `CHANGELOG.md`; CI checks that they match. `index.php` reads the same `VERSION` for the `?v=` on script and style URLs; new scripts or styles linked from `index.php` (or loaded by `app.js`) need that `?v=` too. Installed apps get changed scripts and styles only with a new `VERSION`, so never deploy code changes without bumping it. During development, `npm run serve:test` treats every edit as a new version (useful when testing on a phone); with `php -S`, use DevTools → Application → Service workers → "Update on reload".

## Pull requests

Keep each pull request focused on one coherent change. Explain the user-visible behavior, accessibility impact when relevant, and how you tested it. Avoid committing generated browser profiles, dependency folders, local environment files, or credentials.
