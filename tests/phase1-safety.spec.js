const { test, expect } = require("@playwright/test");
const { seedStorage, openAdultScreen } = require("./support/helpers");

const samplePack = (id = "pack-probe") => ({
  id, title: "Gói kiểm thử", type: "match", mediaType: "symbol", voiceData: null,
  items: ["A", "B", "C", "D"].map((label, i) => ({ id: "item-" + i, symbol: label, label }))
});
const packFile = (packs) => ({
  name: "packs.json", mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify({ schema: "votw-content-packs", version: 2, packs }))
});
const backupFile = (preferences, progress, contentPacks) => ({
  name: "backup.json", mimeType: "application/json",
  buffer: Buffer.from(JSON.stringify({
    schema: "votw-full-backup", schemaVersion: 4, preferences, progress, contentPacks
  }))
});

async function prepare(page, screen = "packs") {
  await seedStorage(page, { preferences: { adultLock: false }, packs: [samplePack()] });
  await page.goto("/index.php");
  await openAdultScreen(page, screen);
}

async function fakeMicrophone(page, { pending = false } = {}) {
  await page.addInitScript(({ pending }) => {
    window.__micTest = { active: 0, stopped: 0, started: 0, requested: 0, grant: null };
    const makeStream = () => {
      const state = { stopped: false };
      window.__micTest.active++;
      return { getTracks: () => [{
        stop: () => {
          if (state.stopped) return;
          state.stopped = true;
          window.__micTest.active--;
          window.__micTest.stopped++;
        }
      }] };
    };
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: () => {
          window.__micTest.requested++;
          if (pending) return new Promise((resolve) => {
            window.__micTest.grant = () => resolve(makeStream());
          });
          return Promise.resolve(makeStream());
        }
      }
    });
    window.MediaRecorder = class extends EventTarget {
      static isTypeSupported() { return false; }
      constructor() { super(); this.state = "inactive"; this.mimeType = "audio/webm"; }
      start() { this.state = "recording"; window.__micTest.started++; }
      stop() {
        this.state = "inactive";
        queueMicrotask(() => this.dispatchEvent(new Event("stop")));
      }
    };
  }, { pending });
}

test.describe("Safety phase 1 — voice recording", () => {
  test("cancelling a content edit immediately stops the microphone", async ({ page }) => {
    await fakeMicrophone(page);
    await prepare(page);
    await page.locator('[data-edit-pack="pack-probe"]').click();
    await page.locator("#startVoiceRecordBtn").click();
    await expect.poll(() => page.evaluate(() => window.__micTest.active)).toBe(1);
    await page.locator("#cancelPackEditBtn").click();
    expect(await page.evaluate(() => window.__micTest)).toMatchObject({ active: 0, stopped: 1, started: 1 });
    await expect(page.locator("#stopVoiceRecordBtn")).toBeDisabled();
  });

  test("a late permission grant cannot reactivate a cancelled microphone", async ({ page }) => {
    await fakeMicrophone(page, { pending: true });
    await prepare(page);
    await page.locator('[data-edit-pack="pack-probe"]').click();
    await page.locator("#startVoiceRecordBtn").click();
    await expect.poll(() => page.evaluate(() => window.__micTest.requested)).toBe(1);
    await page.locator("#cancelPackEditBtn").click();
    await page.evaluate(() => window.__micTest.grant());
    await expect.poll(() => page.evaluate(() => window.__micTest.stopped)).toBe(1);
    expect(await page.evaluate(() => window.__micTest.active)).toBe(0);
    expect(await page.evaluate(() => window.__micTest.started)).toBe(0);
  });

  test("backgrounding the tab stops voice capture immediately", async ({ page }) => {
    await fakeMicrophone(page);
    await prepare(page);
    await page.locator("#startVoiceRecordBtn").click();
    await expect.poll(() => page.evaluate(() => window.__micTest.active)).toBe(1);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(await page.evaluate(() => window.__micTest.active)).toBe(0);
  });

  test("navigating away stops the microphone even without explicit cancel", async ({ page }) => {
    await fakeMicrophone(page);
    await prepare(page);
    await page.locator("#startVoiceRecordBtn").click();
    await expect.poll(() => page.evaluate(() => window.__micTest.active)).toBe(1);
    await page.evaluate(() => document.querySelector('[data-route="home"]').click());
    await expect(page.locator("#homeScreen")).toHaveClass(/is-active/);
    expect(await page.evaluate(() => window.__micTest.active)).toBe(0);
  });
});

test.describe("Safety phase 1 — durable content and backup", () => {
  test("pack import never changes in-memory packs after a quota error", async ({ page }) => {
    await prepare(page);
    await page.evaluate(() => {
      window.__quotaFail = true;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (window.__quotaFail && key === "votw.content-packs.v1") throw new DOMException("Storage full", "QuotaExceededError");
        return original.call(this, key, value);
      };
    });
    await page.locator("#importPacksInput").setInputFiles(packFile([samplePack("pack-added")]));
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("votw.content-packs.v1")).length)).toBe(1);
    await page.evaluate(() => { window.__quotaFail = false; });
    await page.locator("#importPacksInput").setInputFiles(packFile([samplePack("pack-added")]));
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("votw.content-packs.v1")).length)).toBe(2);
    await expect(page.locator('[data-custom-pack="pack-added"]').last()).toBeVisible();
  });

  test("rejects an import with invalid embedded media without discarding existing packs", async ({ page }) => {
    await prepare(page);
    const broken = samplePack("broken");
    broken.items[0].image = "data:image/jpeg;base64,NOT@BASE64";
    await page.locator("#importPacksInput").setInputFiles(packFile([broken]));
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("votw.content-packs.v1")).map(x => x.id))).toEqual(["pack-probe"]);
    await expect(page.locator('[data-custom-pack="broken"]')).toHaveCount(0);
  });

  test("a failed middle write in backup restore rolls back every saved key", async ({ page }) => {
    await prepare(page, "progress");
    const before = await page.evaluate(() => Object.fromEntries([
      "votw.preferences.v2", "votw.progress.v2", "votw.content-packs.v1"
    ].map(key => [key, localStorage.getItem(key)])));
    await page.evaluate(() => {
      window.__failRestoreOnce = true;
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (window.__failRestoreOnce && key === "votw.progress.v2") {
          window.__failRestoreOnce = false;
          throw new DOMException("Storage full", "QuotaExceededError");
        }
        return original.call(this, key, value);
      };
    });
    await page.locator("#restoreBackupInput").setInputFiles(
      backupFile({ adultLock: true, visualMode: "bright" },
        { sessions: [], activities: {} }, [samplePack("restored")])
    );
    await expect(page.locator("#appDialog")).toBeVisible();
    await page.locator("#appDialogConfirmBtn").click();
    await expect(page.locator("#appDialog")).toBeHidden();
    const after = await page.evaluate(() => ({
      values: Object.fromEntries(["votw.preferences.v2", "votw.progress.v2", "votw.content-packs.v1"]
        .map(key => [key, localStorage.getItem(key)])),
      journal: localStorage.getItem("votw.restore-journal.v1")
    }));
    expect(after.values).toEqual(before);
    expect(after.journal).toBeNull();
    await page.reload();
    expect(await page.evaluate(() => localStorage.getItem("votw.preferences.v2"))).toBe(before["votw.preferences.v2"]);
  });

  test("a tab crash halfway through restore is recovered before state loads", async ({ page }) => {
    await prepare(page);
    const original = await page.evaluate(() => Object.fromEntries([
      "votw.preferences.v2", "votw.progress.v2", "votw.content-packs.v1"
    ].map(key => [key, localStorage.getItem(key)])));
    await page.evaluate((previous) => {
      localStorage.setItem("votw.restore-journal.v1", JSON.stringify({ version: 1, previous }));
      localStorage.setItem("votw.preferences.v2", JSON.stringify({ adultLock: true, visualMode: "bright" }));
      localStorage.setItem("votw.progress.v2", JSON.stringify({ sessions: [{ activity: "focus" }] }));
    }, original);
    await page.reload();
    const recovered = await page.evaluate(() => ({
      values: Object.fromEntries(["votw.preferences.v2", "votw.progress.v2", "votw.content-packs.v1"]
        .map(key => [key, localStorage.getItem(key)])),
      journal: localStorage.getItem("votw.restore-journal.v1")
    }));
    expect(recovered.values).toEqual(original);
    expect(recovered.journal).toBeNull();
  });
});
