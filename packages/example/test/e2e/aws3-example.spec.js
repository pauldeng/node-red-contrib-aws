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
  // Saved with Override on, as an imported flow can be: the dialog must show the Override row, so the user can clear it.
  {
    id: "legacy",
    type: "aws3-example",
    z: "tab",
    aws: "cfg",
    operation: "putItem",
    storeId: "store-a",
    allowOverride: true,
    x: 200,
    y: 160,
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
async function openDialog(page, theme = "light", id = "ex") {
  await page.goto(nr.base + "/favicon.ico"); // set the theme on the origin before the editor loads
  await page.evaluate((t) => localStorage.setItem("view-dark-theme", t), theme);
  await page.goto(nr.base + "/");
  await expect(page.locator(`[id="${id}"]`)).toBeAttached(); // the editor drew the node of the deployed flow
  await editNode(page, id);
}
// Open the dialog in the loaded editor (a reload would drop the changes that are not deployed).
async function editNode(page, id = "ex") {
  await page.evaluate((nodeId) => RED.editor.edit(RED.nodes.node(nodeId)), id);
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

// Every visible row of the dialog shows text or a visible control: an empty row is markup that leaks out of a hidden row.
const noEmptyRows = async (page) => {
  const empty = await page
    .locator(".red-ui-tray")
    .last()
    .locator(".form-row:visible")
    .evaluateAll((all) =>
      all
        .filter(
          (row) =>
            row.innerText.trim() === "" &&
            ![...row.querySelectorAll("input, select, textarea, button, ul, .red-ui-typedInput-container")].some((c) =>
              c.checkVisibility(),
            ),
        )
        .map((row) => row.outerHTML.slice(0, 120)),
    );
  expect(empty, "visible rows without text or control").toEqual([]);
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

test("each operation shows its own rows", async ({ page }) => {
  await openDialog(page);
  await expect(page.locator(`${P}-itemId`)).toHaveValue("item-01");
  const none = { itemId: false, storeId: false, allowOverride: false, allPages: false, maxPages: false };
  await rows(page, { ...none, itemId: true, allowOverride: true }); // the item is a resource: Override is allowed
  await page.selectOption(`${P}-operation`, "echo");
  await rows(page, none);
  await page.selectOption(`${P}-operation`, "putItem");
  await rows(page, { ...none, storeId: true }); // the store is a destination: no Override
  await page.selectOption(`${P}-operation`, "listItems");
  await rows(page, { ...none, allPages: true });
});

test("Max pages shows only with All pages on, and has the runtime range", async ({ page }) => {
  await openDialog(page);
  await page.selectOption(`${P}-operation`, "listItems");
  await expect(page.locator(`${P}-allPages`)).not.toBeChecked();
  await rows(page, { allPages: true, maxPages: false });
  await page.locator(`${P}-allPages`).check();
  await rows(page, { allPages: true, maxPages: true });
  await setField(page, `${P}-maxPages`, "0");
  await valid(page, `${P}-maxPages`, false);
  // A bad Max pages does not block while All pages is off: the runtime checks it only with All pages on.
  await page.locator(`${P}-allPages`).uncheck();
  await rows(page, { allPages: true, maxPages: false });
  await valid(page, `${P}-maxPages`, true);
  await page.locator(`${P}-allPages`).check(); // on again: the dialog validated it again
  await valid(page, `${P}-maxPages`, false);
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

test("a destination needs its field, and a saved Override shows so the user can clear it", async ({ page }) => {
  await openDialog(page, "light", "legacy");
  await expect(page.locator(`${P}-operation`)).toHaveValue("putItem");
  await rows(page, { storeId: true, allowOverride: true }); // visible only because the node was saved with Override on
  await expect(page.locator(`${P}-allowOverride`)).toBeChecked();
  await valid(page, `${P}-allowOverride`, false); // the validator of putItem rejects a saved Override
  await page.screenshot({ path: path.join(SHOTS, "aws3-example-saved-override.png") });
  await page.locator(`${P}-allowOverride`).uncheck();
  await valid(page, `${P}-allowOverride`, true);
  await rows(page, { allowOverride: true }); // the row stays, so the change is not a surprise
  await setField(page, `${P}-storeId`, "");
  await valid(page, `${P}-storeId`, false);
  await setField(page, `${P}-storeId`, "store-a");
  await valid(page, `${P}-storeId`, true);
  // Override is allowed for getItem, so the saved value is no error there.
  await page.selectOption(`${P}-operation`, "getItem");
  await valid(page, `${P}-allowOverride`, true); // an item is not a destination: Override is allowed
});

test("an Override ticked for getItem stays visible after a switch to the destination operation", async ({ page }) => {
  await openDialog(page, "light", "ex");
  await page.locator(`${P}-allowOverride`).check(); // allowed for getItem
  await page.selectOption(`${P}-operation`, "putItem");
  await rows(page, { storeId: true, allowOverride: true }); // still visible: the user can see the error and clear it
  await valid(page, `${P}-allowOverride`, false);
  await page.locator(`${P}-allowOverride`).uncheck();
  await valid(page, `${P}-allowOverride`, true);
});

test("Done keeps the values of the dialog, and the dialog shows them again", async ({ page }) => {
  await openDialog(page);
  await page.selectOption(`${P}-operation`, "listItems");
  await page.locator(`${P}-allPages`).check();
  await setField(page, `${P}-maxPages`, "3");
  await page.locator("#node-dialog-ok").click();
  await expect(page.locator("#node-dialog-ok")).toHaveCount(0);
  const saved = await page.evaluate(() => {
    const n = RED.nodes.node("ex");
    return { operation: n.operation, allPages: n.allPages, maxPages: n.maxPages, valid: n.valid };
  });
  expect(saved).toEqual({ operation: "listItems", allPages: true, maxPages: "3", valid: true });
  await editNode(page);
  await expect(page.locator(`${P}-operation`)).toHaveValue("listItems");
  await expect(page.locator(`${P}-allPages`)).toBeChecked();
  await expect(page.locator(`${P}-maxPages`)).toHaveValue("3");
  await rows(page, { itemId: false, allowOverride: false, allPages: true, maxPages: true });
});

for (const theme of ["light", "dark"]) {
  test(`the dialog in the ${theme} theme`, async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: 900 });
    await openDialog(page, theme);
    await expect(page.locator("html")).toHaveClass(theme === "dark" ? /nr-theme-dark/ : /^(?!.*nr-theme-dark)/);
    await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
    await noEmptyRows(page);
    await page.screenshot({ path: path.join(SHOTS, `aws3-example-${theme}.png`) });
    // The dialog has two tabs: General (the operation) and Advanced (message properties, limits, credentials).
    await page.click('a[href="#aws3-example-tab-advanced"]');
    await expect(page.locator(`${P}-timeout`)).toBeVisible();
    await noEmptyRows(page);
    // Credentials "From the AWS node": one line names the mode of the selected config node (its label is the region).
    await expect(page.locator(".aws3-example-uses")).toHaveText("Uses: Default chain of us-east-1");
    await page.screenshot({ path: path.join(SHOTS, `aws3-example-${theme}-advanced.png`) });
  });
}
