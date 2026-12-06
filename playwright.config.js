"use strict";
const { defineConfig, devices } = require("@playwright/test");
module.exports = defineConfig({
  testDir: "test/e2e",
  globalSetup: require.resolve("./test/e2e/global-setup.js"),
  workers: 2, // one Node-RED for each spec file (own port and userDir), so files can run side by side
  timeout: 60_000,
  outputDir: "test-results/artifacts", // screenshots live next to it in test-results/screenshots; Playwright empties only outputDir
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: { trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    // The template package has its own spec and config (it starts its own Node-RED); the root run includes its spec.
    { name: "example", testDir: "packages/example/test/e2e", use: { ...devices["Desktop Chrome"] } },
  ],
  // No webServer and no fixed port: each spec starts its own Node-RED through test/e2e/fixtures.js.
});
