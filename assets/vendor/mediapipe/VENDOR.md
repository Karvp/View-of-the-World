# MediaPipe (self-hosted)

Used by the camera games (A6, `motion/`). Served from this site instead of a CDN so that the strict Content-Security-Policy stays, the games work offline, and no third party sees usage. Camera images are processed on the device only.

The files are unchanged copies. `tests/test_static_integrity.py` checks every checksum below, and that the sizes match `MOTION_ASSETS` in `app.js`.

| File | Bytes | SHA-256 |
| --- | --- | --- |
| `tasks-vision-1.3.0/vision_bundle.js` | 155834 | `e599788a4d752a7f2e8bd99c9075415e496a41a2af35af7a6e5542e07c2ba662` |
| `tasks-vision-1.3.0/wasm/vision_wasm_internal.js` | 336957 | `63ccda62678e13d5070d638e067406717c299a6e72936979d7c6efc4ae9c272d` |
| `tasks-vision-1.3.0/wasm/vision_wasm_internal.wasm` | 14936533 | `c17c385bfc0000852dacf350f92c19a0e4bc353c2e17d96a866259bc9f68fe8e` |
| `models/hand_landmarker-float16-v1.task` | 7819105 | `fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1` |
| `tasks-vision-1.3.0/LICENSE` | 12331 | `8707eef0533987efc5b155d64761eeb6e20793f50b9bd1a68dad1cf4719d0ed8` |
| `tasks-vision-1.3.0/NOTICE` | 1363782 | `62b454ca2d54c648503d8b90f0143a223ca1152b328b3fb4a7c13286f6a574ff` |

## Sources

- `tasks-vision-1.3.0/*`: npm package [`@mediapipe/tasks-vision`](https://www.npmjs.com/package/@mediapipe/tasks-vision) 1.3.0, Apache License 2.0 (`LICENSE`, `NOTICE`).
  - `vision_bundle.js` is the package's classic-script build (global `Vision`). It is used instead of `vision_bundle.mjs` because some web hosts serve `.mjs` with a MIME type browsers refuse for scripts.
  - Only the `vision_wasm_internal.*` pair is needed; the package's `vision_wasm_module_internal.*` variant is for module workers.
- `models/hand_landmarker-float16-v1.task`: `https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task` (MediaPipe Hand Landmarker model, Apache License 2.0 per its model card), renamed to include precision and version.

## Updating

1. Download the new package (`npm pack @mediapipe/tasks-vision@<version>`) and/or model into a new versioned folder or file name. Never overwrite a file in place: the service worker caches these paths forever.
2. Update the paths, sizes and `cacheName` in `MOTION_ASSETS` (`app.js`) and `MOTION_CACHE` in `sw.js`, and this table.
3. Run `python3 -m unittest discover -s tests` and `npm test`, then try the camera games in front of a webcam.
