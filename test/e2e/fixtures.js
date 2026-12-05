"use strict";
// A real Node-RED for each spec file, started through the same harness the runtime tests use (ephemeral port,
// AWS_* scrubbed, no AWS call). Every test also fails on a browser console error or a page error.
const base = require("@playwright/test");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");

exports.test = base.test.extend({
  browserErrors: [
    async ({ page }, use) => {
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(`console.error: ${m.text()}`));
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}\n${e.stack ?? ""}`));
      await use(errors);
      base.expect(errors, "browser console errors and page errors").toEqual([]);
    },
    { auto: true },
  ],
});
exports.expect = base.expect;

// One Node-RED for each spec file, started before its first test and stopped after its last. A test deploys its own
// flow (a full deploy replaces all flows) and gets a new page. Returns the handle that startNodeRed returns.
exports.useNodeRed = ({ env } = {}) => {
  const nr = {};
  base.test.beforeAll(async () => {
    Object.assign(nr, await startNodeRed({ env: typeof env === "function" ? await env() : env }));
  });
  base.test.afterAll(async () => {
    await nr.stop?.();
  });
  return nr;
};
