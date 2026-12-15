"use strict";
/* global RED, $, document, window, getComputedStyle -- these run in the browser, inside page.evaluate */
// Editor helpers: readiness by real state, programmatic dialog opening (no canvas double-click race),
// tray animation settled, config-node tray ids, overflow measurement, both themes, deploy from the editor.
const { expect } = require("@playwright/test");
const path = require("node:path");
const { checkService } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { skipReason } = require("../helpers/aws-target");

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
// The dialogs have tabs (service nodes: General, Advanced; aws3-config: Connection, Assume role, Advanced). Open the
// tab that holds a control before a test uses it or checks whether its row shows: a row in a hidden tab is always
// hidden, so a "hidden" check there would prove nothing.
async function showTab(page, selector) {
  const pane = await page
    .locator(selector)
    .first()
    .evaluate((el) => el.closest('[id^="aws3-"][id*="-tab-"]')?.id ?? "");
  if (pane && !(await page.locator(`#${pane}`).isVisible())) await page.click(`a[href="#${pane}"]`);
  if (pane) await expect(page.locator(`#${pane}`)).toBeVisible();
}
// Every visible row of the top tray shows something: text or a visible control. An empty visible row is markup that
// leaks out of a hidden row. It cannot find paint that stays on screen: assertNoStalePaint does that.
async function assertNoEmptyRows(page) {
  const empty = await page
    .locator(".red-ui-tray")
    .last()
    .locator(".form-row:visible")
    .evaluateAll((rows) =>
      rows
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
}
// After a tab switch, the strip just left of the tab panes has only the background, as the tray padding further left.
// Chromium did not repaint the 1 px of icon ink left of a label when it hid a tab, so the icons of the other tab stayed
// on screen as small marks. The labels clip that side now, so nothing may draw there. The strip runs to the bottom of
// the tray body, because the hidden pane can be taller than the shown one.
async function assertNoStalePaint(page) {
  const box = await page
    .locator(".red-ui-tray")
    .last()
    .evaluate((tray) => {
      const content = tray.querySelector('[id^="aws3-"][id$="-tabs-content"]').getBoundingClientRect();
      const body = tray.querySelector(".red-ui-tray-body").getBoundingClientRect();
      const bottom = Math.min(body.bottom, window.innerHeight);
      return { x: Math.floor(content.left), y: Math.ceil(content.top), height: Math.floor(bottom - content.top) };
    });
  const strip = (x) => page.screenshot({ clip: { x, y: box.y, width: 3, height: box.height } });
  expect((await strip(box.x - 3)).equals(await strip(box.x - 12)), "only background left of the tab panes").toBe(true);
}
// Open each tab of the dialog in the top tray in turn: no overflow, and one screenshot for each tab. The first tab
// keeps the plain name; the others add the id of the tab (for example "-advanced").
async function screenshotTabs(page, name) {
  const panes = await page
    .locator(".red-ui-tray")
    .last()
    .locator('ul[id^="aws3-"][id$="-tabs"] a')
    .evaluateAll((links) => links.map((a) => a.getAttribute("href").slice(1)));
  expect(panes.length, "the dialog has tabs").toBeGreaterThan(1);
  for (const [i, pane] of panes.entries()) {
    await page.click(`a[href="#${pane}"]`);
    await expect(page.locator(`#${pane}`)).toBeVisible();
    await assertNoOverflow(page);
    await assertNoEmptyRows(page);
    await assertNoStalePaint(page);
    const suffix = i === 0 ? "" : `-${pane.split("-tab-")[1]}`;
    await page.screenshot({ path: `${SHOTS}/${name}${suffix}.png` });
  }
  await page.click(`a[href="#${panes[0]}"]`);
}
async function setChecked(page, selector, checked) {
  await showTab(page, selector);
  await page.setChecked(selector, checked);
}
async function selectOption(page, selector, value) {
  await showTab(page, selector);
  await page.selectOption(selector, value);
}
async function setField(page, selector, value) {
  await showTab(page, selector);
  await page.locator(selector).fill(String(value));
  await page.locator(selector).dispatchEvent("change");
}
// A typedInput hides its input: set the value through the widget, which fires the change event.
const setTyped = async (page, selector, value) => {
  await showTab(page, selector);
  await page.locator(selector).evaluate((el, v) => $(el).typedInput("value", v).trigger("change"), value);
};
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

// Run `action` (the gesture) and wait for the editor event (RED.events) that it causes. The listener is armed in the page
// first; the page reports the event as a console message (a Playwright event). Both waits are awaited together, so a
// failed action leaves no unobserved wait behind.
async function onEditorEvent(page, name, action) {
  const text = `e2e-editor-event:${name}`;
  const fired = page.waitForEvent("console", { predicate: (m) => m.text() === text });
  await page.evaluate(
    ([name, text]) => {
      const on = () => {
        RED.events.off(name, on);
        console.debug(text);
      };
      RED.events.on(name, on);
    },
    [name, text],
  );
  await Promise.all([fired, action()]);
}

// Click Deploy and wait until the runtime has restarted the flows and the editor has finished the deploy (it emits
// "deploy" after it has cleared the dirty flag and redrawn).
async function deployFromEditor(page, nr) {
  const after = nr.lines.length;
  await onEditorEvent(page, "deploy", async () => {
    await page.locator("#red-ui-header-button-deploy").click();
    await nr.waitForLog(/Started (flows|modified flows|modified nodes)/, { after });
  });
  expect(await page.evaluate(() => RED.nodes.dirty()), "no pending change after the deploy").toBe(false);
}
// The Operation select of the open dialog offers exactly the operations of the runtime part (spec.operations): an
// extra, missing or misspelled editor operation fails. `pkg` is the folder under packages/, `type` the node type.
async function expectOperations(page, pkg, type) {
  const base = path.join(__dirname, "../../packages", pkg, "nodes", type);
  const { spec } = checkService({ nodeFile: `${base}.js`, htmlFile: `${base}.html` });
  const options = await page.locator("#node-input-operation option").evaluateAll((os) => os.map((o) => o.value));
  expect(options.toSorted(), "editor operations = runtime operations").toEqual(Object.keys(spec.operations).toSorted());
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
  await selectOption(page, id("credSource"), "keys");
  await expectRows(page, prefix, { ...hidden, accessKeyId: true, secretAccessKey: true, sessionToken: true });
  await selectOption(page, id("credSource"), "profile");
  await expectRows(page, prefix, { ...hidden, profile: true });
  await run("profile", [
    ["", false],
    ["dev", true],
    ["${AWS_PROFILE}", true],
    [" ${AWS_PROFILE}", false],
  ]);
  await selectOption(page, id("credSource"), "config"); // a hidden profile never blocks
  await noError(page, id("profile"));
}

// Credentials "From the AWS node": one line names the credential mode of the selected aws3-config node, never its keys.
// It follows the AWS select and the Credentials select. `type` is the service node type, `cls` its row class prefix.
async function checkCredentialHint(page, nr, type, cls) {
  const keys = { accessKeyId: "AKIAHINT", secretAccessKey: "hint-secret" };
  await nr.deploy([
    TAB,
    { ...CONFIG, name: "sandbox" },
    { ...CONFIG, id: "cfgProfile", name: "ops-config", credMode: "profile", profile: "ops" },
    { ...CONFIG, id: "cfgKeys", name: "keys-config", credMode: "keys", credentials: keys },
    service(type, "hint1"),
  ]);
  await gotoEditor(page, nr);
  await openNode(page, "hint1");
  const hint = page.locator(`.${cls}-uses`);
  // The AWS select is in General, the line in Advanced.
  const pick = async (id) => {
    await selectOption(page, "#node-input-aws", id);
    await showTab(page, `.${cls}-uses`);
  };
  await showTab(page, `.${cls}-uses`);
  await expect(hint).toHaveText("Uses: Default chain of sandbox");
  await pick("cfgProfile");
  await expect(hint).toHaveText("Uses: Named profile ops of ops-config");
  await pick("cfgKeys");
  await expect(hint).toHaveText("Uses: Access keys of keys-config");
  for (const shown of await hint.allInnerTexts()) expect(shown).not.toMatch(/AKIAHINT|hint-secret/);
  await assertNoOverflow(page);
  await selectOption(page, "#node-input-credSource", "profile");
  await expect(hint).toBeHidden();
  await page.selectOption("#node-input-credSource", "keys");
  await expect(hint).toBeHidden();
  await page.selectOption("#node-input-credSource", "config");
  await expect(hint).toBeVisible();
  await pick("_ADD_"); // no config node selected
  await expect(hint).toBeHidden();
  await closeDialog(page, { save: false });
}

// Checkbox pitfall: a node saved with the string "false" or "true" in a checkbox property is invalid; its dialog opens
// unchecked with no error (Node-RED alone would check it), and a save stores the boolean false. One deploy for both
// strings. `check(page)` adds assertions in the open dialog.
async function checkCheckboxText(page, nr, { type, props, prop, check }) {
  const ids = ["false", "true"].map((text) => [text, `${prop}Text${text}`]);
  await nr.deploy([TAB, { ...CONFIG }, ...ids.map(([text, id]) => service(type, id, { ...props, [prop]: text }))]);
  await gotoEditor(page, nr);
  for (const [, id] of ids) {
    expect(await nodeState(page, id)).toMatchObject({ valid: false, errors: [prop], badge: true });
    await openNode(page, id);
    await expect(page.locator(`#node-input-${prop}`)).not.toBeChecked();
    await check?.(page);
    await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
    await closeDialog(page);
    expect(await page.evaluate(([id, prop]) => RED.nodes.node(id)[prop], [id, prop])).toBe(false);
    expect(await nodeState(page, id)).toMatchObject({ valid: true, errors: [], badge: false });
  }
  await deployFromEditor(page, nr);
  for (const [, id] of ids) expect((await savedFlow(nr, id))[prop]).toBe(false);
}

// Imported nodes with no, an unknown, a null, a number or an array operation: the open dialog shows the error on
// Operation with no option selected, and choosing `operation` clears it. One deploy for the five nodes.
async function checkImportedOperation(page, nr, { type, props = {}, operation }) {
  const cases = [
    ["no operation", {}],
    ["unknown operation", { operation: "noSuchOperation" }],
    ["operation null", { operation: null }],
    ["operation that is not a string", { operation: 5 }],
    ["operation that is an array", { operation: [operation] }],
  ].map(([name, op], i) => ({
    name,
    id: `importedOp${i}`,
    node: service(type, `importedOp${i}`, { ...props, ...op }),
  }));
  await nr.deploy([TAB, { ...CONFIG }, ...cases.map((c) => c.node)]);
  await gotoEditor(page, nr);
  const select = "#node-input-operation";
  for (const { name, id } of cases) {
    await openNode(page, id);
    await expect(page.locator(select), name).toHaveClass(/input-error/);
    await expect(page.locator(select), `${name}: no option is selected`).toHaveValue("");
    await selectOption(page, select, operation);
    await expect(page.locator(select), name).not.toHaveClass(/input-error/);
    await closeDialog(page, { save: false });
  }
}

// Expect each listed row control visible (true) or hidden (false).
async function expectRows(page, prefix, rows) {
  for (const [prop, shown] of Object.entries(rows)) {
    const loc = page.locator(`#${prefix}-${prop}`);
    await showTab(page, `#${prefix}-${prop}`);
    await (shown ? expect(loc, `${prop} visible`).toBeVisible() : expect(loc, `${prop} hidden`).toBeHidden());
  }
}

// The editor and the runtime must give the same verdict on a saved node. The runtime is the oracle: a service node
// that it rejects shows the red status INVALID_CONFIG; a node that it accepts shows none (comms publishes the empty
// status of a valid node only to clear an older one). A case is { label, nodes, node, run }: the nodes of the flow, the
// id of the node that the editor judges and the id of the service node that the runtime judges (default: the same).
// "Absent" counts as "accepts" only with evidence that nothing is pending: the constructor of a service node sets its
// status synchronously (packages/core/lib/run.js, the catch block), and nr.deploy resolves on the log line "Started
// flows", which Node-RED writes after it has created every node (runtime flows/index.js). The status events are
// already on the websocket then. A barrier node sets its status when an inject fires after the deploy; one websocket
// keeps the order, so every earlier status has arrived when the barrier status does. Two control nodes with a fixed
// verdict (valid, invalid) fail the test when the status pipeline delivers nothing at all.
// This proves two things for the nodes of the grid: none shows INVALID_CONFIG unless the case expects it, and none
// logged a construction error since the deploy. It does not prove a positive start signal for each node. When the
// constructor of a node throws, Node-RED logs "[error] [<type>:<id>] <error>" (runtime flows/util.js createNode, the
// catch block that calls Log.log with level ERROR, id and type) and creates no node.
// A case with `boundary: { editor, runtime }` is a known contract boundary: the two verdicts differ on purpose.
// Fails with the labels that differ, or with the id of a node that shows another code (for example NO_CONFIG).
let barrierId = 0;
async function expectParity(page, nr, cases) {
  const id = `parityBarrier${barrierId++}`;
  const ok = service("aws3-dynamodb", "parityOk", { operation: "get" });
  const bad = service("aws3-dynamodb", "parityBad", { operation: "no-such-operation" });
  const barrier = [
    { id: `${id}Inj`, type: "inject", z: TAB.id, payload: "", payloadType: "date", wires: [[id]] },
    { id, type: "function", z: TAB.id, outputs: 0, func: 'node.status({ text: "barrier" }); return null;', wires: [] },
  ];
  const flows = [TAB, CONFIG, ok, bad, ...cases.flatMap((c) => c.nodes), ...barrier];
  nr.statusLog.clear();
  const logFrom = nr.lines.length;
  const seen = nr.waitForStatus(id, (s) => s.text === "barrier");
  await Promise.all([
    seen,
    (async () => {
      await nr.deploy(flows);
      await nr.inject(`${id}Inj`);
    })(),
  ]);
  const failed = nr.lines
    .slice(logFrom)
    .filter((l) => /\[error\]/.test(l) && flows.some((n) => l.includes(`:${n.id}]`)));
  expect(failed, "a node of the grid did not start").toEqual([]);
  const accepts = (node) => {
    const text = nr.statusLog.get(node)?.text;
    if (!text) return true;
    if (text === "INVALID_CONFIG") return false;
    throw new Error(`${node}: unexpected status ${text}`);
  };
  expect(
    [accepts(ok.id), accepts(bad.id)],
    "control nodes: runtime accepts the valid one, rejects the invalid one",
  ).toEqual([true, false]);
  await gotoEditor(page, nr);
  const ids = [ok.id, bad.id, ...cases.map((c) => c.node)];
  const valid = await page.evaluate((ids) => Object.fromEntries(ids.map((id) => [id, RED.nodes.node(id).valid])), ids);
  expect([valid[ok.id], valid[bad.id]], "control nodes: editor accepts the valid one, rejects the invalid one").toEqual(
    [true, false],
  );
  const differ = [];
  for (const { label, node, run, boundary } of cases) {
    const runtime = accepts(run ?? node);
    const want = boundary ?? { editor: runtime, runtime };
    if (runtime !== want.runtime || valid[node] !== want.editor)
      differ.push(
        `${label}: runtime ${runtime ? "accepts" : "rejects"}, editor ${valid[node] ? "accepts" : "rejects"}`,
      );
  }
  expect(differ, "editor and runtime differ").toEqual([]);
}
// Cases for one property of a service node: every value, as saved JSON (undefined = the property is absent).
let parityId = 0;
const parityCases = (type, base, key, values) =>
  values.map((value) => {
    const id = `par${parityId++}`;
    return {
      label: `${key}=${JSON.stringify(value)} with ${JSON.stringify(base)}`,
      node: id,
      nodes: [service(type, id, { ...base, [key]: value })],
    };
  });

// The settings that every service dialog has, as saved values: the editor and the runtime must agree on all of them.
function coreParity(type, base) {
  const c = (key, values, extra = {}) => parityCases(type, { ...base, ...extra }, key, values);
  const keys = { credSource: "keys", credentials: { accessKeyId: "a", secretAccessKey: "b" } };
  const booleans = [undefined, true, false, "true", "false", "", null, 0, 1, ["true"], {}];
  return [
    ...c("timeout", [
      undefined,
      null,
      "",
      "30",
      30,
      " 30 ",
      "  ",
      "0",
      0,
      901,
      900,
      "1",
      "abc",
      true,
      [30],
      {},
      1.5,
      "1e2",
    ]),
    ...c("maxConcurrent", [undefined, null, "", 0, "0", 1, "1", 1000, 1001, "1.5", 1.5, "abc", true, [5]]),
    ...c("queueLimit", [undefined, null, "", -1, "-1", 0, "0", 100000, 100001, "abc", 1.5, true]),
    ...["inProp", "outProp"].flatMap((k) =>
      c(k, [
        undefined,
        null,
        "",
        "payload",
        "a b",
        "payload.",
        "__proto__",
        "a.constructor.prototype",
        "a[msg.k]",
        "a[0].b",
        "req",
        "msg.req",
        "a..b",
        5,
        0,
        true,
      ]),
    ),
    ...c("allowOverride", booleans),
    ...c("credSource", [undefined, null, "", "config", "profile", "role", "KEYS", ["profile"], 5, false], {
      profile: "dev",
    }),
    ...c("credSource", ["keys"], keys),
    // Known contract boundary: stored credentials are not a saved property, so the editor cannot judge them. A keys node
    // without stored keys is valid in the editor and INVALID_CONFIG at runtime (resolveCredentials in core).
    ...c("credSource", ["keys"]).map((k) => ({ ...k, boundary: { editor: true, runtime: false } })),
    ...c("profile", [undefined, "", "  ", "dev", " dev", "${E2E_PROFILE}", " ${E2E_PROFILE}", 5], {
      credSource: "profile",
    }),
    ...c("profile", [undefined, "", 5], { credSource: "config" }), // a hidden field never blocks
  ];
}

// The reason to skip a test that needs AWS, or false. Same target and rule as the runtime tier. In CI without a target
// it skips too (a fork pull request has no secret); any other target error (for example a real AWS setting) fails.
function awsSkipReason() {
  try {
    return skipReason();
  } catch (err) {
    if (!err.message.startsWith("no AWS test target in CI")) throw err;
    return err.message;
  }
}

// The Debug sidebar and the canvas, as a user sees them.
const openDebug = (page) => page.evaluate(() => RED.sidebar.show("debug"));
const debugMessages = (page) => page.locator(".red-ui-debug-msg");
const clickInject = (page, id) => page.locator(`#${id} .red-ui-flow-node-button-button`).click();
const statusLabel = (page, id) => page.locator(`#${id} .red-ui-flow-node-status-label`);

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
  setField,
  selectOption,
  setChecked,
  showTab,
  screenshotTabs,
  setTyped,
  checkCoreSettings,
  checkCredentialHint,
  checkCheckboxText,
  checkImportedOperation,
  hasError,
  noError,
  nodeState,
  onEditorEvent,
  expectOperations,
  deployFromEditor,
  savedFlow,
  expectRows,
  expectParity,
  awsSkipReason,
  openDebug,
  debugMessages,
  clickInject,
  statusLabel,
  parityCases,
  coreParity,
};
