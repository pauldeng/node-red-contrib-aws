"use strict";
/* global RED -- runs in the browser, inside page.evaluate */
// aws3-secrets-manager dialog: persist and reopen, per-operation rows, the parseJson checkbox pitfall, validators in
// the open dialog and on saved state, imported node without optional properties, both themes, wide and narrow.
const { test, expect, useNodeRed } = require("./fixtures");
const E = require("./editor");

const nr = useNodeRed({ env: { E2E_PROFILE: "dev" } });
const P = "node-input";
const OPS = ["getSecretValue", "createSecret", "putSecretValue", "describeSecret", "listSecrets", "deleteSecret"];
const flowOf = (...nodes) => [E.TAB, { ...E.CONFIG }, ...nodes];
const label = (page, id) => page.evaluate((id) => RED.utils.getNodeLabel(RED.nodes.node(id)), id);
const sm = (props) => E.service("aws3-secrets-manager", "sm1", props);

test("persist and reopen: every field survives, parseJson is a real boolean", async ({ page }) => {
  await nr.deploy(flowOf(sm({ operation: "describeSecret" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "sm1");
  await expect(page.locator(`#${P}-aws`)).toHaveValue("cfg1");
  await E.setField(page, `#${P}-name`, "db password");
  await E.selectOption(page, `#${P}-operation`, "getSecretValue");
  await E.setField(page, `#${P}-secretId`, "prod/db");
  await E.selectOption(page, `#${P}-output`, "value");
  await E.setChecked(page, `#${P}-parseJson`, true);
  await E.setField(page, `#${P}-timeout`, 45);
  await E.setTyped(page, `#${P}-inProp`, "req");
  await E.setChecked(page, `#${P}-allowOverride`, true);
  await E.selectOption(page, `#${P}-credSource`, "profile");
  await E.setField(page, `#${P}-profile`, "ops");
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);

  const saved = await E.savedFlow(nr, "sm1");
  expect(saved).toMatchObject({
    name: "db password",
    aws: "cfg1",
    operation: "getSecretValue",
    secretId: "prod/db",
    output: "value",
  });
  expect(saved.parseJson).toBe(true);
  expect(Number(saved.timeout)).toBe(45);
  expect(saved).toMatchObject({ inProp: "req", credSource: "profile", profile: "ops", allowOverride: true });

  await E.gotoEditor(page, nr);
  await E.openNode(page, "sm1");
  await expect(page.locator(`#${P}-aws`)).toHaveValue("cfg1");
  await expect(page.locator(`#${P}-name`)).toHaveValue("db password");
  await expect(page.locator(`#${P}-operation`)).toHaveValue("getSecretValue");
  await expect(page.locator(`#${P}-secretId`)).toHaveValue("prod/db");
  await expect(page.locator(`#${P}-output`)).toHaveValue("value");
  await expect(page.locator(`#${P}-parseJson`)).toBeChecked();
  await expect(page.locator(`#${P}-timeout`)).toHaveValue("45");
  await expect(page.locator(`#${P}-inProp`)).toHaveValue("req");
  await expect(page.locator(`#${P}-allowOverride`)).toBeChecked();
  await expect(page.locator(`#${P}-credSource`)).toHaveValue("profile");
  await expect(page.locator(`#${P}-profile`)).toHaveValue("ops");
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);

  // Turn parseJson off: it must save as the boolean false (never the string "false") and reopen unchecked.
  await E.setChecked(page, `#${P}-parseJson`, false);
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  expect((await E.savedFlow(nr, "sm1")).parseJson).toBe(false);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "sm1");
  await expect(page.locator(`#${P}-parseJson`)).not.toBeChecked();
  await E.expectRows(page, P, { output: true, parseJson: true });

  // Output response saves too, and hides parseJson.
  await E.selectOption(page, `#${P}-output`, "response");
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  expect(await E.savedFlow(nr, "sm1")).toMatchObject({ output: "response", parseJson: false });
});

for (const text of ["false", "true"]) {
  test(`checkbox pitfall: a saved string "${text}" opens unchecked and saves as the boolean false`, async ({
    page,
  }) => {
    await nr.deploy(flowOf(sm({ operation: "getSecretValue", output: "value", parseJson: text })));
    await E.gotoEditor(page, nr);
    // The saved state is not valid: parseJson must be a boolean.
    expect(await E.nodeState(page, "sm1")).toMatchObject({ valid: false, errors: ["parseJson"], badge: true });
    await E.openNode(page, "sm1");
    await expect(page.locator(`#${P}-parseJson`)).not.toBeChecked(); // Node-RED alone would check it
    await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
    await E.closeDialog(page);
    expect(await page.evaluate(() => RED.nodes.node("sm1").parseJson)).toBe(false);
    expect(await E.nodeState(page, "sm1")).toMatchObject({ valid: true, errors: [], badge: false });
    await E.deployFromEditor(page, nr);
    expect((await E.savedFlow(nr, "sm1")).parseJson).toBe(false);
  });
}

test("per-operation rows, the timeout validator, the core settings and the credential rows in one open dialog", async ({
  page,
}) => {
  await nr.deploy(flowOf(sm({ operation: "describeSecret" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "sm1");
  await E.expectOperations(page, "secrets-manager", "aws3-secrets-manager");
  for (const op of OPS) {
    await E.selectOption(page, `#${P}-operation`, op);
    const get = op === "getSecretValue";
    await E.expectRows(page, P, {
      aws: true,
      operation: true,
      timeout: true,
      name: true,
      secretId: op !== "listSecrets",
      allowOverride: op !== "listSecrets",
      maxConcurrent: true,
      queueLimit: true,
      credSource: true,
      output: get,
      parseJson: get, // output is value (the default)
    });
  }
  // parseJson follows the output: only for getSecretValue with output value.
  await E.selectOption(page, `#${P}-operation`, "getSecretValue");
  await E.selectOption(page, `#${P}-output`, "response");
  await E.expectRows(page, P, { secretId: true, output: true, parseJson: false });
  await E.selectOption(page, `#${P}-output`, "value");
  await E.expectRows(page, P, { output: true, parseJson: true });
  // output stays on response while the operation changes: no row comes back by itself.
  await E.selectOption(page, `#${P}-output`, "response");
  await E.selectOption(page, `#${P}-operation`, "listSecrets");
  await E.expectRows(page, P, { secretId: false, output: false, parseJson: false });
  await E.selectOption(page, `#${P}-operation`, "getSecretValue");
  await E.expectRows(page, P, { secretId: true, output: true, parseJson: false });
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
  const timeout = `#${P}-timeout`;
  for (const [value, valid] of [
    ["0", false],
    ["-1", false],
    ["901", false],
    ["", true],
    ["1", true],
    ["900", true],
  ]) {
    await E.setField(page, timeout, value);
    await (valid ? E.noError(page, timeout) : E.hasError(page, timeout));
  }
  await E.checkCoreSettings(page);
  await E.closeDialog(page, { save: false });
});

test("validators in the open dialog: a saved output that is not valid is marked until fixed or hidden", async ({
  page,
}) => {
  await nr.deploy(flowOf(sm({ operation: "getSecretValue", output: "bogus" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "sm1");
  await E.hasError(page, `#${P}-output`);
  await E.selectOption(page, `#${P}-output`, "value");
  await E.noError(page, `#${P}-output`);
  await E.selectOption(page, `#${P}-output`, "response");
  await E.noError(page, `#${P}-output`);
  await E.closeDialog(page, { save: false });
  // A hidden output never blocks: describeSecret does not use it.
  await E.openNode(page, "sm1");
  await E.selectOption(page, `#${P}-operation`, "describeSecret");
  await E.noError(page, `#${P}-output`);
  await E.closeDialog(page, { save: false });
  // The open dialog wins over the saved state: a saved bad output is hidden for listSecrets, marked once getSecretValue is chosen.
  await nr.deploy(flowOf(sm({ operation: "listSecrets", output: "bogus" })));
  await E.gotoEditor(page, nr);
  await E.openNode(page, "sm1");
  await E.noError(page, `#${P}-output`);
  await E.selectOption(page, `#${P}-operation`, "getSecretValue");
  await E.hasError(page, `#${P}-output`);
  await E.closeDialog(page, { save: false });
});

test("validators on saved state: the node shows as invalid in the workspace", async ({ page }) => {
  // [id, props, invalid property or null]
  const cases = [
    ["ok", { operation: "getSecretValue", output: "value", parseJson: true, timeout: "30" }, null],
    ["timeoutBlank", { operation: "describeSecret", timeout: "" }, null],
    ["timeoutZero", { operation: "describeSecret", timeout: 0 }, "timeout"],
    ["timeoutText", { operation: "describeSecret", timeout: "abc" }, "timeout"],
    ["timeoutBig", { operation: "describeSecret", timeout: "901" }, "timeout"],
    ["outputResponse", { operation: "getSecretValue", output: "response" }, null],
    ["outputBlank", { operation: "getSecretValue", output: "" }, null], // runtime reads blank as value
    ["outputBad", { operation: "getSecretValue", output: "bogus" }, "output"],
    ["outputBadHidden", { operation: "describeSecret", output: "bogus" }, null],
    ["parseText", { operation: "getSecretValue", output: "value", parseJson: "true" }, "parseJson"],
    ["parseTextResponse", { operation: "getSecretValue", output: "response", parseJson: "true" }, null],
    ["parseTextHidden", { operation: "listSecrets", parseJson: "true" }, null],
    ["concurrencyBig", { operation: "describeSecret", maxConcurrent: 1001 }, "maxConcurrent"],
    ["queueNegative", { operation: "describeSecret", queueLimit: -1 }, "queueLimit"],
    ["outPropBad", { operation: "describeSecret", outProp: "a..b" }, "outProp"],
    ["overrideText", { operation: "describeSecret", allowOverride: "false" }, "allowOverride"],
    ["profileEmpty", { operation: "describeSecret", credSource: "profile" }, "profile"],
    ["badOperation", { operation: "bogus" }, "operation"],
    ["noOperation", {}, "operation"],
  ];
  await nr.deploy(flowOf(...cases.map(([id, props]) => E.service("aws3-secrets-manager", id, props))));
  await E.gotoEditor(page, nr);
  for (const [id, , bad] of cases) {
    expect(await E.nodeState(page, id), id).toMatchObject({
      valid: bad === null,
      errors: bad === null ? [] : [bad],
      badge: bad !== null,
    });
  }
  // A node without operation is invalid, and its label has no "undefined".
  expect(await label(page, "noOperation")).toBe("secrets manager");
  expect(await label(page, "ok")).toBe("secrets getSecretValue");
});

test("editor and runtime agree on every saved value of every validated property", async ({ page }) => {
  const secrets = (base, key, values) => E.parityCases("aws3-secrets-manager", base, key, values);
  const operations = [...OPS, "", undefined, 5, null, "get", "toString", "constructor", "__proto__"];
  const outputs = [undefined, null, "", "value", "response", "VALUE", "bogus", 5, true, {}];
  const booleans = [undefined, true, false, "true", "false", "", null, 0, 1, [], {}];
  const cases = [
    ...secrets({}, "operation", operations),
    ...E.coreParity("aws3-secrets-manager", { operation: "describeSecret" }),
    // a set resource field must be a string; an operation without the field ignores it
    ...["describeSecret", "createSecret", "listSecrets"].flatMap((operation) =>
      secrets({ operation }, "secretId", [undefined, null, "", "S", 5, 0, false, true, ["S"], {}]),
    ),
    // Known contract boundary: the editor turns the env-reference shortcut ["${X}"] into a string before it runs the
    // validator, so it accepts the array. The runtime rejects it (INVALID_CONFIG), like the missing keys of credSource keys.
    ...secrets({ operation: "describeSecret" }, "secretId", [["${X}"]]).map((k) => ({
      ...k,
      boundary: { editor: true, runtime: false },
    })),
    // output and parseJson count only for getSecretValue; parseJson only when the output is the value
    ...["getSecretValue", "listSecrets"].flatMap((operation) => [
      ...secrets({ operation }, "output", outputs),
      ...[undefined, "", "value", "response"].flatMap((output) =>
        secrets({ operation, output }, "parseJson", booleans),
      ),
    ]),
  ];
  await E.expectParity(page, nr, cases);
});

test("flow with missing optional properties opens without errors and shows the defaults", async ({ page }) => {
  // No name, secretId, output, parseJson or timeout.
  await nr.deploy(
    flowOf(
      sm({ operation: "getSecretValue" }),
      E.service("aws3-secrets-manager", "sm2", { operation: "listSecrets", output: "" }),
    ),
  );
  await E.gotoEditor(page, nr);
  for (const id of ["sm1", "sm2"]) {
    expect(await E.nodeState(page, id), id).toMatchObject({ valid: true, errors: [], badge: false });
  }
  await E.openNode(page, "sm1");
  await expect(page.locator(`#${P}-aws`)).toHaveValue("cfg1");
  await expect(page.locator(`#${P}-operation`)).toHaveValue("getSecretValue");
  await expect(page.locator(`#${P}-secretId`)).toHaveValue("");
  await expect(page.locator(`#${P}-output`)).toHaveValue("value"); // the runtime reads a missing output as value
  await expect(page.locator(`#${P}-parseJson`)).not.toBeChecked();
  await expect(page.locator(`#${P}-timeout`)).toHaveValue("");
  await expect(page.locator(`#${P}-timeout`)).toHaveAttribute("placeholder", "30"); // the runtime default
  await E.expectRows(page, P, { secretId: true, output: true, parseJson: true });
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
  await E.closeDialog(page, { save: false });
  await E.openNode(page, "sm2");
  await E.expectRows(page, P, { secretId: false, output: false, parseJson: false, timeout: true });
  await E.selectOption(page, `#${P}-operation`, "getSecretValue");
  await expect(page.locator(`#${P}-output`)).toHaveValue("value"); // a saved "" is backfilled like a missing output
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
  await E.closeDialog(page, { save: false });
});

test("screenshots: dialog in light and dark, wide and narrow", async ({ page }) => {
  await nr.deploy([
    E.TAB,
    { ...E.CONFIG, name: "sandbox" },
    sm({
      name: "db password",
      operation: "getSecretValue",
      secretId: "prod/db",
      output: "value",
      parseJson: true,
      timeout: "30",
      credSource: "profile", // the dialog with the profile row shown
      profile: "ops",
    }),
  ]);
  for (const theme of E.THEMES) {
    await E.gotoEditor(page, nr, theme);
    for (const vp of E.VIEWPORTS) {
      await E.fitViewport(page, vp);
      await E.openNode(page, "sm1");
      await E.expectRows(page, P, { secretId: true, output: true, parseJson: true, timeout: true });
      await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
      await E.assertNoOverflow(page);
      await E.screenshotTabs(page, `aws3-secrets-manager-${theme}-${vp.name}`);
      await E.closeDialog(page, { save: false });
    }
  }
});

for (const [name, props] of [
  ["no operation", {}],
  ["unknown operation", { operation: "noSuchOperation" }],
  ["operation null", { operation: null }],
  ["operation that is not a string", { operation: 5 }],
  ["operation that is an array", { operation: ["getSecretValue"] }],
]) {
  test(`imported node with ${name}: the open dialog shows the error and a chosen operation clears it`, async ({
    page,
  }) => {
    await nr.deploy(flowOf(sm(props)));
    await E.gotoEditor(page, nr);
    await E.openNode(page, "sm1");
    await E.hasError(page, `#${P}-operation`);
    await expect(page.locator(`#${P}-operation`)).toHaveValue(""); // no option is selected
    await E.selectOption(page, `#${P}-operation`, "getSecretValue");
    await E.noError(page, `#${P}-operation`);
  });
}

test("Credentials From the AWS node: one line names the credential mode of the selected config node", async ({
  page,
}) => {
  await E.checkCredentialHint(page, nr, "aws3-secrets-manager", "aws3-sm");
});
