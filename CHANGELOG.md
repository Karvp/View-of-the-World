# Changelog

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
