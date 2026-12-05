"use strict";
const { defineConfig, devices } = require("@playwright/test");
module.exports = defineConfig({
  testDir: "test/e2e",
  globalSetup: require.resolve("./test/e2e/global-setup.js"),
  fullyParallel: false,
  workers: 2, // one Node-RED for each spec file (own port and userDir), so files can run side by side
  timeout: 60_000,
  retries: 0,
  outputDir: "test-results/artifacts", // screenshots live next to it in test-results/screenshots; Playwright empties only outputDir
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // No webServer and no fixed port: each spec starts its own Node-RED through test/e2e/fixtures.js.
});
