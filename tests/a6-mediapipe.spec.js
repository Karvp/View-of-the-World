// A6 — the real MediaPipe hand tracker, on Chromium's fake camera (a moving
// test pattern, so no hands are found). Checks that the self-hosted files load
// under the app's Content-Security-Policy, and that camera games still start
// offline once the files were downloaded.

const { test, expect } = require("@playwright/test");
const { seedStorage, openApp, openAdultScreen } = require("./support/helpers");

test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  permissions: ["camera"]
});

function collectProblems(page) {
  const problems = [];
  page.on("pageerror", (error) => problems.push(String(error)));
  page.on("console", (message) => {
    const text = message.text();
    if (message.type() === "error" || /Content.Security.Policy|Refused to/i.test(text)) problems.push(text);
  });
  return problems;
}

async function startBubbles(page) {
  await page.locator('.child-activity-grid [data-activity="bubbles"]').click();
  await page.locator(".round-intro .primary-button").click();
}

test("the real hand tracker starts under the app's security policy", async ({ page }) => {
  const problems = collectProblems(page);
  await seedStorage(page, { preferences: { cameraGames: true } });
  await openApp(page);
  await startBubbles(page);
  await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "tracking", { timeout: 30000 });
  await expect(page.locator(".motion-video")).toHaveJSProperty("paused", false);
  expect(problems).toEqual([]);
});

// Tagged @sw: it relies on the service worker, like the B7 tests.
test("after the download, camera games start offline", { tag: "@sw" }, async ({ page, context }) => {
  test.setTimeout(90000);
  const problems = collectProblems(page);
  await openApp(page);
  // Let the service worker take control, so offline requests are answered.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

  await openAdultScreen(page, "settings");
  await page.locator("#cameraGamesSetting").check();
  await page.locator("#saveSettingsBtn").click();
  await expect(page.locator("#toastMessage")).toHaveText("Đã tải xong dữ liệu trò chơi camera.", { timeout: 60000 });

  await context.setOffline(true);
  await page.reload();
  await expect(page.locator("#homeScreen")).toHaveClass(/is-active/);
  await startBubbles(page);
  await expect(page.locator(".motion-stage")).toHaveAttribute("data-motion-state", "tracking", { timeout: 30000 });
  await context.setOffline(false);
  expect(problems.filter((text) => !/Failed to load resource/.test(text))).toEqual([]);
});
