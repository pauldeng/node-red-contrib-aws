"use strict";
/* global RED, $, document, window, getComputedStyle -- these run in the browser, inside page.evaluate */
// Editor helpers: readiness by real state, programmatic dialog opening (no canvas double-click race),
// tray animation settled, config-node tray ids, overflow measurement, both themes, deploy from the editor.
const { expect } = require("@playwright/test");

const THEMES = ["light", "dark"];
const VIEWPORTS = [
  { name: "wide", width: 1400, height: 900 },
  { name: "narrow", width: 500, height: 800 },
];
const SHOTS = "test-results/screenshots";
const TAB = { id: "tab1", type: "tab", label: "e2e" };

// The tray slides in over 0.25 s, then Node-RED runs a 150 ms resize/focus timer and a 200 ms timer that raises the
// editor stack to z-index 13. Wait for the end state, not only for "no running animation" (an empty list is true
// before the slide starts).
const settled = (page) =>
  page.waitForFunction(() => {
    const trays = [...document.querySelectorAll(".red-ui-tray")];
    return (
      trays.length > 0 &&
      parseFloat(getComputedStyle(trays.at(-1)).right) === 0 &&
      trays.every((t) => t.getAnimations({ subtree: true }).every((a) => a.playState !== "running")) &&
      getComputedStyle(document.querySelector("#red-ui-editor-stack")).zIndex === "13"
    );
  });

async function gotoEditor(page, nr, theme = "light") {
  // Set the theme on the origin first (no init script, so nothing stacks up across navigations).
  await page.goto(nr.base + "/favicon.ico");
  await page.evaluate((t) => localStorage.setItem("view-dark-theme", t), theme);
  await page.goto(nr.base + "/");
  await page.waitForFunction(() => {
    const loading = document.querySelector("#red-ui-loading-progress");
    return Boolean(window.RED?.workspaces?.active() && loading && getComputedStyle(loading).display === "none");
  });
  // The workspace is ready when every node of the active tab has its shape: nodeState reads the badge from it.
  await page.waitForFunction(() => {
    let drawn = true;
    RED.nodes.eachNode((n) => {
      if (n.z === RED.workspaces.active() && !document.getElementById(n.id)) drawn = false;
    });
    return drawn;
  });
  await expect(page.locator("html")).toHaveClass(theme === "dark" ? /nr-theme-dark/ : /^(?!.*nr-theme-dark)/);
}
// Resize the open editor. In the narrow viewport the sidebar takes the width that the edit tray needs: with
// the sidebar open at 500 px the tray is 175 px wide and Node-RED's own inject dialog overflows too. A user on a narrow
// screen hides the sidebar, so the narrow check does the same.
async function fitViewport(page, vp) {
  await page.setViewportSize({ width: vp.width, height: vp.height });
  // Node-RED keeps the sidebar state in the user settings, so set it explicitly in both directions.
  const wide = vp.name !== "narrow";
  await page.evaluate((state) => RED.actions.invoke("core:toggle-sidebar", state), wide);
  await page.waitForFunction((wide) => $("#red-ui-sidebar").width() > 0 === wide, wide);
}
async function openNode(page, id) {
  await page.evaluate((id) => RED.editor.edit(RED.nodes.node(id)), id);
  await expect(page.locator("#node-dialog-ok")).toBeVisible();
  await settled(page);
}
async function openConfig(page, type, id = "_ADD_") {
  await page.evaluate(([t, i]) => RED.editor.editConfig("", t, i), [type, id]);
  await expect(page.locator("#node-config-dialog-ok")).toBeVisible();
  await settled(page);
}
async function closeDialog(page, { save = true, config = false } = {}) {
  const sel = `#node-${config ? "config-" : ""}dialog-${save ? "ok" : "cancel"}`;
  await expect(page.locator(sel), `${sel} must be open`).toBeVisible();
  await expect(async () => {
    // the editor can swallow a click during a redraw; retry the whole gesture
    if ((await page.locator(sel).count()) === 0) return;
    await page.locator(sel).click({ timeout: 2000 });
    await page.waitForSelector(sel, { state: "detached", timeout: 2000 });
  }).toPass({ timeout: 20_000 });
}
// The form must fit the tray body. The tray wrapper is held to the Node-RED minimum width of 460 px when the viewport is
// narrower, so the wrapper is checked only when it has at least that width.
async function assertNoOverflow(page) {
  const m = await page.evaluate(() => {
    const tray = [...document.querySelectorAll(".red-ui-tray")].at(-1);
    const body = tray.querySelector(".red-ui-tray-body");
    const wrapper = tray.querySelector(".red-ui-tray-body-wrapper");
    return {
      body: body.scrollWidth - body.clientWidth,
      wrapper: wrapper.scrollWidth - wrapper.clientWidth,
      wrapperWidth: wrapper.clientWidth,
    };
  });
  expect(m.body, `tray body overflows by ${m.body}px`).toBeLessThanOrEqual(1);
  if (m.wrapperWidth >= 460) expect(m.wrapper, `tray wrapper overflows by ${m.wrapper}px`).toBeLessThanOrEqual(1);
}

// Type a value and fire the change event that the editor validates on.
async function setField(page, selector, value) {
  await page.locator(selector).fill(String(value));
  await page.locator(selector).dispatchEvent("change");
}
// A typedInput hides its input: set the value through the widget, which fires the change event.
const setTyped = (page, selector, value) =>
  page.locator(selector).evaluate((el, v) => $(el).typedInput("value", v).trigger("change"), value);
const hasError = (page, selector) => expect(page.locator(selector)).toHaveClass(/input-error/);
const noError = (page, selector) => expect(page.locator(selector)).not.toHaveClass(/input-error/);

// Saved-state validity of a node as the workspace shows it: the validity flag, the invalid property names, and
// the red triangle badge on the canvas (service nodes only; a config node has no canvas shape).
const nodeState = (page, id) =>
  page.evaluate((id) => {
    const n = RED.nodes.node(id);
    const badge = document.getElementById(id)?.querySelector(".red-ui-flow-node-error");
    return {
      valid: n.valid,
      errors: n.validationErrors ?? [],
      badge: badge ? getComputedStyle(badge).display !== "none" : null,
    };
  }, id);

// Click Deploy and wait until the runtime has restarted the flows and the editor has no pending change.
async function deployFromEditor(page, nr) {
  const after = nr.lines.length;
  await page.locator("#red-ui-header-button-deploy").click();
  await nr.waitForLog(/Started (flows|modified flows|modified nodes)/, { after });
  await page.waitForFunction(() => !RED.nodes.dirty());
}
// The persisted flow as the admin API returns it.
const savedFlow = async (nr, id) => (await nr.api("GET", "/flows")).find((n) => n.id === id);

// The core settings that every service dialog has: the validators agree with the runtime rules, and the credential
// rows follow the Credentials select. `prefix` is "node-input".
async function checkCoreSettings(page, prefix = "node-input") {
  const id = (name) => `#${prefix}-${name}`;
  const run = async (name, cases, set = setField) => {
    for (const [value, valid] of cases) {
      await set(page, id(name), value);
      await (valid ? noError : hasError)(page, id(name));
    }
  };
  await run("maxConcurrent", [
    ["0", false],
    ["1001", false],
    ["1.5", false],
    ["", true],
    ["1", true],
    ["1000", true],
  ]);
  await run("queueLimit", [
    ["-1", false],
    ["100001", false],
    ["0", true],
    ["100000", true],
    ["", true],
  ]);
  for (const name of ["inProp", "outProp"]) {
    await run(
      name,
      [
        ["a b", false],
        ["payload.", false],
        ["__proto__", false],
        ["a.constructor.prototype", false],
        ["a[msg.k]", false],
        ["a[0].b", true],
        ["req", true],
      ],
      setTyped,
    );
  }
  const hidden = { accessKeyId: false, secretAccessKey: false, sessionToken: false, profile: false };
  await expect(page.locator(id("credSource"))).toHaveValue("config");
  await expectRows(page, prefix, hidden);
  await page.selectOption(id("credSource"), "keys");
  await expectRows(page, prefix, { ...hidden, accessKeyId: true, secretAccessKey: true, sessionToken: true });
  await page.selectOption(id("credSource"), "profile");
  await expectRows(page, prefix, { ...hidden, profile: true });
  await run("profile", [
    ["", false],
    ["dev", true],
    ["${AWS_PROFILE}", true],
    [" ${AWS_PROFILE}", false],
  ]);
  await page.selectOption(id("credSource"), "config"); // a hidden profile never blocks
  await noError(page, id("profile"));
}

// Expect each listed row control visible (true) or hidden (false).
async function expectRows(page, prefix, rows) {
  for (const [prop, shown] of Object.entries(rows)) {
    const loc = page.locator(`#${prefix}-${prop}`);
    await (shown ? expect(loc, `${prop} visible`).toBeVisible() : expect(loc, `${prop} hidden`).toBeHidden());
  }
}

// One config node in default-chain mode, for flows that only need a valid reference.
const CONFIG = { id: "cfg1", type: "aws3-config", name: "", region: "us-east-1", endpoint: "", credMode: "chain" };
let row = 0; // a distinct canvas position for each node, so that no node hides another
const service = (type, id, props = {}) => ({
  id,
  type,
  z: TAB.id,
  aws: "cfg1",
  x: 120,
  y: 30 + 30 * row++,
  wires: [[]],
  ...props,
});

module.exports = {
  THEMES,
  VIEWPORTS,
  SHOTS,
  TAB,
  CONFIG,
  service,
  gotoEditor,
  fitViewport,
  openNode,
  openConfig,
  closeDialog,
  assertNoOverflow,
  settled,
  setField,
  setTyped,
  checkCoreSettings,
  hasError,
  noError,
  nodeState,
  deployFromEditor,
  savedFlow,
  expectRows,
};
