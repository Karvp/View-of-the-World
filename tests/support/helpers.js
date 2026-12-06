// Shared helpers for browser tests.
const { expect } = require("@playwright/test");

const STORAGE_KEYS = {
  preferences: "votw.preferences.v2",
  progress: "votw.progress.v2",
  packs: "votw.content-packs.v1"
};

/**
 * Put values into localStorage before the app loads. Runs only on the first
 * page load of the test, so reloads keep whatever the app saved itself.
 */
async function seedStorage(page, { preferences, progress, packs } = {}) {
  await page.addInitScript(({ keys, preferences, progress, packs }) => {
    if (sessionStorage.getItem("__votwSeeded")) return;
    sessionStorage.setItem("__votwSeeded", "1");
    if (preferences) localStorage.setItem(keys.preferences, JSON.stringify(preferences));
    if (progress) localStorage.setItem(keys.progress, JSON.stringify(progress));
    if (packs) localStorage.setItem(keys.packs, JSON.stringify(packs));
  }, { keys: STORAGE_KEYS, preferences, progress, packs });
}

/** Read a JSON value the app stored in localStorage. */
async function readStorage(page, key) {
  return page.evaluate((storageKey) => JSON.parse(localStorage.getItem(storageKey) || "null"), STORAGE_KEYS[key]);
}

/**
 * Replace speech synthesis with a recorder so tests can check what the app
 * tries to say. window.__speech.spoken holds every text passed to speak().
 */
/**
 * The device's voice list is faked too (headless Chromium has none):
 *   voices        - list returned by getVoices(); default: an English system
 *                   voice plus one offline Vietnamese voice.
 *   loadLater     - getVoices() returns [] until window.__speech.loadVoices()
 *                   is called (like Chrome, which loads the list asynchronously).
 * window.__speech.utterances holds { text, voice, lang } for every utterance.
 */
const DEFAULT_TEST_VOICES = [
  { name: "English (US)", lang: "en-US", voiceURI: "test-en", localService: true, default: true },
  { name: "Tiếng Việt (máy)", lang: "vi-VN", voiceURI: "test-vi", localService: true, default: false }
];

async function recordSpeech(page, { voices = DEFAULT_TEST_VOICES, loadLater = false } = {}) {
  await page.addInitScript(({ voices, loadLater }) => {
    window.__speech = { spoken: [], utterances: [], cancels: 0 };
    if (!("speechSynthesis" in window)) return;
    let loaded = !loadLater;
    window.__speech.loadVoices = () => {
      loaded = true;
      window.speechSynthesis.dispatchEvent(new Event("voiceschanged"));
    };
    // Real SpeechSynthesisUtterance only accepts real voice objects.
    window.SpeechSynthesisUtterance = class {
      constructor(text) { this.text = text; this.lang = ""; this.voice = null; this.rate = 1; }
    };
    window.speechSynthesis.getVoices = () => (loaded ? voices.map((voice) => ({ ...voice })) : []);
    window.speechSynthesis.speak = (utterance) => {
      window.__speech.spoken.push(utterance.text);
      window.__speech.utterances.push({ text: utterance.text, voice: utterance.voice?.voiceURI || null, lang: utterance.lang });
    };
    window.speechSynthesis.cancel = () => { window.__speech.cancels += 1; };
  }, { voices, loadLater });
}

async function spokenCount(page) {
  return page.evaluate(() => window.__speech.spoken.length);
}

async function openApp(page) {
  await page.goto("/index.php");
  await expect(page.locator("#homeScreen")).toHaveClass(/is-active/);
}

/** Press and hold the adult-gate button long enough to unlock it. */
async function holdAdultButton(page) {
  const hold = page.locator("#adultHoldBtn");
  await expect(hold).toBeVisible();
  await hold.hover();
  await page.mouse.down();
  await page.waitForTimeout(2200);
  await page.mouse.up();
}

/**
 * Open an adult screen ("progress" | "guide" | "packs" | "settings") the way
 * an adult would: gate button -> hold -> menu destination.
 */
async function openAdultScreen(page, destination) {
  await page.locator("#adultGateBtn").click();
  if (await page.locator("#adultHoldBtn").isVisible()) await holdAdultButton(page);
  await page.locator(`[data-adult-destination="${destination}"]`).click();
  await expect(page.locator(`section[data-screen="${destination}"]`)).toHaveClass(/is-active/);
}

/** Start an activity from the child home screen and begin its first round. */
async function startActivity(page, type) {
  await page.locator(`.child-activity-grid [data-activity="${type}"]`).click();
  await expect(page.locator("#playScreen")).toHaveClass(/is-active/);
  if (type !== "checkin") await page.locator(".round-intro .primary-button").click();
}

module.exports = {
  STORAGE_KEYS,
  seedStorage,
  readStorage,
  recordSpeech,
  spokenCount,
  openApp,
  holdAdultButton,
  openAdultScreen,
  startActivity
};
