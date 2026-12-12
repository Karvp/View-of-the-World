// Section B — bug-fix tests. See implement_docs/improvements_section_B.txt.
//
// Written BEFORE the fixes: tests for unfixed bugs are expected to fail until
// the matching fix lands. Tests marked "guard" pass today and must keep passing.

const { test, expect } = require("@playwright/test");
const {
  seedStorage,
  readStorage,
  recordSpeech,
  spokenCount,
  openApp,
  holdAdultButton,
  openAdultScreen,
  startActivity
} = require("./support/helpers");

// Preferences produced by the "Cân bằng" (balanced) preset.
const BALANCED_PREFERENCES = {
  visualMode: "bright", highContrast: false, reduceMotion: false, sound: false,
  narration: true, textSize: "1", largeTargets: true, preschoolMode: false,
  labels: true, pace: "steady"
};

test.describe("smoke", () => {
  test("guard: app loads without script errors", async ({ page }) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await openApp(page);
    expect(errors).toEqual([]);
  });
});

test.describe("B1 break reminder setting", () => {
  test("default break time is shown as selected in Settings", async ({ page }) => {
    await openApp(page);
    await openAdultScreen(page, "settings");
    const stored = (await readStorage(page, "preferences"))?.breakMinutes ?? 4;
    await expect(page.locator("#breakSetting")).toHaveValue(String(stored));
  });

  test("saving Settings without changes keeps the break reminder on", async ({ page }) => {
    await openApp(page);
    await openAdultScreen(page, "settings");
    await page.locator("#saveSettingsBtn").click();
    const preferences = await readStorage(page, "preferences");
    expect(preferences.breakMinutes).toBeGreaterThan(0);
  });

  for (const minutes of [0, 3, 4, 5, 8]) {
    test(`stored break time ${minutes} has a matching option`, async ({ page }) => {
      await seedStorage(page, { preferences: { breakMinutes: minutes } });
      await openApp(page);
      await openAdultScreen(page, "settings");
      await expect(page.locator("#breakSetting")).toHaveValue(String(minutes));
    });
  }
});

test.describe("B2 screen state matches the visible screen", () => {
  test("guard: a blocked adult route leaves html[data-screen] on home", async ({ page }) => {
    await openApp(page);
    await page.locator("#adultGateBtn").click();
    await page.locator("#closeAdultGateBtn").click();
    await expect(page.locator("html")).toHaveAttribute("data-screen", "home");
    await expect(page.locator("#homeScreen")).toHaveClass(/is-active/);
  });

  test("guard: html[data-screen] follows every visited screen", async ({ page }) => {
    await openApp(page);
    for (const name of ["progress", "guide", "packs", "settings"]) {
      await openAdultScreen(page, name);
      await expect(page.locator("html")).toHaveAttribute("data-screen", name);
      await page.locator(".brand").click();
      await expect(page.locator("html")).toHaveAttribute("data-screen", "home");
    }
  });
});

test.describe("B3 adult lock does not depend on presets", () => {
  test("Settings has an adult-lock option, on by default", async ({ page }) => {
    await openApp(page);
    await openAdultScreen(page, "settings");
    await expect(page.locator("#adultLockSetting")).toBeChecked();
  });

  test("after the Balanced preset, the adult area still needs press-and-hold", async ({ page }) => {
    await openApp(page);
    await openAdultScreen(page, "settings");
    await page.locator('[data-preset="balanced"]').click();
    await page.locator("#saveSettingsBtn").click();
    await page.reload();

    await expect(page.locator("#adultGateBtn")).toBeVisible();
    await page.locator("#adultGateBtn").click();
    await expect(page.locator("#adultHoldBtn")).toBeVisible();
    await expect(page.locator("#settingsScreen")).not.toHaveClass(/is-active/);
  });
});

test.describe("B3 adult lock turned off", () => {
  test("the gate button opens the adult menu without press-and-hold", async ({ page }) => {
    await seedStorage(page, { preferences: { ...BALANCED_PREFERENCES, adultLock: false } });
    await openApp(page);
    await page.locator("#adultGateBtn").click();
    await expect(page.locator("#adultHoldBtn")).toBeHidden();
    await expect(page.locator("#adultLockNowBtn")).toBeHidden();
    await page.locator('[data-adult-destination="settings"]').click();
    await expect(page.locator("#settingsScreen")).toHaveClass(/is-active/);
    await expect(page.locator("#adultLockSetting")).not.toBeChecked();
  });

  test("restoring defaults turns the lock back on", async ({ page }) => {
    await seedStorage(page, { preferences: { adultLock: false } });
    await openApp(page);
    await openAdultScreen(page, "settings");
    await page.locator("#restoreDefaultsBtn").click();
    await page.locator("#appDialogConfirmBtn").click();
    await expect.poll(async () => (await readStorage(page, "preferences"))?.adultLock).toBe(true);
  });
});

test.describe("B12 adult area reachable in non-preschool mode", () => {
  test("adults can open Settings from home when preschool mode is off", async ({ page }) => {
    await seedStorage(page, { preferences: BALANCED_PREFERENCES });
    await openApp(page);
    await expect(page.locator("#adultGateBtn")).toBeVisible();
    await openAdultScreen(page, "settings");
  });
});

test.describe("B4 'Yên hơn' on the communication board", () => {
  test("stops narration for the rest of the activity", async ({ page }) => {
    await recordSpeech(page);
    await openApp(page);
    await startActivity(page, "daily");

    await page.locator("#communicationBtn").click();
    await page.locator("#communicationMoreBtn").click();
    await page.locator('[data-comm="quiet"]').click();
    const afterQuiet = await spokenCount(page);

    await page.locator(".daily-choice").first().click();
    await page.waitForTimeout(300);
    expect(await spokenCount(page)).toBe(afterQuiet);
  });

  test("is temporary: saved settings are unchanged and the next activity speaks again", async ({ page }) => {
    await recordSpeech(page);
    await openApp(page);
    await startActivity(page, "daily");
    await page.locator("#communicationBtn").click();
    await page.locator("#communicationMoreBtn").click();
    await page.locator('[data-comm="quiet"]').click();

    const preferences = await readStorage(page, "preferences");
    expect(preferences?.narration ?? true).toBe(true);

    await page.locator("#leaveActivityBtn").click();
    await page.locator("#appDialogConfirmBtn").click();
    const beforeNext = await spokenCount(page);
    await startActivity(page, "daily");
    expect(await spokenCount(page)).toBeGreaterThan(beforeNext);
  });
});

test.describe("B4 'Đang yên lặng' chip", () => {
  test("shows while quiet and turns narration back on when pressed", async ({ page }) => {
    await recordSpeech(page);
    await openApp(page);
    await startActivity(page, "daily");
    await expect(page.locator("#quietModeChip")).toBeHidden();

    await page.locator("#communicationBtn").click();
    await page.locator("#communicationMoreBtn").click();
    await page.locator('[data-comm="quiet"]').click();
    await expect(page.locator("#quietModeChip")).toBeVisible();

    await page.locator("#quietModeChip").click();
    await expect(page.locator("#quietModeChip")).toBeHidden();
    const before = await spokenCount(page);
    await page.locator(".daily-choice").first().click();
    await expect.poll(() => spokenCount(page)).toBeGreaterThan(before);
  });
});

test.describe("B5 break reminder timing", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install();
    await seedStorage(page, { preferences: { breakMinutes: 3 } });
    await openApp(page);
    await startActivity(page, "daily");
  });

  test("guard: first reminder appears after 3 minutes of play", async ({ page }) => {
    await page.clock.fastForward("03:05");
    await expect(page.locator("#pauseModal")).toBeVisible();
  });

  test("a second reminder appears 3 minutes after resuming", async ({ page }) => {
    await page.clock.fastForward("03:05");
    await page.locator("#resumeBtn").click();
    await expect(page.locator("#pauseModal")).toBeHidden();
    await page.clock.fastForward("03:05");
    await expect(page.locator("#pauseModal")).toBeVisible();
  });

  test("time spent paused does not count towards the reminder", async ({ page }) => {
    await page.clock.fastForward("01:00");
    await page.locator("#pauseBtn").click();
    const manualTitle = await page.locator("#pauseTitle").textContent();

    await page.clock.fastForward("05:00");
    await expect(page.locator("#pauseTitle")).toHaveText(manualTitle);

    await page.locator("#resumeBtn").click();
    await page.clock.fastForward("01:30");
    await expect(page.locator("#pauseModal")).toBeHidden();
    await page.clock.fastForward("00:40");
    await expect(page.locator("#pauseModal")).toBeVisible();
  });
});

test.describe("B5 break reminder and background tabs", () => {
  test("time with the app in the background does not count", async ({ page }) => {
    await page.clock.install();
    await seedStorage(page, { preferences: { breakMinutes: 3 } });
    await openApp(page);
    await startActivity(page, "daily");
    const setHidden = (hidden) => page.evaluate((value) => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => value });
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (value ? "hidden" : "visible") });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);

    await page.clock.fastForward("01:00");
    await setHidden(true);
    await page.clock.fastForward("10:00");
    await setHidden(false);
    await expect(page.locator("#pauseModal")).toBeHidden();

    await page.clock.fastForward("01:30");
    await expect(page.locator("#pauseModal")).toBeHidden();
    await page.clock.fastForward("00:40");
    await expect(page.locator("#pauseModal")).toBeVisible();
  });
});

test.describe("B13 break reminder never opens behind the communication board", () => {
  test.beforeEach(async ({ page }) => {
    await page.clock.install();
    await seedStorage(page, { preferences: { breakMinutes: 3 } });
    await openApp(page);
    await startActivity(page, "daily");
  });

  test("the reminder waits while the child is using the communication board", async ({ page }) => {
    await page.locator("#communicationBtn").click();
    await expect(page.locator("#communicationModal")).toBeVisible();
    await page.clock.fastForward("03:05");
    await expect(page.locator("#pauseModal")).toBeHidden();

    await page.locator("#closeCommunicationBtn").click();
    await expect(page.locator("#pauseModal")).toBeVisible();
    await page.locator("#resumeBtn").click();
    await expect(page.locator("#pauseModal")).toBeHidden();
  });
});

test.describe("B6 focus returns correctly when dialogs follow each other", () => {
  test("after a deferred reminder, focus returns to the communication button", async ({ page }) => {
    await page.clock.install();
    await seedStorage(page, { preferences: { breakMinutes: 3 } });
    await openApp(page);
    await startActivity(page, "daily");

    await page.locator("#communicationBtn").click();
    await page.clock.fastForward("03:05");
    await page.keyboard.press("Escape");
    await expect(page.locator("#communicationModal")).toBeHidden();
    await expect(page.locator("#pauseModal")).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.locator("#pauseModal")).toBeHidden();
    await expect(page.locator("#communicationBtn")).toBeFocused();
  });

  test("guard: closing a single dialog returns focus to its opener", async ({ page }) => {
    await openApp(page);
    await startActivity(page, "daily");
    await page.locator("#pauseBtn").click();
    await page.locator("#resumeBtn").click();
    await expect(page.locator("#pauseBtn")).toBeFocused();
  });
});

test.describe("B7 service worker updates", { tag: "@sw" }, () => {
  // These tests change the server's build marker, which is shared by the
  // whole test server. The @sw tag puts them in the "service-worker" project
  // (playwright.config.js), which runs one test at a time, also with
  // --repeat-each. A failure does not skip the rest.
  test.describe.configure({ mode: "default" });

  async function openControlledPage(page) {
    await page.request.get("/__test__/build?v=v1");
    await openApp(page);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  }

  test.afterEach(async ({ page }) => {
    await page.request.get("/__test__/build?v=v1");
  });

  test("new HTML stays on the previous release until the update is accepted", async ({ page }) => {
    await openControlledPage(page);
    await expect(page.locator('meta[name="test-build"]')).toHaveAttribute("content", "v1");

    await page.request.get("/__test__/build?v=v2");
    await page.reload();
    // A currently active worker must not show new HTML before the next
    // complete release has been installed and explicitly accepted.
    await expect(page.locator('meta[name="test-build"]')).toHaveAttribute("content", "v1");
    await expect.poll(() => page.evaluate(() => window.__testBuild)).toBe("v1");
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await expect(page.locator("#appUpdateBanner")).toBeVisible({ timeout: 10_000 });
    await page.locator("#appUpdateReloadBtn").click();
    await expect(page.locator('meta[name="test-build"]')).toHaveAttribute("content", "v2");
    await expect.poll(() => page.evaluate(() => window.__testBuild)).toBe("v2");
  });

  test("an open page offers to reload when a new version is ready", async ({ page }) => {
    await openControlledPage(page);
    await page.request.get("/__test__/build?v=v2");
    await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
    });
    await expect(page.locator("#appUpdateBanner")).toBeVisible({ timeout: 10_000 });
  });

  test("pressing 'Tải lại' switches to the new version", async ({ page }) => {
    await openControlledPage(page);
    await page.request.get("/__test__/build?v=v2");
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await expect(page.locator("#appUpdateBanner")).toBeVisible({ timeout: 10_000 });

    await Promise.all([
      page.waitForEvent("load"),
      page.locator("#appUpdateReloadBtn").click()
    ]);
    await expect(page.locator('meta[name="test-build"]')).toHaveAttribute("content", "v2");
    await expect(page.locator("#appUpdateBanner")).toBeHidden();
  });

  test("the update banner never shows during an activity", async ({ page }) => {
    await openControlledPage(page);
    await startActivity(page, "daily");
    await page.request.get("/__test__/build?v=v2");
    await page.evaluate(async () => { await (await navigator.serviceWorker.ready).update(); });
    await expect.poll(() => page.evaluate(async () => Boolean((await navigator.serviceWorker.ready) && (await navigator.serviceWorker.getRegistration()).waiting)), { timeout: 10_000 }).toBe(true);
    await expect(page.locator("#appUpdateBanner")).toBeHidden();

    await page.locator("#leaveActivityBtn").click();
    await page.locator("#appDialogConfirmBtn").click();
    await expect(page.locator("#appUpdateBanner")).toBeVisible();
  });

  // Review 2026-12-08: on a slow connection the page and its scripts must
  // come from the same release (the server's build label marks both).
  test("a new page never runs with the previous release's scripts", async ({ page }) => {
    test.setTimeout(60_000);
    await openControlledPage(page);
    await expect.poll(() => page.evaluate(() => window.__testBuild)).toBe("v1");

    // New release; the page arrives quickly, scripts and styles are slow.
    // The controlling worker must retain its old HTML + code together.
    await page.request.get("/__test__/build?v=v2&slow=code");
    await page.reload({ timeout: 30_000 });
    await expect(page.locator('meta[name="test-build"]')).toHaveAttribute("content", "v1");
    await expect.poll(() => page.evaluate(() => window.__testBuild)).toBe("v1");
  });

  test("a page answered from the cache runs with its own release's scripts", async ({ page }) => {
    test.setTimeout(60_000);
    await openControlledPage(page);

    // New release; now the page itself is slow, so the cached v1 page is shown.
    await page.request.get("/__test__/build?v=v2&slow=page");
    await page.reload({ timeout: 30_000 });
    await expect(page.locator('meta[name="test-build"]')).toHaveAttribute("content", "v1");
    await expect.poll(() => page.evaluate(() => window.__testBuild)).toBe("v1");
  });

  test("an interrupted update, then an offline reload, shows the previous release complete", async ({ page, context }) => {
    test.setTimeout(60_000);
    await openControlledPage(page);

    // A new release is deployed, but one of its files can't be downloaded,
    // so the new service worker never finishes installing.
    await page.request.get("/__test__/build?v=v2&fail=motion.css");
    await page.reload();
    await expect(page.locator('meta[name="test-build"]')).toHaveAttribute("content", "v1");
    await expect.poll(() => page.evaluate(() => window.__testBuild)).toBe("v1");
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update().catch(() => {}); });
    await expect.poll(() => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return !registration.installing && !registration.waiting;
    })).toBe(true);

    await context.setOffline(true);
    await page.reload();
    // The page, its script and every style come from the v1 release.
    await expect(page.locator('meta[name="test-build"]')).toHaveAttribute("content", "v1");
    await expect.poll(() => page.evaluate(() => window.__testBuild)).toBe("v1");
    expect(await page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"]')]
      .map((link) => ({ href: link.getAttribute("href"), loaded: Boolean(link.sheet?.cssRules.length) }))
      .filter((sheet) => !sheet.loaded))).toEqual([]);
    await expect(page.locator("#homeTitle")).toBeVisible();
    await context.setOffline(false);
  });


  test("stale JS returning HTTP 200 cannot enter the new release cache", async ({ page, context }) => {
    test.setTimeout(60_000);
    await openControlledPage(page);
    await page.request.get("/__test__/build?v=v2&stale=app.js");
    await page.reload();
    await expect(page.locator('meta[name="test-build"]')).toHaveAttribute("content", "v1");
    await expect.poll(() => page.evaluate(() => window.__testBuild)).toBe("v1");
    await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update().catch(() => {}); });
    await expect.poll(() => page.evaluate(async () => {
      const registration = await navigator.serviceWorker.getRegistration();
      return !registration.installing && !registration.waiting;
    })).toBe(true);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator('meta[name="test-build"]')).toHaveAttribute("content", "v1");
    await expect.poll(() => page.evaluate(() => window.__testBuild)).toBe("v1");
    await expect(page.locator("#homeTitle")).toBeVisible();
    await context.setOffline(false);
  });

  test("guard: the app still opens offline", async ({ page, context }) => {
    await openControlledPage(page);
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator("#homeTitle")).toBeVisible();
    await context.setOffline(false);
  });
});

// Decision 2026-11-20: every set keeps 2 groups and the text now says
// "2 nhóm" instead of "2–3 nhóm".
test.describe("B9 classify activity group count", () => {
  for (const [supportLevel, expected] of [["high", 2], ["medium", 2], ["low", 2]]) {
    test(`support level ${supportLevel} shows ${expected} groups`, async ({ page }) => {
      await seedStorage(page, { preferences: { supportLevel, showAdvancedActivities: true } });
      await openApp(page);
      await startActivity(page, "classify");
      await expect(page.locator(".classify-choice")).toHaveCount(expected);
    });
  }

  test("the activity info promises 2 groups, matching the game", async ({ page }) => {
    await seedStorage(page, { preferences: { showAdvancedActivities: true } });
    await openApp(page);
    await openAdultScreen(page, "guide");
    await page.locator('[data-game-info="classify"]').first().click();
    await expect(page.locator("#gameInfoModal")).toBeVisible();
    await expect(page.locator("#gameInfoModal")).not.toContainText("2–3 nhóm");
    await expect(page.locator("#gameInfoSession")).toContainText("2 nhóm");
  });
});

test.describe("B10 data schema version", () => {
  async function downloadJson(page, buttonSelector) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator(buttonSelector).click()
    ]);
    const fs = require("node:fs");
    return JSON.parse(fs.readFileSync(await download.path(), "utf8"));
  }

  test("full backup and progress export use one schema version", async ({ page }) => {
    await openApp(page);
    await openAdultScreen(page, "progress");
    const backup = await downloadJson(page, "#backupAllBtn");
    const progressExport = await downloadJson(page, "#exportDataBtn");

    expect(backup.schemaVersion).toBe(backup.progress.version);
    expect(progressExport.schemaVersion).toBe(backup.schemaVersion);
  });

  test("guard: an older v3.1 backup still restores", async ({ page }) => {
    await openApp(page);
    await openAdultScreen(page, "progress");
    const oldBackup = {
      schema: "votw-full-backup",
      schemaVersion: 3.1,
      preferences: { visualMode: "calm" },
      progress: {
        version: 2.9,
        sessions: [
          { activity: "match", startedAt: "2026-09-01T08:00:00.000Z", durationSeconds: 180, totalRounds: 2 },
          { activity: "daily", startedAt: "2026-09-02T08:00:00.000Z", durationSeconds: 200, totalRounds: 2 }
        ]
      },
      contentPacks: []
    };
    await page.locator("#restoreBackupInput").setInputFiles({
      name: "old-backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(oldBackup))
    });
    await page.locator("#appDialogConfirmBtn").click();
    await expect.poll(async () => (await readStorage(page, "progress"))?.sessions?.length).toBe(2);
  });

  test("a backup from a newer app version is refused and nothing changes", async ({ page }) => {
    await openApp(page);
    await openAdultScreen(page, "progress");
    const before = await readStorage(page, "progress");
    const futureBackup = {
      schema: "votw-full-backup",
      schemaVersion: 99,
      preferences: { visualMode: "bright" },
      progress: { version: 99, sessions: [{ activity: "match", startedAt: "2030-01-01T00:00:00.000Z" }] },
      contentPacks: []
    };
    await page.locator("#restoreBackupInput").setInputFiles({
      name: "future-backup.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(futureBackup))
    });

    await expect(page.locator("#toast")).toHaveClass(/toast--error/);
    await expect(page.locator("#appDialog")).toBeHidden();
    expect(await readStorage(page, "progress")).toEqual(before);
  });
});

test.describe("B11 imported pack item ids", () => {
  test("duplicate item ids in an imported pack become unique", async ({ page }) => {
    await openApp(page);
    await openAdultScreen(page, "packs");
    const file = {
      schema: "votw-content-packs",
      packs: [{
        id: "pack-dup",
        title: "Đồ vật",
        type: "match",
        items: [
          { id: "a", symbol: "🥄", label: "Cái thìa" },
          { id: "a", symbol: "🪥", label: "Bàn chải" },
          { id: "b", symbol: "🧦", label: "Đôi tất" },
          { id: "c", symbol: "📘", label: "Quyển sách" }
        ]
      }]
    };
    await page.locator("#importPacksInput").setInputFiles({
      name: "packs.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(file))
    });

    await expect.poll(async () => (await readStorage(page, "packs"))?.length).toBe(1);
    const [pack] = await readStorage(page, "packs");
    const ids = pack.items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
