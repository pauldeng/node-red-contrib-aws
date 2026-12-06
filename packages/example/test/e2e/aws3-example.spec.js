"use strict";
/* global RED -- it runs in the browser, inside page.evaluate */
// The aws3-example dialog in the real Node-RED editor: the operations, the rows of each operation, the validators,
// and a screenshot in each theme. Look at the screenshots in test-results/screenshots after a visual change.
const base = require("@playwright/test");
const path = require("node:path");
const { checkService, startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");

const root = path.join(__dirname, "../..");
const SHOTS = path.join(root, "test-results/screenshots");
const P = "#node-input";
const FLOW = [
  { id: "tab", type: "tab", label: "e2e" },
  { id: "cfg", type: "aws3-config", region: "us-east-1", endpoint: "", credMode: "chain" },
  {
    id: "ex",
    type: "aws3-example",
    z: "tab",
    aws: "cfg",
    operation: "getItem",
    itemId: "item-01",
    x: 200,
    y: 80,
    wires: [[]],
  },
];

const { expect } = base;
// Every test fails on a browser console error or a page error.
const test = base.test.extend({
  browserErrors: [
    async ({ page }, use) => {
      const errors = [];
      page.on("console", (m) => m.type() === "error" && errors.push(`console.error: ${m.text()}`));
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
      await use(errors);
      expect(errors, "browser errors").toEqual([]);
    },
    { auto: true },
  ],
});

let nr;
test.beforeAll(async () => {
  nr = await startNodeRed({ packageDir: root });
  await nr.deploy(FLOW);
});
test.afterAll(() => nr?.stop());

// Load the editor in a theme, then open the dialog of the node. Waits for real state, never for a fixed time.
async function openDialog(page, theme = "light") {
  await page.goto(nr.base + "/favicon.ico"); // set the theme on the origin before the editor loads
  await page.evaluate((t) => localStorage.setItem("view-dark-theme", t), theme);
  await page.goto(nr.base + "/");
  await expect(page.locator('[id="ex"]')).toBeAttached(); // the editor drew the node of the deployed flow
  await editNode(page);
}
// Open the dialog in the loaded editor (a reload would drop the changes that are not deployed).
async function editNode(page) {
  await page.evaluate(() => RED.editor.edit(RED.nodes.node("ex")));
  await expect(page.locator("#node-dialog-ok")).toBeVisible();
  // The tray slides in: wait until it is in place and its animations are finished, so a screenshot is stable.
  const tray = page.locator(".red-ui-tray").last();
  await expect(tray).toHaveCSS("right", "0px");
  await tray.evaluate((el) => Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)));
}
const setField = async (page, selector, value) => {
  await page.locator(selector).fill(String(value));
  await page.locator(selector).dispatchEvent("change"); // the editor validates on change
};
const valid = (page, selector, ok) =>
  ok
    ? expect(page.locator(selector), selector).not.toHaveClass(/input-error/)
    : expect(page.locator(selector), selector).toHaveClass(/input-error/);
const rows = async (page, shown) => {
  for (const [id, visible] of Object.entries(shown)) {
    const field = page.locator(`${P}-${id}`);
    await (visible ? expect(field, `${id} visible`).toBeVisible() : expect(field, `${id} hidden`).toBeHidden());
  }
};

test("the Operation select offers exactly the runtime operations", async ({ page }) => {
  const { spec } = checkService({
    nodeFile: path.join(root, "nodes/aws3-example.js"),
    htmlFile: path.join(root, "nodes/aws3-example.html"),
  });
  await openDialog(page);
  const options = await page.locator(`${P}-operation option`).evaluateAll((os) => os.map((o) => o.value));
  expect(options.toSorted()).toEqual(Object.keys(spec.operations).toSorted());
  await expect(page.locator(`${P}-operation`)).toHaveValue("getItem"); // the saved operation stays selected
});

test("each operation shows its own rows, and Max pages has the runtime range", async ({ page }) => {
  await openDialog(page);
  await expect(page.locator(`${P}-itemId`)).toHaveValue("item-01");
  await rows(page, { itemId: true, allowOverride: true, maxPages: false });
  await page.selectOption(`${P}-operation`, "echo");
  await rows(page, { itemId: false, allowOverride: false, maxPages: false });
  await page.selectOption(`${P}-operation`, "listItems");
  await rows(page, { itemId: false, allowOverride: false, maxPages: true });
  // The same rule as parseNumber in the runtime: an integer from 1 to 100, empty means the default.
  for (const [value, ok] of [
    ["0", false],
    ["101", false],
    ["1.5", false],
    ["1", true],
    ["100", true],
    ["", true],
  ]) {
    await setField(page, `${P}-maxPages`, value);
    await valid(page, `${P}-maxPages`, ok);
  }
  // A hidden row never blocks: the runtime checks maxPages only for listItems.
  await setField(page, `${P}-maxPages`, "0");
  await page.selectOption(`${P}-operation`, "echo");
  await valid(page, `${P}-maxPages`, true);
});

test("Done keeps the values of the dialog, and the dialog shows them again", async ({ page }) => {
  await openDialog(page);
  await page.selectOption(`${P}-operation`, "listItems");
  await setField(page, `${P}-maxPages`, "3");
  await page.locator("#node-dialog-ok").click();
  await expect(page.locator("#node-dialog-ok")).toHaveCount(0);
  const saved = await page.evaluate(() => {
    const n = RED.nodes.node("ex");
    return { operation: n.operation, maxPages: n.maxPages, valid: n.valid };
  });
  expect(saved).toEqual({ operation: "listItems", maxPages: "3", valid: true });
  await editNode(page);
  await expect(page.locator(`${P}-operation`)).toHaveValue("listItems");
  await expect(page.locator(`${P}-maxPages`)).toHaveValue("3");
  await rows(page, { itemId: false, allowOverride: false, maxPages: true });
});

for (const theme of ["light", "dark"]) {
  test(`the dialog in the ${theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await openDialog(page, theme);
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /nr-theme-dark/ : /^(?!.*nr-theme-dark)/);
    await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
    await page.screenshot({ path: path.join(SHOTS, `aws3-example-${theme}.png`) });
  });
}
