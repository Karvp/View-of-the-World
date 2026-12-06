// A2 Layer 1 — speak only with a Vietnamese voice.
// See implement_docs/improvements_A2.txt.

const { test, expect } = require("@playwright/test");
const {
  seedStorage,
  readStorage,
  recordSpeech,
  spokenCount,
  openApp,
  openAdultScreen,
  startActivity
} = require("./support/helpers");

const ENGLISH_ONLY = [
  { name: "English (US)", lang: "en-US", voiceURI: "test-en", localService: true, default: true }
];

async function utterances(page) {
  return page.evaluate(() => window.__speech.utterances);
}

test.describe("A2 choosing a Vietnamese voice", () => {
  test("narration uses the Vietnamese voice, not the English system default", async ({ page }) => {
    await recordSpeech(page);
    await openApp(page);
    await startActivity(page, "daily");

    const said = await utterances(page);
    expect(said.length).toBeGreaterThan(0);
    for (const item of said) {
      expect(item.voice).toBe("test-vi");
      expect(item.lang).toBe("vi-VN");
    }
  });

  test("prefers an offline vi-VN voice and recognises Android-style vi_VN", async ({ page }) => {
    await recordSpeech(page, {
      voices: [
        { name: "English", lang: "en-US", voiceURI: "test-en", localService: true, default: true },
        { name: "Online", lang: "vi-VN", voiceURI: "test-vi-online", localService: false, default: false },
        { name: "Android", lang: "vi_VN", voiceURI: "test-vi-android", localService: true, default: false }
      ]
    });
    await openApp(page);
    await startActivity(page, "daily");
    const said = await utterances(page);
    expect(said.at(-1).voice).toBe("test-vi-android");
  });

  test("a sentence asked for before the voice list loads is said with the Vietnamese voice", async ({ page }) => {
    await recordSpeech(page, { loadLater: true });
    await openApp(page);
    await startActivity(page, "daily");
    expect(await spokenCount(page)).toBe(0);

    await page.evaluate(() => window.__speech.loadVoices());
    await expect.poll(() => spokenCount(page)).toBe(1);
    expect((await utterances(page))[0].voice).toBe("test-vi");
  });

  test("if no voice list ever arrives, the app stays silent and hides the speak buttons", async ({ page }) => {
    await recordSpeech(page, { loadLater: true });
    await openApp(page);
    await expect(page.locator("html")).toHaveAttribute("data-tts", "none", { timeout: 5000 });
    await expect(page.locator("#readActivityChoicesBtn")).toBeHidden();
    expect(await spokenCount(page)).toBe(0);
  });
});

test.describe("A2 device without a Vietnamese voice", () => {
  test("does not speak with the English voice and hides the speak buttons", async ({ page }) => {
    await recordSpeech(page, { voices: ENGLISH_ONLY });
    await openApp(page);
    await expect(page.locator("#readActivityChoicesBtn")).toBeHidden();

    await startActivity(page, "daily");
    await expect(page.locator("#readInstructionBtn")).toBeHidden();
    await page.locator("#communicationBtn").click();
    await page.locator('[data-comm="help"]').click();
    expect(await spokenCount(page)).toBe(0);
  });

  test("Settings explains how to install a voice; the adult sees the notice once", async ({ page }) => {
    await recordSpeech(page, { voices: ENGLISH_ONLY });
    await openApp(page);
    await openAdultScreen(page, "settings");
    await expect(page.locator("#toastMessage")).toContainText("chưa có giọng đọc tiếng Việt");
    await expect(page.locator("#voiceInstallHelp")).toBeVisible();
    await expect(page.locator("#voiceSetting")).toBeDisabled();
    await expect(page.locator("#testVoiceBtn")).toBeHidden();

    // Second visit: no notice again.
    await page.reload();
    await expect(page.locator("#homeScreen")).toHaveClass(/is-active/);
    await page.evaluate(() => { document.getElementById("toastMessage").textContent = ""; });
    await openAdultScreen(page, "settings");
    await page.waitForTimeout(300);
    await expect(page.locator("#toastMessage")).toHaveText("");
  });

  test("a content pack with its own recorded voice keeps the 'Đọc' button", async ({ page }) => {
    await recordSpeech(page, { voices: ENGLISH_ONLY });
    await seedStorage(page, {
      packs: [{
        id: "pack-voice", title: "Đồ chơi", type: "match", voiceData: "data:audio/webm;base64,AAAA",
        items: ["🍎|Táo", "🚗|Xe", "⚽|Bóng", "🐱|Mèo"].map((line, index) => {
          const [symbol, label] = line.split("|");
          return { id: `i${index}`, symbol, label };
        })
      }]
    });
    await openApp(page);
    await page.locator('#customPacksList [data-custom-pack="pack-voice"]').click();
    await expect(page.locator("#playScreen")).toHaveClass(/is-active/);
    await expect(page.locator("#readInstructionBtn")).toBeVisible();
  });

  test("a browser without speech synthesis shows no warning toasts during play", async ({ page }) => {
    await page.addInitScript(() => {
      delete window.speechSynthesis;
      delete Window.prototype.speechSynthesis;
    });
    await openApp(page);
    expect(await page.evaluate(() => "speechSynthesis" in window)).toBe(false);
    await startActivity(page, "daily");
    await page.waitForTimeout(300);
    await expect(page.locator("#toast")).not.toHaveClass(/is-visible/);
    await expect(page.locator("#readInstructionBtn")).toBeHidden();
  });
});

test.describe("A2 'Giọng đọc' setting", () => {
  const TWO_VOICES = [
    { name: "English", lang: "en-US", voiceURI: "test-en", localService: true, default: true },
    { name: "Giọng A", lang: "vi-VN", voiceURI: "test-vi-a", localService: true, default: false },
    { name: "Giọng B", lang: "vi-VN", voiceURI: "test-vi-b", localService: false, default: false }
  ];

  test("lists only Vietnamese voices, 'Nghe thử' uses the selected one, and the choice is saved", async ({ page }) => {
    await recordSpeech(page, { voices: TWO_VOICES });
    await openApp(page);
    await openAdultScreen(page, "settings");

    const options = page.locator("#voiceSetting option");
    await expect(options).toHaveText(["Tự động", "Giọng A", "Giọng B (cần mạng)"]);

    await page.locator("#voiceSetting").selectOption("test-vi-b");
    await expect(page.locator("#voiceStatus")).toContainText("Giọng B");
    await page.locator("#testVoiceBtn").click();
    expect((await utterances(page)).at(-1)).toMatchObject({ voice: "test-vi-b", text: "Xin chào. Hôm nay con muốn chơi gì?" });

    await page.locator("#saveSettingsBtn").click();
    expect((await readStorage(page, "preferences")).voiceURI).toBe("test-vi-b");

    await startActivity(page, "daily");
    expect((await utterances(page)).at(-1).voice).toBe("test-vi-b");
  });

  test("a saved voice missing on this device is kept on save and auto is used meanwhile", async ({ page }) => {
    await recordSpeech(page, { voices: TWO_VOICES });
    await seedStorage(page, { preferences: { voiceURI: "other-device-voice" } });
    await openApp(page);
    await openAdultScreen(page, "settings");

    await expect(page.locator("#voiceSetting")).toHaveValue("other-device-voice");
    await expect(page.locator("#voiceStatus")).toContainText("Giọng A");
    await page.locator("#saveSettingsBtn").click();
    expect((await readStorage(page, "preferences")).voiceURI).toBe("other-device-voice");

    await startActivity(page, "daily");
    expect((await utterances(page)).at(-1).voice).toBe("test-vi-a");
  });
});
