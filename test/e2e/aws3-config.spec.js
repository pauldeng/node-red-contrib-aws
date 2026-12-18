"use strict";
/* global RED -- runs in the browser, inside page.evaluate */
// aws3-config dialog: persist and reopen (credentials stay out of /flows), credMode toggle, validators in the open
// dialog and on saved state, imported node without optional properties, both themes, wide and narrow.
const fs = require("node:fs/promises");
const http = require("node:http");
const { once } = require("node:events");
const { test, expect, useNodeRed } = require("./fixtures");
const E = require("./editor");
const { startTarget } = require("../helpers/aws-target");

// Whole-value variables: Node-RED replaces them before the runtime reads the node, the editor accepts them as they are.
const nr = useNodeRed({
  env: {
    E2E_REGION: "us-east-1",
    E2E_ENDPOINT: "http://localhost:4566",
    E2E_PROFILE: "dev",
    E2E_ROLE: "arn:aws:iam::123456789012:role/name",
    E2E_ID: "ab",
  },
});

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
  await E.selectOption(page, `#${P}-credMode`, "keys");
  await E.setField(page, `#${P}-accessKeyId`, "AKIAE2ETESTKEY");
  await E.setField(page, `#${P}-secretAccessKey`, "e2e-secret-value");
  await E.setField(page, `#${P}-sessionToken`, "e2e-token-value");
  await E.setField(page, `#${P}-roleArn`, "arn:aws:iam::123456789012:role/e2e");
  await E.setField(page, `#${P}-externalId`, "${E2E_EXTERNAL_ID}");
  await E.setField(page, `#${P}-sessionName`, "e2e-session");
  await E.setField(page, `#${P}-maxAttempts`, "5");
  await E.selectOption(page, `#${P}-retryMode`, "adaptive");
  await E.closeDialog(page, { config: true });
  await E.deployFromEditor(page, nr);

  const saved = await E.savedFlow(nr, "cfgKeys");
  expect(saved).toMatchObject({
    name: "sandbox",
    region: "eu-west-2",
    endpoint: "http://127.0.0.1:4566",
    credMode: "keys",
    roleArn: "arn:aws:iam::123456789012:role/e2e",
    externalId: "${E2E_EXTERNAL_ID}",
    sessionName: "e2e-session",
    maxAttempts: "5",
    retryMode: "adaptive",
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
  await expect(page.locator(`#${P}-roleArn`)).toHaveValue("arn:aws:iam::123456789012:role/e2e");
  await expect(page.locator(`#${P}-externalId`)).toHaveValue("${E2E_EXTERNAL_ID}");
  await expect(page.locator(`#${P}-sessionName`)).toHaveValue("e2e-session");
  await expect(page.locator(`#${P}-maxAttempts`)).toHaveValue("5");
  await expect(page.locator(`#${P}-retryMode`)).toHaveValue("adaptive");
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
  await E.closeDialog(page, { save: false, config: true });
});

test("credMode toggle: chain hides the key and profile rows, profile shows the profile, keys shows the keys", async ({
  page,
}) => {
  await nr.deploy(flow);
  await E.gotoEditor(page, nr);
  await E.openConfig(page, "aws3-config", "cfg1");
  await expect(page.locator(`#${P}-credMode`)).toHaveValue("chain");
  const rows = (profile, keys) => ({ profile, accessKeyId: keys, secretAccessKey: keys, sessionToken: keys });
  await E.expectRows(page, P, rows(false, false));
  await E.selectOption(page, `#${P}-credMode`, "profile");
  await E.expectRows(page, P, rows(true, false));
  await E.selectOption(page, `#${P}-credMode`, "keys");
  await E.expectRows(page, P, rows(false, true));
  await E.selectOption(page, `#${P}-credMode`, "chain");
  await E.expectRows(page, P, rows(false, false));
  await E.expectRows(page, P, {
    roleArn: true,
    externalId: true,
    sessionName: true,
    maxAttempts: true,
    retryMode: true,
  });
  await E.closeDialog(page, { save: false, config: true });
});

test("old flow without optional properties (name, endpoint, credMode): opens without errors as chain", async ({
  page,
}) => {
  await nr.deploy([
    E.TAB,
    { id: "cfg1", type: "aws3-config", region: "us-west-2" },
    { id: "cfg2", type: "aws3-config", region: "us-west-2", credMode: "", retryMode: "" }, // saved empty strings
    E.service("aws3-dynamodb", "ddb1", { operation: "get" }),
  ]);
  await E.gotoEditor(page, nr);
  expect(await E.nodeState(page, "cfg1")).toMatchObject({ valid: true, errors: [] });
  await E.openConfig(page, "aws3-config", "cfg1");
  await expect(page.locator(`#${P}-name`)).toHaveValue("");
  await expect(page.locator(`#${P}-region`)).toHaveValue("us-west-2");
  await expect(page.locator(`#${P}-endpoint`)).toHaveValue("");
  await expect(page.locator(`#${P}-credMode`)).toHaveValue("chain");
  await expect(page.locator(`#${P}-retryMode`)).toHaveValue("standard");
  await expect(page.locator(`#${P}-maxAttempts`)).toHaveValue("");
  await E.expectRows(page, P, { accessKeyId: false, secretAccessKey: false, sessionToken: false });
  await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
  await E.closeDialog(page, { config: true });
  expect(await page.evaluate(() => RED.nodes.node("cfg1").credMode)).toBe("chain"); // saved as chain
  expect(await E.nodeState(page, "cfg2")).toMatchObject({ valid: true, errors: [] });
  await E.openConfig(page, "aws3-config", "cfg2");
  await expect(page.locator(`#${P}-credMode`)).toHaveValue("chain");
  await expect(page.locator(`#${P}-retryMode`)).toHaveValue("standard");
  await E.closeDialog(page, { save: false, config: true });
});

test("validators in the open dialog mark region, endpoint, role, retry and profile", async ({ page }) => {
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
    [`#${P}-region`, "${AWS_REGION}", true], // a whole-value variable
    [`#${P}-region`, " ${AWS_REGION}", false], // Node-RED does not replace it
    [`#${P}-region`, "us-east-1", true],
    [`#${P}-endpoint`, "${AWS_ENDPOINT}", true],
    [`#${P}-roleArn`, "role", false],
    [`#${P}-roleArn`, "arn:aws:iam::123456789012:role/name", true],
    [`#${P}-roleArn`, "${ROLE}", true],
    [`#${P}-roleArn`, "", true],
    [`#${P}-externalId`, "x", false],
    [`#${P}-externalId`, "abc-123", true],
    [`#${P}-sessionName`, "a/b", false],
    [`#${P}-sessionName`, "my-session", true],
    [`#${P}-maxAttempts`, "0", false],
    [`#${P}-maxAttempts`, "11", false],
    [`#${P}-maxAttempts`, "5", true],
    [`#${P}-maxAttempts`, "", true],
  ];
  for (const [sel, value, valid] of cases) {
    await E.setField(page, sel, value);
    await (valid ? E.noError(page, sel) : E.hasError(page, sel));
  }
  // The profile is required only in the mode profile.
  await E.noError(page, `#${P}-profile`);
  await E.selectOption(page, `#${P}-credMode`, "profile");
  await E.hasError(page, `#${P}-profile`);
  await E.setField(page, `#${P}-profile`, "dev");
  await E.noError(page, `#${P}-profile`);
  await E.closeDialog(page, { save: false, config: true });
});

test("an imported External ID that is not valid, without a Role ARN: the field stays editable and the user fixes it", async ({
  page,
}) => {
  await nr.deploy([E.TAB, { ...E.CONFIG, externalId: "a" }, E.service("aws3-dynamodb", "ddb1", { operation: "get" })]);
  await E.gotoEditor(page, nr);
  await E.openConfig(page, "aws3-config", "cfg1");
  await expect(page.locator("#aws3-config-tab-role")).toBeVisible(); // the tab of the error opens
  await expect(page.locator(`#${P}-roleArn`)).toHaveValue("");
  for (const name of ["externalId", "sessionName"]) await expect(page.locator(`#${P}-${name}`)).toBeEditable();
  await expect(page.locator("#aws3-config-tab-role .aws3-config-hint")).toHaveText(
    "External ID and Session name are used only with a Role ARN.",
  );
  await E.hasError(page, `#${P}-externalId`);
  await E.setField(page, `#${P}-externalId`, "ext-id-01");
  await E.noError(page, `#${P}-externalId`);
  await E.closeDialog(page, { config: true });
  expect(await page.evaluate(() => RED.nodes.node("cfg1").externalId)).toBe("ext-id-01");
});

test("validators in the open dialog: a saved credMode that is not valid is marked", async ({ page }) => {
  await nr.deploy([
    E.TAB,
    { ...E.CONFIG, credMode: "bogus" },
    E.service("aws3-dynamodb", "ddb1", { operation: "get" }),
  ]);
  await E.gotoEditor(page, nr);
  await E.openConfig(page, "aws3-config", "cfg1");
  await E.hasError(page, `#${P}-credMode`);
  // Test connection sends nothing for a select without a valid option.
  let sent = false;
  await page.route("**/aws3-config/test", (route) => ((sent = true), route.abort()));
  await page.locator("#aws3-config-test").click();
  await expect(page.locator("#aws3-config-test-result")).toContainText("Select a valid credential mode");
  expect(sent).toBe(false);
  await E.selectOption(page, `#${P}-credMode`, "keys");
  await E.noError(page, `#${P}-credMode`);
  await E.closeDialog(page, { save: false, config: true });
});

test("validators in the open dialog: an imported array credMode is invalid and sends nothing", async ({ page }) => {
  await nr.deploy([
    E.TAB,
    { ...E.CONFIG, credMode: ["chain"] },
    E.service("aws3-dynamodb", "ddb1", { operation: "get" }),
  ]);
  await E.gotoEditor(page, nr);
  await E.openConfig(page, "aws3-config", "cfg1");
  await E.hasError(page, `#${P}-credMode`);
  let sent = false;
  await page.route("**/aws3-config/test", (route) => ((sent = true), route.abort()));
  await page.locator("#aws3-config-test").click();
  await expect(page.locator("#aws3-config-test-result")).toContainText("Select a valid credential mode");
  expect(sent).toBe(false);
  await E.closeDialog(page, { save: false, config: true });
});

test("validators in the open dialog: an imported false is not replaced by the default", async ({ page }) => {
  await nr.deploy([
    E.TAB,
    { ...E.CONFIG, credMode: false, retryMode: 0 },
    E.service("aws3-dynamodb", "ddb1", { operation: "get" }),
  ]);
  await E.gotoEditor(page, nr);
  await E.openConfig(page, "aws3-config", "cfg1");
  await E.hasError(page, `#${P}-credMode`);
  // Test connection sends nothing: false and 0 are not undefined, null or "".
  let sent = false;
  await page.route("**/aws3-config/test", (route) => ((sent = true), route.abort()));
  await page.locator("#aws3-config-test").click();
  await expect(page.locator("#aws3-config-test-result")).toContainText("Select a valid credential mode");
  expect(sent).toBe(false);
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
    cfg("badMode", { credMode: "bogus" }),
    cfg("noProfile", { credMode: "profile" }),
    cfg("profile", { credMode: "profile", profile: "dev" }),
    cfg("badRole", { roleArn: "role" }),
    cfg("badRetry", { maxAttempts: "11", retryMode: "fast" }),
    cfg("envs", { region: "${R}", endpoint: "${E}", credMode: "profile", profile: "${P}", roleArn: "${A}" }),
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
    noProfile: "profile",
    profile: null,
    badRole: "roleArn",
    badRetry: "maxAttempts,retryMode",
    envs: null,
  };
  for (const [id, bad] of Object.entries(expected)) {
    const state = await E.nodeState(page, id);
    expect(state.valid, id).toBe(bad === null);
    expect(state.errors, id).toEqual(bad === null ? [] : bad.split(","));
  }
});

test("editor and runtime agree on every saved value of every validated property", async ({ page }) => {
  const padded = [" ${E2E_ID}", "${E2E_ID} "]; // Node-RED does not replace these: both sides reject them
  const arn = "arn:aws:iam::123456789012:role/name";
  const keys = { credentials: { accessKeyId: "id", secretAccessKey: "secret" } };
  const base = { region: "us-east-1", endpoint: "", credMode: "chain", profile: "dev" };
  const grid = (key, values, extra = {}) => values.map((value) => [key, value, extra]);
  const grids = [
    ...grid("region", [
      undefined,
      null,
      "",
      "  ",
      5,
      ["us-east-1"],
      "eu-west-1",
      " eu-west-1 ",
      "${E2E_REGION}",
      ...padded,
    ]),
    ...grid("endpoint", [
      ...[undefined, null, "", "  ", "http://localhost:4566", " https://aws.example.com ", "ftp://x", "not a url"],
      ...["http://user:pw@host", "http://user@host", "http://host/?token=x", "http://host/?", "http://host#"],
      ...["http://host/#frag", "http://host/a%3Fb", 5, ["http://x"], "${E2E_ENDPOINT}", ...padded],
    ]),
    ...grid("credMode", [undefined, null, "", "chain", "profile", "keys", "KEYS", "other", 5, false], keys),
    // The profile is required only in the mode profile; another mode ignores it.
    ...grid("profile", [undefined, null, "", "  ", "dev", 5, "${E2E_PROFILE}", ...padded], { credMode: "profile" }),
    ...grid("profile", [undefined, "", "dev", 5, ...padded], { credMode: "keys", ...keys }),
    ...grid("roleArn", [
      undefined,
      null,
      "",
      "  ",
      arn,
      ` ${arn} `,
      "role",
      "arn:aws:iam::1:role/x",
      5,
      "${E2E_ROLE}",
      ...padded,
    ]),
    ...grid("externalId", [undefined, "", "  ", "ab", "a", "a b", "ext/1:x@y", 5, "${E2E_ID}", ...padded]),
    ...grid("sessionName", [
      undefined,
      "",
      "  ",
      "ab",
      "a",
      "a/b",
      "x".repeat(64),
      "x".repeat(65),
      5,
      "${E2E_ID}",
      ...padded,
    ]),
    ...grid("maxAttempts", [
      undefined,
      null,
      "",
      "3",
      3,
      " 4 ",
      "10",
      10,
      "1e1",
      0,
      "0",
      11,
      "2.5",
      1.5,
      "x",
      true,
      [],
      [5],
    ]),
    ...grid("retryMode", [undefined, null, "", "standard", "adaptive", "ADAPTIVE", "fast", 5]),
  ];
  const cases = grids.map(([key, value, extra], i) => {
    const props = { ...base, ...extra, [key]: value };
    return {
      label: `${key}=${JSON.stringify(value)} with ${JSON.stringify(extra)}`,
      node: `parCfg${i}`,
      run: `parSvc${i}`,
      nodes: [
        { ...E.CONFIG, ...props, id: `parCfg${i}` },
        E.service("aws3-dynamodb", `parSvc${i}`, { aws: `parCfg${i}`, operation: "get" }),
      ],
    };
  });
  await E.expectParity(page, nr, cases);
});

test("keys mode without a secret: the runtime latches INVALID_CONFIG and shows it on the service node", async () => {
  // The editor has no validator for credentials, so the runtime is the backstop. No message is sent, so no AWS call.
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

test("a saved value that is not valid in another tab opens that tab, so the error shows", async ({ page }) => {
  for (const [props, tab, field] of [
    [{ endpoint: "ftp://x" }, "advanced", "endpoint"],
    [{ roleArn: "not-an-arn" }, "role", "roleArn"],
    [{ maxAttempts: "bad" }, "advanced", null], // the number input shows "": only the saved value is not valid
  ]) {
    await nr.deploy([E.TAB, { ...E.CONFIG, ...props }, E.service("aws3-dynamodb", "ddb1", { operation: "get" })]);
    await E.gotoEditor(page, nr);
    await E.openConfig(page, "aws3-config", "cfg1");
    await expect(page.locator(`#aws3-config-tab-${tab}`)).toBeVisible();
    await expect(page.locator("#aws3-config-tab-connection")).toBeHidden();
    if (field) await E.hasError(page, `#${P}-${field}`);
    await E.closeDialog(page, { save: false, config: true });
  }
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
      // No keys are stored: the server answers INVALID_CONFIG, and the dialog shows it next to the button.
      await page.locator("#aws3-config-test").click();
      await expect(page.locator("#aws3-config-test-result")).toHaveText(
        "INVALID_CONFIG: access key ID and secret access key are required", // without the prefix "AWS config: "
      );
      await expect(page.locator(".red-ui-tray-content .input-error")).toHaveCount(0);
      await E.screenshotTabs(page, `aws3-config-${theme}-${vp.name}`);
      await E.closeDialog(page, { save: false, config: true });
    }
  }
});

// ---- Test connection --------------------------------------------------------------------------------------------
const result = (page) => page.locator("#aws3-config-test-result");
const xml = { "content-type": "text/xml" };
const stsOk =
  '<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><GetCallerIdentityResult><Arn>arn:aws:iam::123456789012:user/stub</Arn><UserId>U</UserId><Account>123456789012</Account></GetCallerIdentityResult></GetCallerIdentityResponse>';

test("test connection with an unchanged saved secret: the server uses the stored credentials (stub STS)", async ({
  page,
}) => {
  // Fake: LocalStack ignores secrets, so only a stub that reads the request can show which session token was sent.
  const tokens = [];
  const stub = http.createServer((req, res) => {
    tokens.push(req.headers["x-amz-security-token"]);
    req.resume();
    res.writeHead(200, xml).end(stsOk);
  });
  stub.listen(0, "127.0.0.1");
  await once(stub, "listening");
  try {
    await nr.deploy([
      E.TAB,
      {
        ...E.CONFIG,
        id: "cfgStored",
        endpoint: `http://127.0.0.1:${stub.address().port}`,
        credMode: "keys",
        credentials: { accessKeyId: "AKIASTORED", secretAccessKey: "stored-secret", sessionToken: "stored-token" },
      },
      E.service("aws3-dynamodb", "ddb1", { aws: "cfgStored", operation: "get" }),
    ]);
    await E.gotoEditor(page, nr, "dark");
    await E.fitViewport(page, E.VIEWPORTS[1]);
    await E.openConfig(page, "aws3-config", "cfgStored");
    await expect(page.locator(`#${P}-secretAccessKey`)).toHaveValue("__PWRD__");
    await page.locator("#aws3-config-test").click();
    await expect(result(page)).toContainText("Connected. Account 123456789012");
    expect(tokens).toEqual(["stored-token"]);
    await E.assertNoOverflow(page);
    await page.screenshot({ path: `${E.SHOTS}/aws3-config-test-ok-dark-narrow.png` });
    // A changed password is sent as typed.
    await E.setField(page, `#${P}-sessionToken`, "typed-token");
    await expect(result(page)).toHaveText(""); // the old identity is not shown for the new values
    const second = once(stub, "request");
    await page.locator("#aws3-config-test").click();
    await second;
    expect(tokens[1]).toBe("typed-token");
    await E.closeDialog(page, { save: false, config: true });
  } finally {
    stub.closeAllConnections();
    stub.close();
  }
});

// The AWS-backed tests use the same target and skip rule as the runtime tier.
const skip = E.awsSkipReason();
test.describe("against LocalStack or AWS", () => {
  test.skip(Boolean(skip), skip);
  let target;
  test.beforeAll(async () => {
    target = await startTarget();
  });
  test.afterAll(async () => {
    await target?.stop();
  });

  test("test connection with unsaved dialog values reaches the endpoint and shows the account", async ({ page }) => {
    test.skip(target.mode === "real", "LocalStack accepts the dummy keys; real AWS needs real keys");
    await nr.deploy(flow);
    await E.gotoEditor(page, nr);
    await E.openConfig(page, "aws3-config"); // a new node: nothing is saved
    await E.setField(page, `#${P}-region`, target.region);
    await E.setField(page, `#${P}-endpoint`, target.endpoint);
    await E.selectOption(page, `#${P}-credMode`, "keys");
    await E.setField(page, `#${P}-accessKeyId`, "test");
    await E.setField(page, `#${P}-secretAccessKey`, "test");
    await page.locator("#aws3-config-test").click();
    await expect(result(page)).toContainText("Connected. Account 000000000000");
    await expect(result(page)).toHaveClass(/aws3-config-ok/);
    await page.screenshot({ path: `${E.SHOTS}/aws3-config-test-ok-light.png` });
    // A role in the same dialog values: STS returns the assumed role.
    await E.setField(page, `#${P}-roleArn`, "arn:aws:iam::000000000000:role/e2e-role");
    await E.setField(page, `#${P}-sessionName`, "e2e-session");
    await page.locator("#aws3-config-test").click();
    await expect(result(page)).toContainText("assumed-role/e2e-role/e2e-session");
    await E.closeDialog(page, { save: false, config: true });
  });
});
