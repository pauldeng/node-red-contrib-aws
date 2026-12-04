"use strict";
/* global RED -- runs in the browser, inside page.evaluate */
// aws3-config dialog: persist and reopen (credentials stay out of /flows), credMode toggle, validators in the open
// dialog and on saved state, imported node without optional properties, both themes, wide and narrow.
const fs = require("node:fs/promises");
const { test, expect, useNodeRed } = require("./fixtures");
const E = require("./editor");

const nr = useNodeRed();

const P = "node-config-input";
const flow = [E.TAB, { ...E.CONFIG }, E.service("aws3-dynamodb", "ddb1", { operation: "get" })];

test("persist and reopen: every field survives, credentials never reach /flows", async ({ page }) => {
  // Own id: Node-RED keeps credentials by node id, so no other test sees these keys.
  await nr.deploy([
    E.TAB,
    { ...E.CONFIG, id: "cfgKeys" },
    E.service("aws3-dynamodb", "ddb1", { aws: "cfgKeys", operation: "get" }),
  ]);
  await E.gotoEditor(page, nr);
  await E.openConfig(page, "aws3-config", "cfgKeys");
  await E.setField(page, `#${P}-name`, "sandbox");
  await E.setField(page, `#${P}-region`, "eu-west-2");
  await E.setField(page, `#${P}-endpoint`, "http://127.0.0.1:4566");
  await page.selectOption(`#${P}-credMode`, "keys");
  await E.setField(page, `#${P}-accessKeyId`, "AKIAE2ETESTKEY");
  await E.setField(page, `#${P}-secretAccessKey`, "e2e-secret-value");
  await E.setField(page, `#${P}-sessionToken`, "e2e-token-value");
  await E.closeDialog(page, { config: true });
  await E.deployFromEditor(page, nr);

  const saved = await E.savedFlow(nr, "cfgKeys");
  expect(saved).toMatchObject({
    name: "sandbox",
    region: "eu-west-2",
    endpoint: "http://127.0.0.1:4566",
    credMode: "keys",
  });
  const raw = JSON.stringify(await nr.api("GET", "/flows"));
  for (const secret of ["AKIAE2ETESTKEY", "e2e-secret-value", "e2e-token-value"]) {
    expect(raw, `/flows must not contain ${secret}`).not.toContain(secret);
  }
  expect(saved.credentials).toBeUndefined();
  // Node-RED keeps credentials in its own file, encrypted with the credentialSecret.
  const credFile = await fs.readFile(`${nr.userDir}/flows_cred.json`, "utf8");
  for (const secret of ["AKIAE2ETESTKEY", "e2e-secret-value", "e2e-token-value"])
    expect(credFile).not.toContain(secret);

  await E.gotoEditor(page, nr); // reload: a new page load, nothing carried over
  await E.openConfig(page, "aws3-config", "cfgKeys");
  await expect(page.locator(`#${P}-name`)).toHaveValue("sandbox");
  await expect(page.locator(`#${P}-region`)).toHaveValue("eu-west-2");
  await expect(page.locator(`#${P}-endpoint`)).toHaveValue("http://127.0.0.1:4566");
  await expect(page.locator(`#${P}-credMode`)).toHaveValue("keys");
  // Text credential: Node-RED sends it back to the editor. Password credentials show the placeholder.
  await expect(page.locator(`#${P}-accessKeyId`)).toHaveValue("AKIAE2ETESTKEY");
  await expect(page.locator(`#${P}-secretAccessKey`)).toHaveValue("__PWRD__");
  await expect(page.locator(`#${P}-sessionToken`)).toHaveValue("__PWRD__");
  await E.expectRows(page, P, { accessKeyId: true, secretAccessKey: true, sessionToken: true });
  await E.closeDialog(page, { save: false, config: true });
});

test("credMode toggle: chain hides the key rows, keys shows them", async ({ page }) => {
  await nr.deploy(flow);
  await E.gotoEditor(page, nr);
  await E.openConfig(page, "aws3-config", "cfg1");
  await expect(page.locator(`#${P}-credMode`)).toHaveValue("chain");
  await E.expectRows(page, P, { accessKeyId: false, secretAccessKey: false, sessionToken: false });
  await page.selectOption(`#${P}-credMode`, "keys");
  await E.expectRows(page, P, { accessKeyId: true, secretAccessKey: true, sessionToken: true });
  await page.selectOption(`#${P}-credMode`, "chain");
  await E.expectRows(page, P, { accessKeyId: false, secretAccessKey: false, sessionToken: false });
  await E.closeDialog(page, { save: false, config: true });
});

test("old flow without optional properties (name, endpoint, credMode): opens without errors as chain", async ({
  page,
}) => {
  await nr.deploy([
    E.TAB,
    { id: "cfg1", type: "aws3-config", region: "us-west-2" },
    E.service("aws3-dynamodb", "ddb1", { operation: "get" }),
  ]);
  await E.gotoEditor(page, nr);
  expect(await E.nodeState(page, "cfg1")).toMatchObject({ valid: true, errors: [] });
  await E.openConfig(page, "aws3-config", "cfg1");
  await expect(page.locator(`#${P}-name`)).toHaveValue("");
  await expect(page.locator(`#${P}-region`)).toHaveValue("us-west-2");
  await expect(page.locator(`#${P}-endpoint`)).toHaveValue("");
  await expect(page.locator(`#${P}-credMode`)).toHaveValue("chain");
  await E.expectRows(page, P, { accessKeyId: false, secretAccessKey: false, sessionToken: false });
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
  await E.closeDialog(page, { config: true });
  expect(await page.evaluate(() => RED.nodes.node("cfg1").credMode)).toBe("chain"); // saved as chain
});

test("validators in the open dialog mark region and endpoint", async ({ page }) => {
  await nr.deploy(flow);
  await E.gotoEditor(page, nr);
  await E.openConfig(page, "aws3-config", "cfg1");
  const cases = [
    [`#${P}-region`, "", false],
    [`#${P}-region`, "   ", false],
    [`#${P}-region`, "eu-west-1", true],
    [`#${P}-endpoint`, "ftp://example.com", false],
    [`#${P}-endpoint`, "localhost:4566", false], // parses as protocol "localhost:"
    [`#${P}-endpoint`, "not a url", false],
    [`#${P}-endpoint`, "http://user:pw@127.0.0.1:4566", false],
    [`#${P}-endpoint`, "http://user@127.0.0.1:4566", false],
    [`#${P}-endpoint`, "http://127.0.0.1:4566", true],
    [`#${P}-endpoint`, "https://vpce.example.com", true],
    [`#${P}-endpoint`, "", true],
    [`#${P}-endpoint`, "   ", true],
  ];
  for (const [sel, value, valid] of cases) {
    await E.setField(page, sel, value);
    await (valid ? E.noError(page, sel) : E.hasError(page, sel));
  }
  await E.closeDialog(page, { save: false, config: true });
});

test("validators in the open dialog: a saved credMode that is not valid is marked", async ({ page }) => {
  await nr.deploy([
    E.TAB,
    { ...E.CONFIG, credMode: "profile" },
    E.service("aws3-dynamodb", "ddb1", { operation: "get" }),
  ]);
  await E.gotoEditor(page, nr);
  await E.openConfig(page, "aws3-config", "cfg1");
  await E.hasError(page, `#${P}-credMode`);
  await page.selectOption(`#${P}-credMode`, "keys");
  await E.noError(page, `#${P}-credMode`);
  await E.closeDialog(page, { save: false, config: true });
});

test("validators on saved state: the config node is invalid, a valid one is not", async ({ page }) => {
  const cfg = (id, extra) => ({ ...E.CONFIG, id, ...extra });
  await nr.deploy([
    E.TAB,
    cfg("ok", { endpoint: "http://127.0.0.1:4566" }),
    cfg("okBlank", { endpoint: "   " }),
    cfg("noRegion", { region: "" }),
    cfg("blankRegion", { region: "  " }),
    cfg("ftp", { endpoint: "ftp://example.com" }),
    cfg("userInfo", { endpoint: "http://user:pw@127.0.0.1:4566" }),
    cfg("notUrl", { endpoint: "not a url" }),
    cfg("badMode", { credMode: "profile" }),
    E.service("aws3-dynamodb", "ddb1", { operation: "get" }),
  ]);
  await E.gotoEditor(page, nr);
  const expected = {
    ok: null,
    okBlank: null,
    noRegion: "region",
    blankRegion: "region",
    ftp: "endpoint",
    userInfo: "endpoint",
    notUrl: "endpoint",
    badMode: "credMode",
  };
  for (const [id, bad] of Object.entries(expected)) {
    const state = await E.nodeState(page, id);
    expect(state.valid, id).toBe(bad === null);
    expect(state.errors, id).toEqual(bad === null ? [] : [bad]);
  }
});

test("keys mode without a secret: the runtime latches INVALID_CONFIG and shows it on the service node", async () => {
  // The editor has no validator for credentials, so the runtime is the backstop. No message is sent, so no AWS call.
  // Own ids: a reused node id can replay an old status.
  // Both promises are awaited together, so a failed deploy cannot leave the status wait unhandled.
  const [status] = await Promise.all([
    nr.waitForStatus("ddbNoKeys", (s) => s.text === "INVALID_CONFIG"),
    nr.deploy([
      E.TAB,
      { ...E.CONFIG, id: "cfgNoKeys", credMode: "keys" }, // no credentials at all
      E.service("aws3-dynamodb", "ddbNoKeys", { aws: "cfgNoKeys", operation: "get" }),
    ]),
  ]);
  expect(status).toMatchObject({ fill: "red", shape: "ring", text: "INVALID_CONFIG" });
});

test("screenshots: dialog in light and dark, wide and narrow", async ({ page }) => {
  await nr.deploy([
    E.TAB,
    { ...E.CONFIG, name: "sandbox", credMode: "keys" },
    E.service("aws3-dynamodb", "ddb1", { operation: "get" }),
  ]);
  for (const theme of E.THEMES) {
    await E.gotoEditor(page, nr, theme);
    for (const vp of E.VIEWPORTS) {
      await E.fitViewport(page, vp);
      await E.openConfig(page, "aws3-config", "cfg1");
      await E.expectRows(page, P, { accessKeyId: true, secretAccessKey: true, sessionToken: true });
      await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
      await E.assertNoOverflow(page);
      await page.screenshot({ path: `${E.SHOTS}/aws3-config-${theme}-${vp.name}.png` });
      await E.closeDialog(page, { save: false, config: true });
    }
  }
});
