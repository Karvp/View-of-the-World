// Layout guard: no group of buttons or cards may end with a lone item that
// is neither full-width nor centred (e.g. "Xong phần này" alone under two
// buttons). Checked on phone, tablet and desktop sizes, in both modes.

const { test, expect } = require("@playwright/test");
const { seedStorage, openApp, openAdultScreen, holdAdultButton } = require("./support/helpers");

const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  "tablet-landscape": { width: 1180, height: 820 },
  "tablet-portrait": { width: 820, height: 1180 },
  phone: { width: 390, height: 844 }
};

const GROUPS = [
  ".support-actions", ".child-activity-grid", ".adult-menu", ".settings-grid",
  ".preset-row", ".adult-game-catalog", ".communication-grid--core",
  ".daily-choices", ".metric-grid"
];

async function loneItems(page) {
  return page.evaluate((selectors) => {
    const problems = [];
    for (const selector of selectors) {
      for (const box of document.querySelectorAll(selector)) {
        if (box.offsetParent === null) continue;
        const style = getComputedStyle(box);
        if (!style.display.includes("grid") && !(style.display.includes("flex") && style.flexWrap === "wrap")) continue;
        const rows = [];
        for (const child of box.children) {
          if (child.offsetParent === null) continue;
          const rect = child.getBoundingClientRect();
          if (!rect.width) continue;
          let row = rows.find((item) => Math.abs(item.top - rect.top) < 6);
          if (!row) rows.push(row = { top: rect.top, items: [] });
          row.items.push(rect);
        }
        if (rows.length < 2) continue;
        const last = rows.at(-1);
        if (last.items.length >= Math.max(...rows.map((row) => row.items.length))) continue;
        const outer = box.getBoundingClientRect();
        const left = Math.min(...last.items.map((rect) => rect.left));
        const right = Math.max(...last.items.map((rect) => rect.right));
        const centred = Math.abs((left + right) / 2 - (outer.left + outer.right) / 2) < 0.06 * outer.width;
        if (right - left < 0.85 * outer.width && !centred) {
          problems.push(`${selector}: rows ${rows.map((row) => row.items.length).join("/")}`);
        }
      }
    }
    return problems;
  }, GROUPS);
}

for (const [name, viewport] of Object.entries(VIEWPORTS)) {
  for (const preschoolMode of [true, false]) {
    test(`no lone last item: ${name}, ${preschoolMode ? "preschool" : "general"} mode`, async ({ page }) => {
      await page.setViewportSize(viewport);
      // Odd numbers on purpose: 7 home games, 3 support buttons in "Ghép hình".
      await seedStorage(page, {
        preferences: { preschoolMode, showAdvancedActivities: true },
        progress: { activities: { daily: { difficulty: 1, sessions: 1 } } }
      });
      await openApp(page);
      const problems = (await loneItems(page)).map((item) => `home ${item}`);

      for (const type of ["match", "daily"]) {
        await page.goto("/index.php");
        await page.locator(`.child-activity-grid [data-activity="${type}"]`).click();
        await page.locator(".round-intro .primary-button").click();
        problems.push(...(await loneItems(page)).map((item) => `${type} ${item}`));
      }
      await page.locator("#communicationBtn").click();
      problems.push(...(await loneItems(page)).map((item) => `communication ${item}`));
      await page.keyboard.press("Escape");

      await page.goto("/index.php");
      await page.locator("#adultGateBtn").click();
      await holdAdultButton(page);
      problems.push(...(await loneItems(page)).map((item) => `adult menu ${item}`));
      await page.locator("#closeAdultGateBtn, [data-close-adult-gate]").first().click().catch(() => page.keyboard.press("Escape"));

      for (const screen of ["settings", "guide", "progress"]) {
        await openAdultScreen(page, screen);
        problems.push(...(await loneItems(page)).map((item) => `${screen} ${item}`));
      }
      expect(problems).toEqual([]);
    });
  }
}
