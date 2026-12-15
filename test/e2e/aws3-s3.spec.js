"use strict";
/* global RED, $ -- runs in the browser, inside page.evaluate */
// aws3-s3 dialog: persist and reopen, per-operation rows, the validators (open dialog, saved state, parity with the
// runtime), the checkbox string pitfall, the Override row that only shows for a saved true, the help, both themes,
// wide and narrow.
const { test, expect, useNodeRed } = require("./fixtures");
const E = require("./editor");

const nr = useNodeRed({ env: { E2E_PROFILE: "dev" } });
const P = "node-input";
const OPS = ["listBuckets", "createBucket", "putObject", "getObject", "deleteObject", "listObjectsV2"];
const WITH_BUCKET = OPS.filter((op) => op !== "listBuckets");
const ROWS = {
  listBuckets: [],
  createBucket: ["bucket"],
  putObject: ["bucket", "key"],
  getObject: ["bucket", "key", "maxSize"],
  deleteObject: ["bucket", "key"],
  listObjectsV2: ["bucket", "prefix", "allPages", "maxPages"],
};
const ALL_ROWS = ["bucket", "key", "prefix", "maxSize", "allPages", "maxPages"];
const flowOf = (...nodes) => [E.TAB, { ...E.CONFIG }, ...nodes];
const s3 = (props) => E.service("aws3-s3", "s31", { bucket: "b1", ...props });
const shown = (op) => Object.fromEntries(ALL_ROWS.map((row) => [row, ROWS[op].includes(row)]));
const noErrors = (page) => expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
const label = (page, id) => page.evaluate((id) => RED.utils.getNodeLabel(RED.nodes.node(id)), id);

test("persist and reopen: every field survives, allPages is a real boolean", async ({ page }) => {
  await nr.deploy(flowOf(s3({ operation: "getObject", key: "a.txt" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "s31");
  await expect(page.locator(`#${P}-aws`)).toHaveValue("cfg1");
  await E.setField(page, `#${P}-name`, "report lister");
  await E.selectOption(page, `#${P}-operation`, "listObjectsV2");
  await E.setField(page, `#${P}-bucket`, "reports");
  await E.setField(page, `#${P}-prefix`, "2026/");
  await E.setChecked(page, `#${P}-allPages`, true);
  await E.setField(page, `#${P}-maxPages`, 7);
  await E.setField(page, `#${P}-timeout`, 45);
  await E.setTyped(page, `#${P}-outProp`, "res");
  await E.selectOption(page, `#${P}-credSource`, "profile");
  await E.setField(page, `#${P}-profile`, "ops");
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);

  const saved = await E.savedFlow(nr, "s31");
  expect(saved).toMatchObject({
    name: "report lister",
    aws: "cfg1",
    operation: "listObjectsV2",
    bucket: "reports",
    prefix: "2026/",
    outProp: "res",
    credSource: "profile",
    profile: "ops",
  });
  expect(saved.allPages).toBe(true);
  expect(Number(saved.maxPages)).toBe(7);
  expect(Number(saved.timeout)).toBe(45);

  await E.gotoEditor(page, nr);
  await E.openNode(page, "s31");
  await expect(page.locator(`#${P}-name`)).toHaveValue("report lister");
  await expect(page.locator(`#${P}-operation`)).toHaveValue("listObjectsV2");
  await expect(page.locator(`#${P}-bucket`)).toHaveValue("reports");
  await expect(page.locator(`#${P}-prefix`)).toHaveValue("2026/");
  await expect(page.locator(`#${P}-allPages`)).toBeChecked();
  await expect(page.locator(`#${P}-maxPages`)).toHaveValue("7");
  await expect(page.locator(`#${P}-timeout`)).toHaveValue("45");
  await expect(page.locator(`#${P}-outProp`)).toHaveValue("res");
  await expect(page.locator(`#${P}-credSource`)).toHaveValue("profile");
  await expect(page.locator(`#${P}-profile`)).toHaveValue("ops");
  await noErrors(page);

  // Turn allPages off: it must save as the boolean false (never the string "false") and reopen unchecked.
  await E.setChecked(page, `#${P}-allPages`, false);
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  expect((await E.savedFlow(nr, "s31")).allPages).toBe(false);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "s31");
  await expect(page.locator(`#${P}-allPages`)).not.toBeChecked();
  await E.expectRows(page, P, { allPages: true, maxPages: true });
  await E.closeDialog(page, { save: false });

  // A getObject keeps its key and Max size.
  await E.openNode(page, "s31");
  await E.selectOption(page, `#${P}-operation`, "getObject");
  await E.setField(page, `#${P}-key`, "a/b.txt");
  await E.setField(page, `#${P}-maxSize`, 2048);
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  const get = await E.savedFlow(nr, "s31");
  expect(get).toMatchObject({ operation: "getObject", key: "a/b.txt" });
  expect(Number(get.maxSize)).toBe(2048);
});

for (const text of ["false", "true"]) {
  test(`checkbox pitfall: a saved string "${text}" opens unchecked and saves as the boolean false`, async ({
    page,
  }) => {
    await nr.deploy(flowOf(s3({ operation: "listObjectsV2", allPages: text, maxPages: "5" })));
    await E.gotoEditor(page, nr);
    // The saved state is not valid: allPages must be a boolean.
    expect(await E.nodeState(page, "s31")).toMatchObject({ valid: false, errors: ["allPages"], badge: true });
    await E.openNode(page, "s31");
    await expect(page.locator(`#${P}-allPages`)).not.toBeChecked(); // Node-RED alone would check it
    await noErrors(page);
    await E.closeDialog(page);
    expect(await page.evaluate(() => RED.nodes.node("s31").allPages)).toBe(false);
    expect(await E.nodeState(page, "s31")).toMatchObject({ valid: true, errors: [], badge: false });
    await E.deployFromEditor(page, nr);
    expect((await E.savedFlow(nr, "s31")).allPages).toBe(false);
  });
}

test("per-operation rows, the Operation options, the core settings and the credential rows in one open dialog", async ({
  page,
}) => {
  await nr.deploy(flowOf(s3({ operation: "listBuckets" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "s31");
  await E.expectOperations(page, "s3", "aws3-s3");
  expect(await page.locator(`#${P}-operation option`).count()).toBe(OPS.length);
  for (const op of OPS) {
    await E.selectOption(page, `#${P}-operation`, op);
    await E.expectRows(page, P, {
      aws: true,
      operation: true,
      timeout: true,
      name: true,
      maxConcurrent: true,
      queueLimit: true,
      credSource: true,
      ...shown(op),
      allowOverride: false, // never shown unless the saved node has Override on
    });
  }
  await expect(page.locator(".aws3-s3-override")).toBeHidden();
  await noErrors(page);
  await E.checkCoreSettings(page);
  await E.closeDialog(page, { save: false });
});

test("bucket: required for every operation but listBuckets, and a hidden row never blocks", async ({ page }) => {
  await nr.deploy(flowOf(s3({ operation: "putObject" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "s31");
  for (const op of WITH_BUCKET) {
    await E.selectOption(page, `#${P}-operation`, op);
    await E.setField(page, `#${P}-bucket`, "");
    await E.hasError(page, `#${P}-bucket`);
    await E.setField(page, `#${P}-bucket`, "b1");
    await E.noError(page, `#${P}-bucket`);
  }
  await E.setField(page, `#${P}-bucket`, "");
  await E.selectOption(page, `#${P}-operation`, "listBuckets");
  await E.noError(page, `#${P}-bucket`);
  await E.selectOption(page, `#${P}-operation`, "deleteObject");
  await E.hasError(page, `#${P}-bucket`);
  await E.closeDialog(page, { save: false });
});

test("maxPages 1-100 and maxSize 1-104857600 in the open dialog, and a hidden row never blocks", async ({ page }) => {
  await nr.deploy(flowOf(s3({ operation: "getObject", key: "k" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "s31");
  const size = `#${P}-maxSize`;
  for (const [value, valid] of [
    ["0", false],
    ["-1", false],
    ["104857601", false],
    ["1.5", false],
    ["", true],
    ["1", true],
    ["104857600", true],
  ]) {
    await E.setField(page, size, value);
    await (valid ? E.noError : E.hasError)(page, size);
  }
  await E.selectOption(page, `#${P}-operation`, "listObjectsV2");
  const pages = `#${P}-maxPages`;
  for (const [value, valid] of [
    ["0", false],
    ["101", false],
    ["1.5", false],
    ["", true],
    ["1", true],
    ["100", true],
  ]) {
    await E.setField(page, pages, value);
    await (valid ? E.noError : E.hasError)(page, pages);
  }
  // Max size is judged only for getObject, Max pages only for listObjectsV2.
  await E.setField(page, pages, "0");
  await E.selectOption(page, `#${P}-operation`, "getObject");
  await E.setField(page, size, "0");
  await E.hasError(page, size);
  await E.noError(page, pages);
  await E.selectOption(page, `#${P}-operation`, "listObjectsV2");
  await E.noError(page, size);
  await E.hasError(page, pages);
  await E.selectOption(page, `#${P}-operation`, "putObject");
  await E.noError(page, size);
  await E.noError(page, pages);
  await E.closeDialog(page, { save: false });
});

test("Override: the row is hidden, but a saved true shows it with a reason, and turning it off clears it", async ({
  page,
}) => {
  await nr.deploy(flowOf(s3({ operation: "putObject", key: "k", allowOverride: true })));
  await E.gotoEditor(page, nr);
  // The runtime rejects it (INVALID_CONFIG), so the editor marks the node.
  expect(await E.nodeState(page, "s31")).toMatchObject({ valid: false, errors: ["allowOverride"], badge: true });
  await E.openNode(page, "s31");
  await E.expectRows(page, P, { allowOverride: true });
  await expect(page.locator(`#${P}-allowOverride`)).toBeChecked();
  await expect(page.locator(".aws3-s3-override")).toContainText("Not allowed");
  await E.hasError(page, `#${P}-allowOverride`);
  // listBuckets has no bucket: the runtime accepts Override there, and the row is not needed.
  await E.selectOption(page, `#${P}-operation`, "listBuckets");
  await E.expectRows(page, P, { allowOverride: false });
  await E.noError(page, `#${P}-allowOverride`);
  await E.selectOption(page, `#${P}-operation`, "putObject");
  await E.expectRows(page, P, { allowOverride: true });
  await E.setChecked(page, `#${P}-allowOverride`, false);
  await E.noError(page, `#${P}-allowOverride`);
  await E.expectRows(page, P, { allowOverride: true }); // stays until the dialog closes: no jump under the cursor
  await E.closeDialog(page);
  expect(await E.nodeState(page, "s31")).toMatchObject({ valid: true, errors: [], badge: false });
  await E.deployFromEditor(page, nr);
  expect((await E.savedFlow(nr, "s31")).allowOverride).toBe(false);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "s31");
  await E.expectRows(page, P, { allowOverride: false });
  await E.closeDialog(page, { save: false });
});

test("the help lists every operation and the settings of the dialog", async ({ page }) => {
  await nr.deploy(flowOf(s3({ operation: "listBuckets" })));
  await E.gotoEditor(page, nr);
  const help = await page.evaluate(() => $("script[data-help-name='aws3-s3']").text());
  for (const op of OPS) expect(help, op).toContain(op);
  for (const setting of ["Bucket", "Key", "Prefix", "Max size", "All pages", "Max pages", "Override"])
    expect(help, setting).toContain(`: ${setting} (`);
  for (const code of ["TOO_LARGE", "PAGE_LIMIT", "INVALID_CONFIG", "INVALID_INPUT"]) expect(help, code).toContain(code);
});

test("validators on saved state: the node shows as invalid in the workspace", async ({ page }) => {
  // [id, props, invalid property or null]
  const cases = [
    ["ok", { operation: "getObject", key: "k", maxSize: "1024" }, null],
    ["bucketMissing", { operation: "putObject", bucket: "" }, "bucket"],
    ["bucketNumber", { operation: "putObject", bucket: 5 }, "bucket"],
    ["bucketNone", { operation: "listBuckets", bucket: "" }, null],
    ["keyNumber", { operation: "putObject", key: 5 }, "key"],
    ["keyNumberHidden", { operation: "createBucket", key: 5 }, null],
    ["prefixNumber", { operation: "listObjectsV2", prefix: 5 }, "prefix"],
    ["sizeZero", { operation: "getObject", maxSize: 0 }, "maxSize"],
    ["sizeBig", { operation: "getObject", maxSize: "104857601" }, "maxSize"],
    ["sizeBadHidden", { operation: "putObject", maxSize: 0 }, null],
    ["pagesZero", { operation: "listObjectsV2", maxPages: 0 }, "maxPages"],
    ["pagesBig", { operation: "listObjectsV2", maxPages: "101" }, "maxPages"],
    ["pagesBadHidden", { operation: "getObject", maxPages: 0 }, null],
    ["allPagesText", { operation: "listObjectsV2", allPages: "true" }, "allPages"],
    ["overrideBucket", { operation: "deleteObject", allowOverride: true }, "allowOverride"],
    ["overrideListBuckets", { operation: "listBuckets", allowOverride: true }, null],
    ["overrideText", { operation: "deleteObject", allowOverride: "false" }, "allowOverride"],
    ["timeoutZero", { operation: "listBuckets", timeout: 0 }, "timeout"],
    ["badOperation", { operation: "bogus" }, "operation"],
    ["noOperation", {}, "operation"],
  ];
  await nr.deploy(flowOf(...cases.map(([id, props]) => E.service("aws3-s3", id, { bucket: "b1", ...props }))));
  await E.gotoEditor(page, nr);
  for (const [id, , bad] of cases) {
    expect(await E.nodeState(page, id), id).toMatchObject({
      valid: bad === null,
      errors: bad === null ? [] : [bad],
      badge: bad !== null,
    });
  }
  expect(await label(page, "noOperation")).toBe("s3");
  expect(await label(page, "ok")).toBe("s3 getObject");
});

test("editor and runtime agree on every saved value of every validated property", async ({ page }) => {
  const s3p = (base, key, values) => E.parityCases("aws3-s3", { bucket: "b1", ...base }, key, values);
  const operations = [...OPS, "", undefined, 5, null, "get", "toString", "constructor", "__proto__"];
  const strings = [undefined, null, "", "S", 5, 0, false, true, ["S"], {}];
  const integers = [
    undefined,
    null,
    "",
    0,
    "0",
    1,
    "1",
    100,
    "100",
    101,
    "101",
    1.5,
    "1.5",
    "abc",
    " 7 ",
    true,
    [5],
    {},
  ];
  const sizes = [undefined, null, "", 0, "1", 1, 104857600, "104857600", 104857601, "104857601", 1.5, "abc", true, {}];
  const booleans = [undefined, true, false, "true", "false", "", null, 0, 1, [], {}];
  const cases = [
    ...s3p({}, "operation", operations),
    ...E.coreParity("aws3-s3", { operation: "listBuckets", bucket: "b1" }),
    // the bucket is required for every operation but listBuckets
    ...OPS.flatMap((operation) => s3p({ operation }, "bucket", strings)),
    ...["putObject", "getObject", "deleteObject", "createBucket"].flatMap((operation) =>
      s3p({ operation }, "key", strings),
    ),
    ...["listObjectsV2", "listBuckets"].flatMap((operation) => s3p({ operation }, "prefix", strings)),
    ...["getObject", "putObject"].flatMap((operation) => s3p({ operation }, "maxSize", sizes)),
    ...["listObjectsV2", "getObject"].flatMap((operation) => [
      ...s3p({ operation }, "maxPages", integers),
      ...s3p({ operation, allPages: true }, "maxPages", integers),
    ]),
    ...["listObjectsV2", "getObject"].flatMap((operation) => s3p({ operation }, "allPages", [undefined, true, false])),
    // A non-boolean allPages is INVALID_CONFIG in the editor and at runtime (listObjectsV2 only uses it).
    ...s3p({ operation: "listObjectsV2" }, "allPages", ["true", "false", "", null, 0, 1, [], {}]),
    // Override with a bucket is INVALID_CONFIG, without a bucket (listBuckets) it is not
    ...["listBuckets", "putObject", "listObjectsV2"].flatMap((operation) =>
      s3p({ operation }, "allowOverride", booleans),
    ),
  ];
  await E.expectParity(page, nr, cases);
});

test("flow with missing optional properties opens without errors and shows the defaults", async ({ page }) => {
  // No name, key, prefix, maxSize, allPages, maxPages or timeout.
  await nr.deploy(
    flowOf(
      E.service("aws3-s3", "s31", { operation: "getObject", bucket: "b1" }),
      E.service("aws3-s3", "s32", { operation: "listObjectsV2", bucket: "b1" }),
    ),
  );
  await E.gotoEditor(page, nr);
  for (const id of ["s31", "s32"]) {
    expect(await E.nodeState(page, id), id).toMatchObject({ valid: true, errors: [], badge: false });
  }
  await E.openNode(page, "s31");
  await expect(page.locator(`#${P}-key`)).toHaveValue("");
  await expect(page.locator(`#${P}-maxSize`)).toHaveAttribute("placeholder", "10485760"); // the runtime default
  await E.expectRows(page, P, shown("getObject"));
  await noErrors(page);
  await E.closeDialog(page, { save: false });
  await E.openNode(page, "s32");
  await expect(page.locator(`#${P}-allPages`)).not.toBeChecked();
  await expect(page.locator(`#${P}-maxPages`)).toHaveAttribute("placeholder", "10");
  await noErrors(page);
  await E.closeDialog(page, { save: false });
});

test("screenshots: dialog in light and dark, wide and narrow", async ({ page }) => {
  await nr.deploy(
    flowOf(
      s3({ name: "report lister", operation: "listObjectsV2", bucket: "reports", prefix: "2026/", allPages: true }),
      E.service("aws3-s3", "s32", {
        name: "old override",
        operation: "getObject",
        bucket: "b1",
        key: "a.txt",
        allowOverride: true,
      }),
    ),
  );
  for (const theme of E.THEMES) {
    await E.gotoEditor(page, nr, theme);
    for (const vp of E.VIEWPORTS) {
      await E.fitViewport(page, vp);
      await E.openNode(page, "s31");
      await E.expectRows(page, P, { ...shown("listObjectsV2"), timeout: true, allowOverride: false });
      await noErrors(page);
      await E.screenshotTabs(page, `aws3-s3-${theme}-${vp.name}`);
      await E.assertNoOverflow(page);
      await E.closeDialog(page, { save: false });
    }
    // the dialog of a node saved with Override on shows the row and its reason
    await E.openNode(page, "s32");
    await E.expectRows(page, P, { ...shown("getObject"), allowOverride: true });
    await page.screenshot({ path: `${E.SHOTS}/aws3-s3-override-${theme}.png` });
    await E.assertNoOverflow(page);
    await E.closeDialog(page, { save: false });
  }
});

for (const [name, props] of [
  ["no operation", {}],
  ["unknown operation", { operation: "noSuchOperation" }],
  ["operation null", { operation: null }],
  ["operation that is not a string", { operation: 5 }],
  ["operation that is an array", { operation: ["getObject"] }],
]) {
  test(`imported node with ${name}: the open dialog shows the error and a chosen operation clears it`, async ({
    page,
  }) => {
    await nr.deploy(flowOf(s3(props)));
    await E.gotoEditor(page, nr);
    await E.openNode(page, "s31");
    await E.hasError(page, `#${P}-operation`);
    await expect(page.locator(`#${P}-operation`)).toHaveValue(""); // no option is selected
    await E.selectOption(page, `#${P}-operation`, "listBuckets");
    await E.noError(page, `#${P}-operation`);
  });
}

test("Credentials From the AWS node: one line names the credential mode of the selected config node", async ({
  page,
}) => {
  await E.checkCredentialHint(page, nr, "aws3-s3", "aws3-s3");
});
