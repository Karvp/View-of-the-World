// @ts-check
const { defineConfig, devices } = require("@playwright/test");

const PORT = Number(process.env.PORT || 4173);

module.exports = defineConfig({
  testDir: "tests",
  timeout: 30_000,
  fullyParallel: true,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    locale: "vi-VN",
    // Safety: never send test audio to the user's physical speakers.
    launchOptions: { args: ["--mute-audio"] },
    trace: "retain-on-failure"
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] }, grepInvert: /@sw/ },
    // Service-worker tests share the test server's build marker, so they must
    // never run in parallel with each other.
    { name: "service-worker", use: { ...devices["Desktop Chrome"] }, grep: /@sw/, workers: 1 }
  ],
  webServer: {
    command: "node tests/support/server.js",
    url: `http://127.0.0.1:${PORT}/index.php`,
    reuseExistingServer: !process.env.CI,
    env: { PORT: String(PORT) }
  }
});
