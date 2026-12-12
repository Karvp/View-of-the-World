const { test, expect } = require("@playwright/test");
const { seedStorage, openAdultScreen } = require("./support/helpers");
const pack = (id = "pack-probe") => ({
  id, title: "Gói kiểm thử", type: "match", mediaType: "symbol", voiceData: null,
  items: ["A", "B", "C", "D"].map((label, i) => ({ id: "item-" + i, symbol: label, label }))
});
async function prepare(page, screen = "packs") {
  await seedStorage(page, { preferences: { adultLock: false }, packs: [pack()] });
  await page.goto("/index.php");
  await openAdultScreen(page, screen);
}
function blockedStorage(page) {
  return page.evaluate(() => {
    window.__blockSave = true;
    window.__blockedWrites = 0;
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k, v) {
      if (window.__blockSave && k === "votw.content-packs.v1") {
        window.__blockedWrites++;
        throw new DOMException("Full", "QuotaExceededError");
      }
      return original.call(this, k, v);
    };
  });
}
test.describe("Safety phase 1 — additional storage guards", () => {
  test("successful full backup restore is durable after reload", async ({ page }) => {
    await prepare(page, "progress");
    const payload = {
      schema: "votw-full-backup", schemaVersion: 4,
      preferences: { adultLock: false, visualMode: "bright" },
      progress: { sessions: [], activities: {} },
      contentPacks: [pack("restored-success")]
    };
    await page.locator("#restoreBackupInput").setInputFiles({
      name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(payload))
    });
    await page.locator("#appDialogConfirmBtn").click();
    await expect(page.locator("#appDialog")).toBeHidden();
    const result = await page.evaluate(() => ({
      pref: JSON.parse(localStorage.getItem("votw.preferences.v2")),
      packs: JSON.parse(localStorage.getItem("votw.content-packs.v1")),
      journal: localStorage.getItem("votw.restore-journal.v1")
    }));
    expect(result.pref.visualMode).toBe("bright");
    expect(result.packs.map(p => p.id)).toEqual(["restored-success"]);
    expect(result.journal).toBeNull();
    await page.reload();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("votw.content-packs.v1"))[0].id)).toBe("restored-success");
  });
  test("failed content edit leaves the original pack unchanged", async ({ page }) => {
    await prepare(page);
    await page.locator('[data-edit-pack="pack-probe"]').click();
    await page.locator("#packTitleInput").fill("Tên gói mới");
    await blockedStorage(page);
    await page.locator("#packSaveBtn").click();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("votw.content-packs.v1"))[0].title)).toBe("Gói kiểm thử");
    await page.evaluate(() => { window.__blockSave = false; });
    await page.locator("#packSaveBtn").click();
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("votw.content-packs.v1"))[0].title)).toBe("Tên gói mới");
  });
  test("a failed deletion does not remove the pack from the UI", async ({ page }) => {
    await prepare(page);
    await blockedStorage(page);
    await page.locator('[data-delete-pack="pack-probe"]').click();
    await page.locator("#appDialogConfirmBtn").click();
    // Web Locks serialize the write asynchronously; wait for the injected
    // storage failure instead of racing the browser's next event-loop turn.
    await expect.poll(() => page.evaluate(() => window.__blockedWrites)).toBe(1);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("votw.content-packs.v1")).length)).toBe(1);
    await expect(page.locator('[data-delete-pack="pack-probe"]')).toBeVisible();
    await page.evaluate(() => { window.__blockSave = false; });
    await page.locator('[data-delete-pack="pack-probe"]').click();
    await page.locator("#appDialogConfirmBtn").click();
    await expect.poll(() => page.evaluate(
      () => JSON.parse(localStorage.getItem("votw.content-packs.v1")).length
    )).toBe(0);
  });
  test("oversized imported JSON cannot alter saved packs", async ({ page }) => {
    await prepare(page);
    await page.locator("#importPacksInput").setInputFiles({
      name: "large.json", mimeType: "application/json",
      buffer: Buffer.alloc(8 * 1024 * 1024 + 1, " ")
    });
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("votw.content-packs.v1")).map(p => p.id))).toEqual(["pack-probe"]);
  });
});
