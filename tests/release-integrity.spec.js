const { test, expect } = require("@playwright/test");

// Release consistency when a first-time visitor has no active service worker.
// The HTTP server deliberately replies with 200 but with stale or altered code.
test.describe("B7 browser-enforced integrity", { tag: "@sw" }, () => {
  test.describe.configure({ mode: "default" });

  test.afterEach(async ({ page }) => {
    await page.request.get("/__test__/build?v=v1");
  });

  async function firstVisit(browser) {
    const context = await browser.newContext({ serviceWorkers: "block" });
    const visitor = await context.newPage();
    return { context, visitor };
  }

  test("does not hijack unrelated page navigations with the cached app shell", async ({ page }) => {
    await page.request.get("/__test__/build?v=v1");
    await page.goto("/index.php");
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const response = await page.goto("/missing-resource-with-no-release-header");
    expect(response?.status()).toBe(404);
    await expect(page.locator("body")).toContainText("Not found");
  });

  test("rejects old app.js returned as HTTP 200 on an uncached visit", async ({ browser, page }) => {
    await page.request.get("/__test__/build?v=v2&stale=app.js");
    const { context, visitor } = await firstVisit(browser);
    try {
      await visitor.goto("/index.php");
      await expect(visitor.locator('meta[name="test-build"]')).toHaveAttribute("content", "v2");
      const script = visitor.locator('script[src^="app.js"]');
      await expect(script).toHaveAttribute("integrity", /^sha256-/);
      expect(await visitor.evaluate(() => window.__testBuild)).toBeUndefined();
      // The old script cannot initialize a v2 page.
      expect(await visitor.evaluate(() => window.VotwMotion?.createHandTracker)).toBeUndefined();
    } finally {
      await context.close();
    }
  });

  test("rejects stale CSS returned as HTTP 200 on an uncached visit", async ({ browser, page }) => {
    await page.request.get("/__test__/build?v=v2&stale=style.css");
    const { context, visitor } = await firstVisit(browser);
    try {
      await visitor.goto("/index.php");
      await expect(visitor.locator('meta[name="test-build"]')).toHaveAttribute("content", "v2");
      await expect(visitor.locator('link[rel="stylesheet"][href^="style.css"]')).toHaveAttribute("integrity", /^sha256-/);
      const styles = await visitor.evaluate(() => {
        const link = document.querySelector('link[rel="stylesheet"][href^="style.css"]');
        return { rules: link.sheet?.cssRules.length ?? 0, appBuild: window.__testBuild };
      });
      // Firefox may retain an empty CSSStyleSheet object after SRI rejection.
      // In either engine, the stale stylesheet must contribute zero rules.
      expect(styles.rules).toBe(0);
      expect(styles.appBuild).toBe("v2");
    } finally {
      await context.close();
    }
  });

  test("checks lazy camera scripts against their own pinned SHA-256", async ({ browser, page }) => {
    await page.request.get("/__test__/build?v=v2&stale=motion/camera.js");
    const { context, visitor } = await firstVisit(browser);
    try {
      await visitor.goto("/index.php");
      const result = await visitor.evaluate(async () => {
        const sri = JSON.parse(document.documentElement.dataset.motionIntegrities || "{}");
        const script = document.createElement("script");
        script.integrity = sri["motion/camera.js"];
        script.crossOrigin = "anonymous";
        script.src = "motion/camera.js?v=" + document.documentElement.dataset.appVersion;
        const loaded = await new Promise(resolve => {
          script.onload = () => resolve(true);
          script.onerror = () => resolve(false);
          document.head.appendChild(script);
        });
        return { loaded, integrity: script.integrity, hasCamera: typeof window.VotwMotion?.openCamera === "function" };
      });
      expect(result.integrity).toMatch(/^sha256-/);
      expect(result.loaded).toBe(false);
      expect(result.hasCamera).toBe(false);
    } finally {
      await context.close();
    }
  });
});
