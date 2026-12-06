"use strict";
// The editor tests of this package: a real Node-RED (started by the test kit in the spec) and a real Chromium.
const { defineConfig, devices } = require("@playwright/test");
module.exports = defineConfig({
  testDir: "test/e2e",
  timeout: 60_000,
  outputDir: "test-results/artifacts", // the screenshots go to test-results/screenshots, which Playwright does not empty
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
