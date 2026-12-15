"use strict";
/* global RED -- runs in the browser, inside page.evaluate */
// aws3-dynamodb dialog: persist and reopen, per-operation rows, the checkbox string pitfall, validators in the open
// dialog and on saved state, imported node without optional properties, both themes, wide and narrow.
const { test, expect, useNodeRed } = require("./fixtures");
const E = require("./editor");

const nr = useNodeRed({ env: { E2E_PROFILE: "dev" } });

const P = "node-input";
const OPS = [
  "get",
  "put",
  "update",
  "delete",
  "query",
  "scan",
  "batchGet",
  "batchWrite",
  "transactGet",
  "transactWrite",
];
const WITH_TABLE = ["get", "put", "update", "delete", "query", "scan"];
const PAGED = ["query", "scan"];
const flowOf = (...nodes) => [E.TAB, { ...E.CONFIG }, ...nodes];
const ddb = (props) => E.service("aws3-dynamodb", "ddb1", props);

test("persist and reopen: every field survives, allPages is a real boolean", async ({ page }) => {
  await nr.deploy(flowOf(ddb({ operation: "get" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "ddb1");
  await expect(page.locator(`#${P}-aws`)).toHaveValue("cfg1");
  await E.setField(page, `#${P}-name`, "orders reader");
  await E.selectOption(page, `#${P}-operation`, "query");
  await E.setField(page, `#${P}-table`, "orders");
  await E.setChecked(page, `#${P}-allPages`, true);
  await E.setField(page, `#${P}-maxPages`, 7);
  await E.setField(page, `#${P}-timeout`, 45);
  await E.setField(page, `#${P}-maxConcurrent`, 4);
  await E.setField(page, `#${P}-queueLimit`, 50);
  await E.setTyped(page, `#${P}-inProp`, "req");
  await E.setTyped(page, `#${P}-outProp`, "out.res");
  await E.setChecked(page, `#${P}-allowOverride`, true);
  await E.selectOption(page, `#${P}-credSource`, "keys");
  await E.setField(page, `#${P}-accessKeyId`, "AKIAE2E");
  await E.setField(page, `#${P}-secretAccessKey`, "e2e-secret");
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);

  const saved = await E.savedFlow(nr, "ddb1");
  expect(saved).toMatchObject({ name: "orders reader", aws: "cfg1", operation: "query", table: "orders" });
  expect(saved.allPages).toBe(true);
  expect(Number(saved.maxPages)).toBe(7);
  expect(Number(saved.timeout)).toBe(45);
  expect(saved).toMatchObject({ inProp: "req", outProp: "out.res", credSource: "keys", allowOverride: true });
  expect([Number(saved.maxConcurrent), Number(saved.queueLimit)]).toEqual([4, 50]);
  // The keys are Node-RED credentials: not in the flow, the secret not even in the credentials API.
  expect(JSON.stringify(saved)).not.toMatch(/AKIAE2E|e2e-secret/);
  expect(await nr.api("GET", "/credentials/aws3-dynamodb/ddb1")).toEqual({
    accessKeyId: "AKIAE2E",
    has_secretAccessKey: true,
    has_sessionToken: false,
  });

  await E.gotoEditor(page, nr);
  await E.openNode(page, "ddb1");
  await expect(page.locator(`#${P}-aws`)).toHaveValue("cfg1");
  await expect(page.locator(`#${P}-name`)).toHaveValue("orders reader");
  await expect(page.locator(`#${P}-maxConcurrent`)).toHaveValue("4");
  await expect(page.locator(`#${P}-queueLimit`)).toHaveValue("50");
  await expect(page.locator(`#${P}-inProp`)).toHaveValue("req");
  await expect(page.locator(`#${P}-outProp`)).toHaveValue("out.res");
  await expect(page.locator(`#${P}-allowOverride`)).toBeChecked();
  await expect(page.locator(`#${P}-credSource`)).toHaveValue("keys");
  await expect(page.locator(`#${P}-accessKeyId`)).toHaveValue("AKIAE2E");
  await expect(page.locator(`#${P}-secretAccessKey`)).not.toHaveValue(""); // the placeholder of a saved secret
  await expect(page.locator(`#${P}-operation`)).toHaveValue("query");
  await expect(page.locator(`#${P}-table`)).toHaveValue("orders");
  await expect(page.locator(`#${P}-allPages`)).toBeChecked();
  await expect(page.locator(`#${P}-maxPages`)).toHaveValue("7");
  await expect(page.locator(`#${P}-timeout`)).toHaveValue("45");
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);

  // Turn allPages off: it must save as the boolean false (never the string "false") and reopen unchecked.
  await E.setChecked(page, `#${P}-allPages`, false);
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  expect((await E.savedFlow(nr, "ddb1")).allPages).toBe(false);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "ddb1");
  await expect(page.locator(`#${P}-allPages`)).not.toBeChecked();
  await E.expectRows(page, P, { allPages: true, maxPages: false });
  await E.closeDialog(page, { save: false });
});

for (const text of ["false", "true"]) {
  test(`checkbox pitfall: a saved string "${text}" opens unchecked and saves as the boolean false`, async ({
    page,
  }) => {
    await nr.deploy(flowOf(ddb({ operation: "query", allPages: text, maxPages: "5" })));
    await E.gotoEditor(page, nr);
    // The saved state is not valid: allPages must be a boolean.
    expect(await E.nodeState(page, "ddb1")).toMatchObject({ valid: false, errors: ["allPages"], badge: true });
    await E.openNode(page, "ddb1");
    await expect(page.locator(`#${P}-allPages`)).not.toBeChecked(); // Node-RED alone would check it
    await E.expectRows(page, P, { allPages: true, maxPages: false });
    await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
    await E.closeDialog(page);
    expect(await page.evaluate(() => RED.nodes.node("ddb1").allPages)).toBe(false);
    expect(await E.nodeState(page, "ddb1")).toMatchObject({ valid: true, errors: [], badge: false });
    await E.deployFromEditor(page, nr);
    expect((await E.savedFlow(nr, "ddb1")).allPages).toBe(false);
  });
}

test("per-operation rows: each operation shows only the fields it uses", async ({ page }) => {
  await nr.deploy(flowOf(ddb({ operation: "get" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "ddb1");
  await E.expectOperations(page, "dynamodb", "aws3-dynamodb");
  for (const op of OPS) {
    await E.selectOption(page, `#${P}-operation`, op);
    const paged = PAGED.includes(op);
    await E.expectRows(page, P, {
      aws: true,
      operation: true,
      timeout: true,
      name: true,
      table: WITH_TABLE.includes(op),
      allowOverride: WITH_TABLE.includes(op), // the lock is for the fields of the node
      maxConcurrent: true,
      queueLimit: true,
      credSource: true,
      allPages: paged,
      maxPages: false, // allPages is off
    });
    if (paged) {
      await E.setChecked(page, `#${P}-allPages`, true);
      await E.expectRows(page, P, { allPages: true, maxPages: true });
      await E.setChecked(page, `#${P}-allPages`, false);
      await E.expectRows(page, P, { allPages: true, maxPages: false });
    }
  }
  // allPages stays on while the operation changes: maxPages follows the operation, not the checkbox alone.
  await E.selectOption(page, `#${P}-operation`, "scan");
  await E.setChecked(page, `#${P}-allPages`, true);
  await E.expectRows(page, P, { allPages: true, maxPages: true });
  await E.selectOption(page, `#${P}-operation`, "batchGet");
  await E.expectRows(page, P, { table: false, allPages: false, maxPages: false });
  await E.selectOption(page, `#${P}-operation`, "query");
  await E.expectRows(page, P, { table: true, allPages: true, maxPages: true });
  await E.closeDialog(page, { save: false });
});

test("validators in the open dialog: timeout and maxPages", async ({ page }) => {
  await nr.deploy(flowOf(ddb({ operation: "query", allPages: true, maxPages: "5" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "ddb1");
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
  // A number input cannot hold text, so the text case is in the saved-state test.
  const timeout = `#${P}-timeout`;
  for (const [value, valid] of [
    ["0", false],
    ["-1", false],
    ["901", false],
    ["1.5", true], // parseNumber accepts a non-integer timeout
    ["", true],
    ["30", true],
    ["900", true],
  ]) {
    await E.setField(page, timeout, value);
    await (valid ? E.noError(page, timeout) : E.hasError(page, timeout));
  }
  const maxPages = `#${P}-maxPages`;
  for (const [value, valid] of [
    ["0", false],
    ["1001", false],
    ["1.5", false],
    ["", true],
    ["1", true],
    ["1000", true],
  ]) {
    await E.setField(page, maxPages, value);
    await (valid ? E.noError(page, maxPages) : E.hasError(page, maxPages));
  }
  // A hidden row never blocks: the same bad value is fine when allPages is off or the operation does not page.
  await E.setField(page, maxPages, "0");
  await E.hasError(page, maxPages);
  await E.setChecked(page, `#${P}-allPages`, false);
  await E.noError(page, maxPages);
  await E.setChecked(page, `#${P}-allPages`, true);
  await E.hasError(page, maxPages);
  await E.selectOption(page, `#${P}-operation`, "batchWrite");
  await E.noError(page, maxPages);
  await E.closeDialog(page, { save: false });
  // The open dialog wins over the saved state: saved get, then query with All pages and maxPages 0 is marked.
  await nr.deploy(flowOf(ddb({ operation: "get" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "ddb1");
  await E.selectOption(page, `#${P}-operation`, "query");
  await E.setChecked(page, `#${P}-allPages`, true);
  await E.setField(page, maxPages, "0");
  await E.hasError(page, maxPages);
  await E.closeDialog(page, { save: false });
});

test("validators in the open dialog: the core settings and the credential rows", async ({ page }) => {
  await nr.deploy(flowOf(ddb({ operation: "get" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "ddb1");
  await E.checkCoreSettings(page);
  await E.closeDialog(page, { save: false });
});

test("validators on saved state: the node shows as invalid in the workspace", async ({ page }) => {
  const n = (id, props) => E.service("aws3-dynamodb", id, props);
  // [id, props, invalid property or null]
  const cases = [
    ["ok", { operation: "get", timeout: "30" }, null],
    ["timeoutBlank", { operation: "get", timeout: "" }, null],
    ["timeoutZero", { operation: "get", timeout: 0 }, "timeout"],
    ["timeoutZeroStr", { operation: "get", timeout: "0" }, "timeout"],
    ["timeoutText", { operation: "get", timeout: "abc" }, "timeout"],
    ["timeoutNegative", { operation: "get", timeout: "-1" }, "timeout"],
    ["timeoutBig", { operation: "get", timeout: "901" }, "timeout"],
    ["pagesOk", { operation: "query", allPages: true, maxPages: "5" }, null],
    ["pagesBlank", { operation: "scan", allPages: true, maxPages: "" }, null],
    ["pagesZero", { operation: "query", allPages: true, maxPages: 0 }, "maxPages"],
    ["pagesText", { operation: "scan", allPages: true, maxPages: "abc" }, "maxPages"],
    ["pagesBig", { operation: "query", allPages: true, maxPages: "1001" }, "maxPages"],
    ["pagesFraction", { operation: "query", allPages: true, maxPages: "1.5" }, "maxPages"],
    ["pagesHiddenOff", { operation: "query", allPages: false, maxPages: "abc" }, null],
    ["pagesHiddenOp", { operation: "get", allPages: true, maxPages: "abc" }, null],
    ["allPagesText", { operation: "scan", allPages: "true" }, "allPages"],
    ["allPagesHiddenOp", { operation: "batchGet", allPages: "true" }, null],
    ["concurrencyZero", { operation: "get", maxConcurrent: 0 }, "maxConcurrent"],
    ["concurrencyBlank", { operation: "get", maxConcurrent: "", queueLimit: "" }, null],
    ["queueText", { operation: "get", queueLimit: "many" }, "queueLimit"],
    ["queueZero", { operation: "get", queueLimit: "0" }, null],
    ["inPropSpace", { operation: "get", inProp: "a b" }, "inProp"],
    ["outPropNumber", { operation: "get", outProp: 5 }, "outProp"],
    ["inPropProto", { operation: "get", inProp: "__proto__" }, "inProp"],
    ["outPropProto", { operation: "get", outProp: "a.constructor.prototype" }, "outProp"],
    ["inPropDynamic", { operation: "get", inProp: "a[msg.k]" }, "inProp"],
    ["inPropZero", { operation: "get", inProp: 0 }, "inProp"],
    ["sourceArray", { operation: "get", credSource: ["profile"] }, "credSource"],
    ["overrideText", { operation: "get", allowOverride: "true" }, "allowOverride"],
    ["sourceUnknown", { operation: "get", credSource: "role" }, "credSource"],
    ["profileEmpty", { operation: "get", credSource: "profile", profile: "" }, "profile"],
    ["profileHidden", { operation: "get", credSource: "keys", profile: "" }, null],
    ["profileVar", { operation: "get", credSource: "profile", profile: "${AWS_PROFILE}" }, null],
    ["badOperation", { operation: "bogus" }, "operation"],
    ["noOperation", {}, "operation"],
  ];
  await nr.deploy(flowOf(...cases.map(([id, props]) => n(id, props))));
  await E.gotoEditor(page, nr);
  for (const [id, , bad] of cases) {
    expect(await E.nodeState(page, id), id).toMatchObject({
      valid: bad === null,
      errors: bad === null ? [] : [bad],
      badge: bad !== null,
    });
  }
  // The dialog does not hide a saved value that is not valid: no default for 0, no selection for an array.
  await E.openNode(page, "inPropZero");
  await expect(page.locator(`#${P}-inProp`)).toHaveValue("0");
  await E.closeDialog(page, { save: false });
  await E.openNode(page, "sourceArray");
  await expect(page.locator(`#${P}-credSource`)).toHaveValue("");
  await E.closeDialog(page, { save: false });
  // A node without operation is invalid, and its label has no "undefined".
  const label = (id) => page.evaluate((id) => RED.utils.getNodeLabel(RED.nodes.node(id)), id);
  expect(await label("noOperation")).toBe("dynamodb");
  expect(await label("ok")).toBe("dynamodb get");
});

test("editor and runtime agree on every saved value of every validated property", async ({ page }) => {
  const dynamo = (base, key, values) => E.parityCases("aws3-dynamodb", base, key, values);
  const operations = [...OPS, "", undefined, 5, null, "GET", "scanAll", "toString", "constructor", "__proto__"];
  const maxPages = [undefined, null, "", "10", 10, " 10 ", "  ", "0", 0, 1, "1000", 1001, "1.5", "abc", true, [3], {}];
  const booleans = [undefined, true, false, "true", "false", "", null, 0, 1, ["true"], {}];
  const tables = [undefined, null, "", "T", 5, 0, false, true, ["T"], {}];
  const cases = [
    ...dynamo({}, "operation", operations),
    ...E.coreParity("aws3-dynamodb", { operation: "get" }),
    // a set resource field must be a string; an operation without the field ignores it
    ...["get", "query", "batchGet"].flatMap((operation) => dynamo({ operation }, "table", tables)),
    // Known contract boundary: the editor turns the env-reference shortcut ["${X}"] into a string before it runs the
    // validator, so it accepts the array. The runtime rejects it (INVALID_CONFIG), like the missing keys of credSource keys.
    ...dynamo({ operation: "get" }, "table", [["${X}"]]).map((k) => ({
      ...k,
      boundary: { editor: true, runtime: false },
    })),
    // maxPages counts only for query and scan with allPages on; allPages only for query and scan
    ...["query", "get"].flatMap((operation) => [
      ...dynamo({ operation }, "allPages", booleans),
      ...[true, false, undefined].flatMap((allPages) => dynamo({ operation, allPages }, "maxPages", maxPages)),
    ]),
  ];
  await E.expectParity(page, nr, cases);
});

test("flow with missing optional properties opens without errors and shows the defaults", async ({ page }) => {
  // No name, table, allPages, maxPages or timeout.
  await nr.deploy(flowOf(ddb({ operation: "get" }), E.service("aws3-dynamodb", "ddb2", { operation: "query" })));
  await E.gotoEditor(page, nr);
  for (const id of ["ddb1", "ddb2"]) {
    expect(await E.nodeState(page, id), id).toMatchObject({ valid: true, errors: [], badge: false });
  }
  await E.openNode(page, "ddb1");
  await expect(page.locator(`#${P}-aws`)).toHaveValue("cfg1");
  await expect(page.locator(`#${P}-operation`)).toHaveValue("get");
  await expect(page.locator(`#${P}-name`)).toHaveValue("");
  await expect(page.locator(`#${P}-table`)).toHaveValue("");
  await expect(page.locator(`#${P}-timeout`)).toHaveValue("");
  await expect(page.locator(`#${P}-timeout`)).toHaveAttribute("placeholder", "30"); // the runtime default
  await E.expectRows(page, P, { table: true, allPages: false, maxPages: false });
  // The runtime defaults, shown as placeholders and as the select value.
  await expect(page.locator(`#${P}-maxConcurrent`)).toHaveAttribute("placeholder", "10");
  await expect(page.locator(`#${P}-queueLimit`)).toHaveAttribute("placeholder", "1000");
  await expect(page.locator(`#${P}-credSource`)).toHaveValue("config");
  await expect(page.locator(`#${P}-inProp`)).toHaveValue("payload");
  await expect(page.locator(`#${P}-outProp`)).toHaveValue("payload");
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
  await E.closeDialog(page, { save: false });
  await E.openNode(page, "ddb2");
  await expect(page.locator(`#${P}-operation`)).toHaveValue("query");
  await expect(page.locator(`#${P}-allPages`)).not.toBeChecked();
  await expect(page.locator(`#${P}-maxPages`)).toHaveAttribute("placeholder", "10"); // the runtime default
  await E.expectRows(page, P, { table: true, allPages: true, maxPages: false });
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
  await E.closeDialog(page, { save: false });
});

test("a saved value that is not valid in the Advanced tab opens that tab, so the error shows", async ({ page }) => {
  await nr.deploy([E.TAB, { ...E.CONFIG }, ddb({ operation: "get", table: "t", timeout: "0" })]);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "ddb1");
  await expect(page.locator(`#aws3-dynamodb-tab-advanced`)).toBeVisible();
  await expect(page.locator(`#aws3-dynamodb-tab-general`)).toBeHidden();
  await E.hasError(page, `#${P}-timeout`);
  await E.closeDialog(page, { save: false });
  // An imported "bad": the number input shows "", which is valid, so only the saved value shows the error.
  await nr.deploy([E.TAB, { ...E.CONFIG }, ddb({ operation: "get", table: "t", timeout: "bad" })]);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "ddb1");
  await expect(page.locator(`#aws3-dynamodb-tab-advanced`)).toBeVisible();
  await E.closeDialog(page, { save: false });
  await nr.deploy([E.TAB, { ...E.CONFIG }, ddb({ operation: "get", table: "t" })]);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "ddb1");
  await expect(page.locator(`#aws3-dynamodb-tab-general`)).toBeVisible(); // a valid node opens on General
});

test("screenshots: dialog in light and dark, wide and narrow", async ({ page }) => {
  await nr.deploy([
    E.TAB,
    { ...E.CONFIG, name: "sandbox" },
    ddb({
      name: "orders reader",
      operation: "query",
      table: "orders",
      allPages: true,
      maxPages: "5",
      timeout: "30",
      inProp: "req",
      outProp: "res",
      credSource: "keys", // the dialog with every row shown
    }),
  ]);
  for (const theme of E.THEMES) {
    await E.gotoEditor(page, nr, theme);
    for (const vp of E.VIEWPORTS) {
      await E.fitViewport(page, vp);
      await E.openNode(page, "ddb1");
      await E.expectRows(page, P, { table: true, allPages: true, maxPages: true, timeout: true });
      await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
      await E.assertNoOverflow(page);
      await E.screenshotTabs(page, `aws3-dynamodb-${theme}-${vp.name}`);
      await E.closeDialog(page, { save: false });
    }
  }
});

for (const [name, props] of [
  ["no operation", {}],
  ["unknown operation", { operation: "noSuchOperation" }],
  ["operation null", { operation: null }],
  ["operation that is not a string", { operation: 5 }],
  ["operation that is an array", { operation: ["get"] }],
]) {
  test(`imported node with ${name}: the open dialog shows the error and a chosen operation clears it`, async ({
    page,
  }) => {
    await nr.deploy(flowOf(ddb(props)));
    await E.gotoEditor(page, nr);
    await E.openNode(page, "ddb1");
    await E.hasError(page, `#${P}-operation`);
    await expect(page.locator(`#${P}-operation`)).toHaveValue(""); // no option is selected
    await E.selectOption(page, `#${P}-operation`, "get");
    await E.noError(page, `#${P}-operation`);
  });
}

test("Credentials From the AWS node: one line names the credential mode of the selected config node", async ({
  page,
}) => {
  await E.checkCredentialHint(page, nr, "aws3-dynamodb", "aws3-dynamodb");
});
