# Changelog

## Unreleased (3.3.4 — Data integrity and media race fixes)

- Keep legacy content above 30 packs visible until an adult reduces it; reject creating pack 31 instead of silently truncating saved content.
- Repair duplicate pack IDs on import or restore so deleting one pack cannot remove another.
- Guard all new local writes while an interrupted backup rollback remains unresolved; prompt the adult to reload to retry recovery.
- Serialize content writes across tabs with Web Locks where supported; detect conflicting copies and stop stale writes instead of silently overwriting newer data.
- Wait for MediaRecorder stop/data processing before allowing a content pack to be saved; invalidate image processing work when a content edit is cancelled or changed.
- Verify imported images actually decode and imported audio has matching container signatures, not just valid Base64.

## 3.3.3 — Safety & Reliability

- Immediately stop microphone access when cancelling voice recording, leaving the content editor, opening a dialog, or backgrounding. Ignore late permission grants and stale recorder callbacks.
- Journal multi-key full-backup restores and recover interrupted writes before loading saved data. Reject malformed or overly large imports before modifying persisted data.
- Make custom content creation, editing, import and deletion commit to storage before updating in-memory state, with explicit quota-failure handling.

## 3.3.2 — Release consistency and previous features

- A6 (Phase 2a): two camera movement games, off by default. An adult turns them on in Settings → "Trò chơi dùng camera"; this downloads the hand-tracking files (~23 MB) for offline use, and turning the games off deletes them.
  - "Chạm bong bóng": large, slow bubbles over the mirrored camera image; the child pops them with a hand. No score, no time limit, nothing "missed".
  - "Giơ tay chọn": the "Việc tiếp theo" rounds, chosen by holding a hand on the left or right for about 1 second (a filling ring shows it). Passing a hand over a side, or hands on both sides, chooses nothing.
  - Hand tracking runs on the device with Google MediaPipe Hand Landmarker 1.3.0, self-hosted in assets/vendor/mediapipe/ (checksums in VENDOR.md). Images are never stored or sent.
  - The camera is on only while a camera round is played; it turns off during pauses, dialogs, the communication board, breaks, between parts and when the app is in the background. "Camera đang bật" and the preview are always visible while it is on.
  - Without camera permission, a camera or the downloaded files, the games are played by touch.
  - Adults tuning detection can open the app with ?motion-debug=1 (hand points, frame rate, and "Ghi tọa độ", which downloads hand coordinates only).
  - The adult catalog lists both games with a "Vận động" filter; while camera games are off it says how to turn them on.
  - Security headers: script-src adds 'wasm-unsafe-eval' (WebAssembly only, not eval); new Permissions-Policy (camera and microphone for this site only).
  - Tests: tests/a6-camera.spec.js (fake camera and hands), tests/a6-mediapipe.spec.js (real hand tracker, offline start), vendor checksum checks.
- Release consistency (2026-12-12): the page pins expected SHA-256 SRI digests for every stylesheet, app.js and on-demand camera script. The active worker serves its own complete shell while a different release is being deployed or is waiting for activation; invalid or incomplete HTTP responses fall back to that shell. Failed SRI never executes mixed-version code. On first visits during a partial deployment, loading may require a retry, so deploy all assets before publishing the updated HTML and worker.
- Review follow-up (2026-12-12): camera-on badge now appears as soon as the stream is live, including before video.play() settles. The service worker checks SHA-256 for every cached JS/CSS file before accepting a new release; new tests cover stale HTTP 200 responses and delayed video playback.
- Review fixes (2026-12-08):
  - Camera games: stopping play turns the camera off at once at every stage: while the permission is pending, while the video is starting, and while the hand model loads. A failed model load closes the camera as soon as it opens. After a quick pause and resume, the old start can no longer blank the new preview or leave its camera on.
  - Camera games: the preview and "Camera đang bật" badge show as soon as the camera is on, also while the hand model is still loading ("Đang chuẩn bị nhận diện bàn tay…").
  - Updates: each release has one complete cache (page, scripts and styles), filled at install and used only once every file has arrived and the page reports the same release (X-App-Version). Nothing from another release is written into it, so an interrupted update leaves the previous release working offline. Script and style URLs carry the release version (?v=, read by index.php from VERSION in sw.js), so a new page never gets the previous release's files. Images use a shared cache.
  - Changes to scripts and styles reach installed apps only with a new VERSION (as every release already requires). Before, they were also picked up without a bump.
  - Tests for each case, checked to fail without the fix: pending permission or video start, quick pause and resume, interrupted update with an offline reload, slow page or slow scripts during an update.
- Layout (all screen sizes):
  - Play support buttons ("Xem mẫu", "Dễ hơn", "Chỉ giúp", "Xong phần này") are laid out by how many are shown: one even row on wider screens, pairs on phones with an odd last button across the row. Previously "Xong phần này" could sit alone under two buttons.
  - Settings: "Giọng đọc" has its own card (install steps beside the voice choice on wide screens); camera games and adult lock use full-width cards. No more short cards beside tall ones.
  - Adult menu: 2 columns, "Khóa lại ngay" across the bottom (was 3 columns with one button alone and labels wrapping to 4 lines).
  - Child home: with an odd number of games (advanced activities or camera games on), the last card is centred.
  - "Giơ tay chọn": the camera preview is as wide as the two choices.
  - New tests/layout.spec.js checks button and card groups for a lone last item on phone, tablet and desktop sizes, in both modes.
- A2: install steps for Vietnamese voices use the English menu names; Windows names Settings → Time & language → Speech → Add voices, and all steps say to close the browser fully before reopening the app.

- A2 (Layer 1): the app reads aloud only with a Vietnamese voice. It picks one explicitly (exact vi-VN first, then voices that work offline) instead of letting the browser fall back to the system voice, which often read Vietnamese with English pronunciation.
- A2: new setting "Giọng đọc" lists the Vietnamese voices on the device ("Tự động" by default) with a "Nghe thử" button. A saved voice that is missing on another device is kept, and "Tự động" is used meanwhile.
- A2: on a device without a Vietnamese voice the app stays silent (text and pictures only), hides the "Nghe" and "Đọc" buttons (except for packs with a recorded voice), shows install steps in Settings and tells the adult once. Browsers without speech support no longer show a warning toast for every sentence.
- Tests: tests/a2-voice.spec.js; the test helper now fakes the device's voice list.

## 3.2.1 — 2026-12-06

- B1: the break reminder dropdown offers "Sau 4 phút" (the default); saving Settings no longer turns reminders off.
- B2: `html[data-screen]` is only set after the adult-gate check.
- B4: "Yên hơn" on the communication board silences narration and sound effects for the rest of the activity, without changing saved settings.
- B5: the break reminder counts only playing time and repeats after each resume.
- B6: each dialog returns focus to its own opener, also when dialogs follow each other.
- B10: one data schema version (4) for progress, full backup and progress export; backups from a newer app version are refused.
- B11: imported content packs get unique item ids.
- B13: a break reminder never opens behind the communication board; it waits until the board closes.
- B3 + B12: new setting "Khóa khu vực người lớn" (on by default, in every mode). Presets no longer remove the lock, and the adult-area button is visible in general mode too, so adults can always reach Settings. With the lock off, the button opens the adult menu without press-and-hold.
- B4: while "Yên hơn" is active, the play bar shows "Đang yên lặng · Bật tiếng" to turn sound back on.
- B5: the break reminder also stops counting while the app is in the background.
- B7: the service worker loads the page, scripts and styles from the network first (cache when offline or after 4 s), so a new release is used on the next load. An open page shows "Có bản mới của ứng dụng. [Tải lại]" when an update is ready, never during an activity. CI checks that `VERSION` in `sw.js` matches the newest CHANGELOG version.
- B9: the classify activity now says "2 nhóm" (every set has 2 groups).
- CI: Playwright browser tests run on every push and pull request.
- Docs: README and CONTRIBUTING describe the test suite, testing on a phone, which files to deploy, how updates reach users, and the release version bump.

## 3.2 — 2026-09-24

Production v3.2 release.

- Improved separation between child and adult navigation.
- Refined the adult-page hierarchy.
- Fixed desktop toast collision and ghost states.
- Compacted the mobile child home experience.
- Added vector Daily Routine pictograms.
- Completed Vietnamese labels for activity information.
- Refined support-preset wording.
- Completed the real completion flow.

Earlier repository history contains the original prototype implementation.
