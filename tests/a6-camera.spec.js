// A6 Phase 2a — camera movement games ("Chạm bong bóng", "Giơ tay chọn").
// See implement_docs/improvements_A6_phase2.txt.
//
// The camera and MediaPipe are replaced by fakes (tests/support/motion.js):
// tests place a "hand" at a chosen position and check what the games do.
// tests/a6-mediapipe.spec.js runs the real hand tracker once.

const { test, expect } = require("@playwright/test");
const { seedStorage, openApp, openAdultScreen } = require("./support/helpers");
const { fakeMotion, setHand, setHands, clearHands, cameraState, aimHandAt } = require("./support/motion");

const CAMERA_ON = { cameraGames: true };

// Requests made by the service worker bypass page.route, so the fakes would
// not be used. The download test checks Cache Storage directly instead.
test.use({ serviceWorkers: "block" });

async function startMotionGame(page, type) {
  await page.locator(`.child-activity-grid [data-activity="${type}"]`).click();
  await expect(page.locator("#playScreen")).toHaveClass(/is-active/);
  await page.locator(".round-intro .primary-button").click();
}

async function expectCameraOn(page, on) {
  await expect.poll(async () => (await cameraState(page)).active).toBe(on ? 1 : 0);
}

test.describe("A6 camera games on the home screen", () => {
  test("hidden until an adult turns them on", async ({ page }) => {
    await openApp(page);
    await expect(page.locator('.child-activity-grid [data-activity="bubbles"]')).toBeHidden();
    await expect(page.locator('.child-activity-grid [data-activity="reach"]')).toBeHidden();
  });

  test("shown when camera games are on", async ({ page }) => {
    await seedStorage(page, { preferences: CAMERA_ON });
    await openApp(page);
    await expect(page.locator('.child-activity-grid [data-activity="bubbles"]')).toBeVisible();
    await expect(page.locator('.child-activity-grid [data-activity="reach"]')).toBeVisible();
  });
});

test.describe("A6 privacy: when the camera is on", () => {
  test.beforeEach(async ({ page }) => {
    await fakeMotion(page);
    await seedStorage(page, { preferences: CAMERA_ON });
    await openApp(page);
  });

  test("not before the child presses Play; on with a visible badge while playing", async ({ page }) => {
    await page.locator('.child-activity-grid [data-activity="bubbles"]').click();
    await page.waitForTimeout(300);
    expect((await cameraState(page)).opens).toBe(0);

    await page.locator(".round-intro .primary-button").click();
    await expectCameraOn(page, true);
    await expect(page.locator(".motion-badge")).toBeVisible();
    await expect(page.locator(".motion-badge")).toHaveText(/Camera đang bật/);
  });

  test("off while paused, back on after resuming", async ({ page }) => {
    await startMotionGame(page, "bubbles");
    await expectCameraOn(page, true);
    await page.locator("#pauseBtn").click();
    await expectCameraOn(page, false);
    await page.locator("#resumeBtn").click();
    await expectCameraOn(page, true);
  });

  test("off while the communication board is open", async ({ page }) => {
    await startMotionGame(page, "reach");
    await expectCameraOn(page, true);
    await page.locator("#communicationBtn").click();
    await expectCameraOn(page, false);
    await page.keyboard.press("Escape");
    await expectCameraOn(page, true);
  });

  test("off when the app goes to the background", async ({ page }) => {
    await startMotionGame(page, "bubbles");
    await expectCameraOn(page, true);
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expectCameraOn(page, false);
  });

  test("off after leaving the activity", async ({ page }) => {
    await startMotionGame(page, "bubbles");
    await expectCameraOn(page, true);
    await page.locator("#leaveActivityBtn").click();
    await page.locator("#appDialogConfirmBtn").click();
    await expect(page.locator("#homeScreen")).toHaveClass(/is-active/);
    await expectCameraOn(page, false);
  });
});

test.describe("A6 privacy: while the hand model is still loading", () => {
  test.beforeEach(async ({ page }) => {
    await fakeMotion(page, { slowModel: true });
    await seedStorage(page, { preferences: CAMERA_ON });
    await openApp(page);
    await startMotionGame(page, "bubbles");
    await expectCameraOn(page, true);
  });

  test("the camera preview and badge show as soon as the camera is on", async ({ page }) => {
    await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "camera");
    await expect(page.locator(".motion-badge")).toBeVisible();
    await expect(page.locator(".motion-video")).toHaveCSS("opacity", "0.55");
    await page.evaluate(() => window.__finishModel(true));
    await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "tracking");
  });

  test("pausing turns the camera off at once, and it stays off when the model arrives", async ({ page }) => {
    await page.locator("#pauseBtn").click();
    await expectCameraOn(page, false);
    await page.evaluate(() => window.__finishModel(true));
    await page.waitForTimeout(300);
    expect(await cameraState(page)).toMatchObject({ opens: 1, active: 0 });
  });

  test("a failed model load turns the camera off and falls back to touch", async ({ page }) => {
    await page.evaluate(() => window.__finishModel(false));
    await expectCameraOn(page, false);
    await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "error");
  });
});

// Review 2026-12-08: the real motion/camera.js, with a fake device whose
// getUserMedia and video.play() finish when the test says so.
test.describe("A6 privacy: stopping while the camera is still opening", () => {
  test.beforeEach(async ({ page }) => {
    await fakeMotion(page, { realCamera: true });
    await seedStorage(page, { preferences: CAMERA_ON });
    await openApp(page);
  });

  const liveStreams = (page) => page.evaluate(() => window.__device.liveStreams());
  const pause = (page) => page.locator("#pauseBtn").click();
  const resume = (page) => page.locator("#resumeBtn").click();


  test("shows the camera badge before video.play() resolves", async ({ page }) => {
    await page.evaluate(() => { window.__device.holdPlay = true; });
    await startMotionGame(page, "bubbles");
    await expect.poll(() => page.evaluate(() => window.__device.plays.length)).toBe(1);
    expect(await liveStreams(page)).toBe(1);
    await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "camera");
    await expect(page.locator(".motion-badge")).toBeVisible();
    await expect(page.locator(".motion-video")).toHaveCSS("opacity", "0.55");
    await pause(page);
    await expect.poll(() => liveStreams(page)).toBe(0);
    await page.evaluate(() => window.__device.finishPlay(0));
    await expect(page.locator(".motion-badge")).toBeHidden();
  });

  test("pausing while video.play() is pending turns the camera off at once", async ({ page }) => {
    await page.evaluate(() => { window.__device.holdPlay = true; });
    await startMotionGame(page, "bubbles");
    await expect.poll(() => page.evaluate(() => window.__device.plays.length)).toBe(1);
    expect(await liveStreams(page)).toBe(1);

    await pause(page);
    await expect.poll(() => liveStreams(page)).toBe(0);
    // play() finishing later must not bring the camera back.
    await page.evaluate(() => window.__device.finishPlay(0));
    await page.waitForTimeout(300);
    expect(await liveStreams(page)).toBe(0);
    await expect(page.locator(".motion-video")).toHaveJSProperty("srcObject", null);
  });

  test("pausing while the camera permission is pending never shows the camera", async ({ page }) => {
    await page.evaluate(() => { window.__device.holdOpen = true; });
    await startMotionGame(page, "bubbles");
    await expect.poll(() => page.evaluate(() => window.__device.opens.length)).toBe(1);
    await pause(page);
    await page.evaluate(() => window.__device.finishOpen(0));
    await page.waitForTimeout(300);
    expect(await liveStreams(page)).toBe(0);
    await expect(page.locator(".motion-video")).toHaveJSProperty("srcObject", null);
  });

  test("a quick pause and resume keeps the new camera preview", async ({ page }) => {
    await page.evaluate(() => { window.__device.holdPlay = true; });
    await startMotionGame(page, "bubbles");
    await expect.poll(() => page.evaluate(() => window.__device.plays.length)).toBe(1);

    // Pause and resume before the first camera finished starting.
    await pause(page);
    await resume(page);
    await expect.poll(() => page.evaluate(() => window.__device.plays.length)).toBe(2);
    // The new camera starts first, then the old play() finishes.
    await page.evaluate(() => window.__device.finishPlay(1));
    await page.evaluate(() => window.__device.finishPlay(0));

    await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "tracking");
    await page.waitForTimeout(300);
    expect(await liveStreams(page)).toBe(1);
    // The preview shows the live (second) stream.
    expect(await page.evaluate(() => {
      const video = document.querySelector(".motion-video");
      return video.srcObject === window.__device.streams[1] && !video.paused;
    })).toBe(true);
  });

  test("a quick pause and resume while the permission is pending keeps the new preview", async ({ page }) => {
    await page.evaluate(() => { window.__device.holdOpen = true; });
    await startMotionGame(page, "bubbles");
    await expect.poll(() => page.evaluate(() => window.__device.opens.length)).toBe(1);
    await pause(page);
    await resume(page);
    await expect.poll(() => page.evaluate(() => window.__device.opens.length)).toBe(2);
    await page.evaluate(() => window.__device.finishOpen(1));
    await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "tracking");
    // The old request finishes last: its camera goes straight off.
    await page.evaluate(() => window.__device.finishOpen(0));
    await page.waitForTimeout(300);
    expect(await liveStreams(page)).toBe(1);
    expect(await page.evaluate(() => document.querySelector(".motion-video").srcObject === window.__device.streams[0])).toBe(true);
  });
});

test.describe("A6 'Chạm bong bóng'", () => {
  test("a hand on a bubble pops it; popping them all finishes the part", async ({ page }) => {
    await fakeMotion(page);
    await seedStorage(page, { preferences: CAMERA_ON });
    await openApp(page);
    await startMotionGame(page, "bubbles");
    await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "tracking");

    // High support (default): 5 bubbles per part.
    for (let popped = 1; popped <= 5; popped += 1) {
      const bubble = page.locator(".bubble:not(.is-popping)").first();
      await aimHandAt(page, bubble);
      await expect(page.locator(".bubble-counter .is-done")).toHaveCount(popped);
      await clearHands(page);
    }
    await expect(page.locator(".round-break")).toBeVisible();
    await expectCameraOn(page, false);
  });

  test("a hand away from every bubble pops nothing", async ({ page }) => {
    await fakeMotion(page);
    await seedStorage(page, { preferences: CAMERA_ON });
    await openApp(page);
    await startMotionGame(page, "bubbles");
    await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "tracking");
    // Reduced motion (default) keeps bubbles between 30% and 80% of the height.
    await setHand(page, 0.5, 0.02);
    await page.waitForTimeout(800);
    await expect(page.locator(".bubble-counter .is-done")).toHaveCount(0);
  });

  test("without camera permission the game is played by touch", async ({ page }) => {
    await fakeMotion(page, { cameraError: "denied" });
    await seedStorage(page, { preferences: CAMERA_ON });
    await openApp(page);
    await startMotionGame(page, "bubbles");
    await expect(page.locator(".motion-status")).toContainText("chưa cho dùng camera");
    await expect(page.locator("#gameInstruction")).toHaveText("Chạm vào bong bóng.");

    for (let popped = 1; popped <= 5; popped += 1) {
      // Later bubbles paint above earlier siblings if they overlap.
      await page.locator(".bubble:not(.is-popping)").last().click();
      await expect(page.locator(".bubble-counter .is-done")).toHaveCount(popped);
    }
    await expect(page.locator(".round-break")).toBeVisible();
  });
});

test.describe("A6 'Giơ tay chọn'", () => {
  test.beforeEach(async ({ page }) => {
    await fakeMotion(page);
    await seedStorage(page, { preferences: CAMERA_ON });
    await openApp(page);
    await startMotionGame(page, "reach");
    await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "tracking");
  });

  test("holding a hand on one side chooses that picture", async ({ page }) => {
    await setHand(page, 0.85, 0.5);
    await expect(page.locator('.reach-choice[data-zone="right"]')).toHaveClass(/is-hand-over/);
    await expect(page.locator("#answerFeedback")).toBeVisible({ timeout: 3000 });
  });

  test("passing a hand quickly over a side chooses nothing", async ({ page }) => {
    await setHand(page, 0.15, 0.5);
    await page.waitForTimeout(400);
    await setHand(page, 0.5, 0.5);
    await page.waitForTimeout(1600);
    await expect(page.locator("#answerFeedback")).toBeHidden();
  });

  test("two hands on different sides choose nothing", async ({ page }) => {
    await setHands(page, [[0.15, 0.5], [0.85, 0.5]]);
    await page.waitForTimeout(1800);
    await expect(page.locator("#answerFeedback")).toBeHidden();
  });

  test("touch still works", async ({ page }) => {
    await page.locator('.reach-choice[data-zone="left"]').click();
    await expect(page.locator("#answerFeedback")).toBeVisible();
  });
});

test.describe("A6 Settings: download for offline use", () => {
  test("turning camera games on downloads the files; turning them off removes them", async ({ page }) => {
    await openApp(page);
    await openAdultScreen(page, "settings");
    await expect(page.locator("#cameraDataStatus")).toContainText("Đang tắt");

    await page.locator("#cameraGamesSetting").check();
    await page.locator("#saveSettingsBtn").click();
    await expect(page.locator("#toastMessage")).toHaveText("Đã tải xong dữ liệu trò chơi camera.", { timeout: 30000 });
    const cached = await page.evaluate(async () => {
      const cache = await caches.open("votw-motion-1.3.0");
      return (await cache.keys()).map((request) => new URL(request.url).pathname).sort();
    });
    expect(cached).toEqual([
      "/assets/vendor/mediapipe/models/hand_landmarker-float16-v1.task",
      "/assets/vendor/mediapipe/tasks-vision-1.3.0/vision_bundle.js",
      "/assets/vendor/mediapipe/tasks-vision-1.3.0/wasm/vision_wasm_internal.js",
      "/assets/vendor/mediapipe/tasks-vision-1.3.0/wasm/vision_wasm_internal.wasm"
    ]);

    await openAdultScreen(page, "settings");
    await expect(page.locator("#cameraDataStatus")).toContainText("Đã tải dữ liệu camera");
    await page.locator("#cameraGamesSetting").uncheck();
    await page.locator("#saveSettingsBtn").click();
    await expect.poll(() => page.evaluate(() => caches.has("votw-motion-1.3.0"))).toBe(false);
  });
});

test.describe("A6 adult game catalog", () => {
  test("camera games are listed; while off they say how to turn them on", async ({ page }) => {
    await openApp(page);
    await openAdultScreen(page, "guide");
    await page.locator('[data-guide-filter="motor"]').click();
    const cards = page.locator(".adult-game-card");
    await expect(cards).toHaveCount(2);
    await expect(cards.first()).toContainText("Đang tắt");
    await page.locator('[data-game-info="bubbles"]').click();
    await expect(page.locator("#startFromGameInfoBtn")).toBeDisabled();
  });
});

test.describe("A6 tuning tools (?motion-debug=1)", () => {
  test("shows frame rate and records hand coordinates only", async ({ page }) => {
    await fakeMotion(page);
    await seedStorage(page, { preferences: CAMERA_ON });
    await page.goto("/index.php?motion-debug=1");
    await startMotionGame(page, "bubbles");
    await setHand(page, 0.5, 0.02);
    await expect(page.locator("[data-motion-stats]")).toContainText("1 tay");

    await page.locator("[data-motion-record]").click();
    await page.waitForTimeout(500);
    const downloadPromise = page.waitForEvent("download");
    await page.locator("[data-motion-record]").click();
    const download = await downloadPromise;
    const data = JSON.parse(require("node:fs").readFileSync(await download.path(), "utf8"));
    expect(data.schema).toBe("votw-hand-landmarks");
    expect(data.frames.length).toBeGreaterThan(0);
    expect(data.frames[0].hands[0]).toHaveLength(21);
    expect(Object.keys(data.frames[0]).sort()).toEqual(["hands", "t"]);
  });

  test("without the flag there is no recording button", async ({ page }) => {
    await fakeMotion(page);
    await seedStorage(page, { preferences: CAMERA_ON });
    await openApp(page);
    await startMotionGame(page, "bubbles");
    await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "tracking");
    await expect(page.locator("[data-motion-record]")).toHaveCount(0);
  });
});
