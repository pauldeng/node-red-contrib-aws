"use strict";
/* global RED, $ -- runs in the browser, inside page.evaluate */
// The editor to the runtime and back, against LocalStack (or real AWS): fill the dialogs, Deploy from the editor,
// click Inject, read the Debug sidebar and the node status on the canvas. Needs the AWS target; skips without it.
const { test, expect, useNodeRed } = require("./fixtures");
const E = require("./editor");
const { startTarget } = require("../helpers/aws-target");
const { PutItemCommand } = require("@aws-sdk/client-dynamodb");

// A wide viewport: the whole flow and its status labels are in the screenshots, next to the Debug sidebar.
test.use({ viewport: { width: 1700, height: 800 } });
const skip = E.awsSkipReason();
test.skip(Boolean(skip), skip || "");
let t;
const nr = useNodeRed({ env: async () => (t = await startTarget()).childEnv });
test.afterAll(async () => {
  await t?.stop();
});

const P = "node-input";
const cfg = () => ({ ...E.CONFIG, region: t.region, endpoint: t.endpoint ?? "" });
// A complete Inject node, as the editor saves it (the editor marks an Inject without its properties as invalid).
const inject = (id, payload, to) => ({
  id,
  type: "inject",
  z: E.TAB.id,
  props: [{ p: "payload" }],
  repeat: "",
  crontab: "",
  once: false,
  onceDelay: 0.1,
  topic: "",
  payload: JSON.stringify(payload),
  payloadType: "json",
  x: 170,
  y: 60,
  wires: [[to]],
});
// The nodes are 240 px apart, so no node covers another node or a status label in the screenshots.
const debug = (id, complete, y = 60) => ({
  id,
  type: "debug",
  z: E.TAB.id,
  active: true,
  complete,
  wires: [],
  x: 1000,
  y,
});

// What every screenshot needs: no toast over the canvas, and the whole flow in view.
async function frame(page) {
  await page.addStyleTag({ content: "#red-ui-notifications { visibility: hidden }" }); // toasts hide the canvas; Node-RED removes them itself
  await page.evaluate(() => $("#red-ui-workspace-chart").scrollTop(0).scrollLeft(0));
}
const catcher = (to, y = 150) => ({ id: "catch", type: "catch", z: E.TAB.id, scope: null, x: 450, y, wires: [[to]] });

test("S1: set up and run a put and a get from the editor", async ({ page }) => {
  const table = await t.createTable({
    TableName: t.name("flow"),
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
  });
  // The flow is complete except what the dialogs set: region and endpoint, the operation and the table.
  await nr.deploy([
    E.TAB,
    { ...E.CONFIG, region: "eu-west-2", endpoint: "http://127.0.0.1:1" },
    inject("inj", { Item: { id: "e2e", n: 7 } }, "put"),
    E.service("aws3-dynamodb", "put", { operation: "get", wires: [["key"]], x: 340, y: 60 }),
    {
      id: "key",
      type: "change",
      z: E.TAB.id,
      rules: [{ t: "set", p: "payload", pt: "msg", to: '{"Key":{"id":"e2e"},"ConsistentRead":true}', tot: "json" }],
      x: 580,
      y: 60,
      wires: [["get"]],
    },
    E.service("aws3-dynamodb", "get", { operation: "get", wires: [["out"]], x: 820, y: 60 }),
    debug("out", "payload.Item.n"),
  ]);
  await E.gotoEditor(page, nr);
  await E.openConfig(page, "aws3-config", "cfg1");
  await E.setField(page, "#node-config-input-region", t.region);
  await E.setField(page, "#node-config-input-endpoint", t.endpoint ?? "");
  await E.closeDialog(page, { config: true });
  await E.openNode(page, "put");
  await E.selectOption(page, `#${P}-operation`, "put");
  await E.setField(page, `#${P}-table`, table);
  await E.closeDialog(page);
  await E.openNode(page, "get");
  await E.setField(page, `#${P}-table`, table);
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);

  await E.openDebug(page);
  await E.clickInject(page, "inj");
  await expect(E.debugMessages(page)).toHaveCount(1);
  await expect(E.debugMessages(page).first()).toContainText("7");
  await expect(E.statusLabel(page, "put")).toHaveText(""); // no error: no status
  await frame(page);
  await page.screenshot({ path: `${E.SHOTS}/flows-put-get.png` });
});

test('S3: Parse JSON from the dialog, and an imported text "false" is repaired before it runs', async ({ page }) => {
  const secret = t.name("flow-json");
  await t.createSecret({ Name: secret, SecretString: '{"a":1}' });
  // The imported node carries the string "false": the runtime rejects it, the editor shows a checkbox that is off.
  await nr.deploy([
    E.TAB,
    cfg(),
    inject("inj", { SecretId: secret }, "get"),
    E.service("aws3-secrets-manager", "get", {
      operation: "getSecretValue",
      parseJson: "false",
      wires: [["out"]],
      x: 450,
      y: 60,
    }),
    debug("out", "payload"),
  ]);
  await E.gotoEditor(page, nr);
  await E.openDebug(page);
  await E.clickInject(page, "inj");
  await expect(E.statusLabel(page, "get")).toHaveText("INVALID_CONFIG");
  await expect(E.debugMessages(page)).toHaveCount(1); // Node-RED shows the uncaught error in the sidebar
  await E.openNode(page, "get");
  await expect(page.locator(`#${P}-parseJson`)).not.toBeChecked();
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  await expect(E.statusLabel(page, "get")).toHaveText(""); // the restart clears INVALID_CONFIG before any message
  await E.clickInject(page, "inj");
  await expect(E.debugMessages(page)).toHaveCount(2);
  await expect(E.debugMessages(page).last()).toContainText('{"a":1}'); // text, as the secret holds it
  await expect(E.statusLabel(page, "get")).toHaveText("");

  await E.openNode(page, "get");
  await E.setChecked(page, `#${P}-parseJson`, true);
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  await E.clickInject(page, "inj");
  await expect(E.debugMessages(page)).toHaveCount(3);
  await expect(E.debugMessages(page).last()).toContainText(/Object\s*\{ a: 1 \}/); // the parsed object, not text
  await expect(E.statusLabel(page, "get")).toHaveText("");
  await frame(page);
  await page.screenshot({ path: `${E.SHOTS}/flows-parse-json.png` });
});

test("S4: an error shows as a status on the canvas and in Catch, and the status clears when the dialog is fixed", async ({
  page,
}) => {
  await t.createTable({
    TableName: t.name("flow-ok"),
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
  });
  const missing = t.name("flow-missing"); // never created
  const ok = t.name("flow-ok");
  await nr.deploy([
    E.TAB,
    cfg(),
    inject("inj", { Key: { id: "none" } }, "get"),
    E.service("aws3-dynamodb", "get", { operation: "get", table: missing, wires: [["out"]], x: 450, y: 60 }),
    catcher("err"),
    debug("out", "payload"),
    debug("err", "error.code", 150),
    E.service("aws3-dynamodb", "bad", { operation: "get", timeout: "0", y: 250 }), // an imported flow: INVALID_CONFIG
  ]);
  await E.gotoEditor(page, nr);
  await expect(E.statusLabel(page, "bad")).toHaveText("INVALID_CONFIG");
  await E.openDebug(page);
  await E.clickInject(page, "inj");
  await expect(E.statusLabel(page, "get")).toHaveText("ResourceNotFoundException");
  await expect(E.debugMessages(page)).toHaveCount(1);
  await expect(E.debugMessages(page).first()).toContainText("ResourceNotFoundException");
  await frame(page);
  await page.screenshot({ path: `${E.SHOTS}/flows-error-status.png` });

  // Node-RED asks to confirm a deploy with an invalid node: delete it, its status was the check.
  await page.evaluate(() => {
    RED.view.select({ nodes: [RED.nodes.node("bad")] });
    RED.actions.invoke("core:delete-selection");
  });
  await E.openNode(page, "get");
  await E.setField(page, `#${P}-table`, ok);
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  await expect(E.statusLabel(page, "get")).toHaveText(""); // the restart clears the old error status
  await E.clickInject(page, "inj"); // a get of a missing key succeeds with no item
  await expect(E.debugMessages(page)).toHaveCount(2);
  await expect(E.debugMessages(page).last()).toContainText(/Object\s*\{ empty \}/); // the output: an empty result, no error code
  await expect(E.debugMessages(page).last()).not.toContainText("ResourceNotFoundException");
  await expect(E.statusLabel(page, "get")).toHaveText("");
});

test("S2: Query with All pages shows the full count, and a Max pages below the page count fails with PAGE_LIMIT", async ({
  page,
}) => {
  const table = await t.createTable({
    TableName: t.name("flow-pages"),
    KeySchema: [
      { AttributeName: "pk", KeyType: "HASH" },
      { AttributeName: "sk", KeyType: "RANGE" },
    ],
    AttributeDefinitions: [
      { AttributeName: "pk", AttributeType: "S" },
      { AttributeName: "sk", AttributeType: "S" },
    ],
  });
  for (const n of [1, 2, 3, 4, 5]) {
    await t.ddb.send(new PutItemCommand({ TableName: table, Item: { pk: { S: "p" }, sk: { S: `s${n}` } } }));
  }
  // Limit 2 is the page size: five items are three pages.
  const query = {
    KeyConditionExpression: "pk = :p",
    ExpressionAttributeValues: { ":p": "p" },
    ConsistentRead: true,
    Limit: 2,
  };
  await nr.deploy([
    E.TAB,
    cfg(),
    inject("inj", query, "q"),
    E.service("aws3-dynamodb", "q", { operation: "get", wires: [["out"]], x: 450, y: 60 }),
    catcher("err"),
    debug("out", "payload.Count"),
    debug("err", "error.code", 150),
  ]);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "q");
  await E.selectOption(page, `#${P}-operation`, "query");
  await E.setField(page, `#${P}-table`, table);
  await E.setChecked(page, `#${P}-allPages`, true);
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  await E.openDebug(page);
  await E.clickInject(page, "inj");
  await expect(E.debugMessages(page)).toHaveCount(1);
  await expect(E.debugMessages(page).first().locator(".red-ui-debug-msg-type-number")).toHaveText("5"); // all three pages, not the first two items
  await expect(E.statusLabel(page, "q")).toHaveText("");

  await E.openNode(page, "q");
  await E.setField(page, `#${P}-maxPages`, "2");
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  await E.clickInject(page, "inj");
  await expect(E.statusLabel(page, "q")).toHaveText("PAGE_LIMIT");
  await expect(E.debugMessages(page)).toHaveCount(2);
  await expect(E.debugMessages(page).last()).toContainText("PAGE_LIMIT"); // Catch: msg.error.code
  await frame(page);
  await page.screenshot({ path: `${E.SHOTS}/flows-query-pages.png` });
});

// This is a persistence test: the keys typed in the dialogs are stored, are not in the flow file, and are still there
// after a reload, and the deployed flow runs. It does not show which key signed a request: LocalStack accepts any
// key and both keys have the access key ID "test". The runtime test "per-node credentials: the request is signed with
// the key of the node" (test/runtime/core-config.test.js) proves the signer.
test("S6: keys typed in a new config node and in a service node persist (not the signer) and the flow runs", async ({
  page,
}) => {
  test.skip(t.mode === "real", "LocalStack accepts any keys; real AWS needs real keys");
  const secret = t.name("flow-keys");
  await t.createSecret({ Name: secret, SecretString: "s3cret-value" });
  const table = await t.createTable({
    TableName: t.name("flow-keys"),
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
  });
  await t.ddb.send(new PutItemCommand({ TableName: table, Item: { id: { S: "k" }, n: { N: "4242" } } }));
  // No config node yet: both service nodes point at none, the dialogs create it.
  await nr.deploy([
    E.TAB,
    inject("inj1", { SecretId: secret }, "sm"),
    E.service("aws3-secrets-manager", "sm", { aws: "", operation: "getSecretValue", wires: [["out1"]], x: 450, y: 60 }),
    debug("out1", "payload"),
    { ...inject("inj2", { Key: { id: "k" } }, "ddb"), y: 150 },
    E.service("aws3-dynamodb", "ddb", { aws: "", operation: "get", table, wires: [["out2"]], x: 450, y: 150 }),
    debug("out2", "payload.Item.n", 150),
  ]);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "sm");
  await page.locator(`#${P}-btn-aws-add`).click(); // the plus button next to the AWS select
  await expect(page.locator("#node-config-dialog-ok")).toBeVisible();
  await E.setField(page, "#node-config-input-name", "e2e keys");
  await E.setField(page, "#node-config-input-region", t.region);
  await E.setField(page, "#node-config-input-endpoint", t.endpoint ?? "");
  await E.selectOption(page, "#node-config-input-credMode", "keys");
  await E.setField(page, "#node-config-input-accessKeyId", "test");
  await E.setField(page, "#node-config-input-secretAccessKey", "e2e-config-secret");
  await E.closeDialog(page, { config: true });
  await E.closeDialog(page);
  await E.openNode(page, "ddb");
  await E.selectOption(page, `#${P}-aws`, { label: "e2e keys" });
  await E.selectOption(page, `#${P}-credSource`, "keys"); // persistence only: the own keys of the node
  await E.setField(page, `#${P}-accessKeyId`, "test");
  await E.setField(page, `#${P}-secretAccessKey`, "e2e-own-secret");
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  const raw = JSON.stringify(await nr.api("GET", "/flows"));
  for (const secretValue of ["e2e-config-secret", "e2e-own-secret"]) expect(raw).not.toContain(secretValue);

  await E.gotoEditor(page, nr); // a new page load: the editor knows only what the server saved
  await E.openNode(page, "ddb");
  await expect(page.locator(`#${P}-credSource`)).toHaveValue("keys");
  await expect(page.locator(`#${P}-accessKeyId`)).toHaveValue("test");
  await expect(page.locator(`#${P}-secretAccessKey`)).toHaveValue("__PWRD__"); // stored, not the value
  await E.closeDialog(page, { save: false });
  await E.openNode(page, "sm");
  await page.locator(`#${P}-btn-aws-edit`).click(); // the pencil
  await expect(page.locator("#node-config-dialog-ok")).toBeVisible();
  await expect(page.locator("#node-config-input-credMode")).toHaveValue("keys");
  await expect(page.locator("#node-config-input-accessKeyId")).toHaveValue("test");
  await expect(page.locator("#node-config-input-secretAccessKey")).toHaveValue("__PWRD__");
  await E.closeDialog(page, { save: false, config: true });
  await E.closeDialog(page, { save: false });

  await E.openDebug(page);
  await E.clickInject(page, "inj1");
  await E.clickInject(page, "inj2");
  await expect(E.debugMessages(page)).toHaveCount(2);
  await expect(E.debugMessages(page).filter({ hasText: "s3cret-value" })).toHaveCount(1);
  await expect(E.debugMessages(page).filter({ hasText: "4242" })).toHaveCount(1);
  await expect(E.statusLabel(page, "sm")).toHaveText("");
  await expect(E.statusLabel(page, "ddb")).toHaveText("");
  await frame(page);
  await page.screenshot({ path: `${E.SHOTS}/flows-keys-persist.png` });
});

test("S7: an S3 putObject then a getObject from the editor: a Buffer in Debug, and a small Max size fails with TOO_LARGE", async ({
  page,
}) => {
  const bucket = await t.createBucket(t.name("flow-s3"));
  const obj = { bucket, key: "e2e.txt" };
  await nr.deploy([
    E.TAB,
    cfg(),
    // The put reads msg.req; the first get has no msg.payload at all, the second a null one: both are an empty input.
    { ...inject("injPut", {}, "put"), props: [{ p: "req", v: JSON.stringify({ Body: "hello e2e" }), vt: "json" }] },
    E.service("aws3-s3", "put", { operation: "putObject", ...obj, wires: [["putOut"]], x: 450, y: 60 }),
    debug("putOut", "payload.ETag"),
    { ...inject("injGet", {}, "get"), props: [], y: 150 },
    E.service("aws3-s3", "get", { operation: "getObject", ...obj, wires: [["out"]], x: 450, y: 150 }),
    debug("out", "out.res.Body", 150),
    { ...inject("injSmall", null, "small"), y: 240 },
    E.service("aws3-s3", "small", { operation: "getObject", ...obj, wires: [["out"]], x: 450, y: 240 }),
    catcher("err", 330),
    debug("err", "error.code", 330),
  ]);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "put");
  await E.setTyped(page, `#${P}-inProp`, "msg.req"); // Read from, with the msg. prefix that a user can type
  await E.closeDialog(page);
  await E.openNode(page, "get");
  await E.setTyped(page, `#${P}-outProp`, "out.res"); // Write to: msg.out does not exist yet
  await E.closeDialog(page);
  await E.openNode(page, "small");
  await E.setField(page, `#${P}-maxSize`, "5"); // bytes: the object has 9
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);

  await E.openDebug(page);
  await E.clickInject(page, "injPut");
  await expect(E.debugMessages(page)).toHaveCount(1);
  await E.clickInject(page, "injGet");
  await expect(E.debugMessages(page)).toHaveCount(2);
  await expect(E.debugMessages(page).last()).toContainText("msg.out.res.Body : buffer[9]");
  await E.clickInject(page, "injSmall");
  await expect(E.statusLabel(page, "small")).toHaveText("TOO_LARGE");
  await expect(E.debugMessages(page)).toHaveCount(3);
  await expect(E.debugMessages(page).last()).toContainText("TOO_LARGE"); // Catch: msg.error.code
  for (const id of ["put", "get"]) await expect(E.statusLabel(page, id)).toHaveText("");
  await frame(page);
  await page.screenshot({ path: `${E.SHOTS}/flows-s3-put-get.png` });
});

test("S8: with Override off, a message that names another table fails with INVALID_INPUT, as a text payload does; a success clears the status", async ({
  page,
}) => {
  const table = await t.createTable({
    TableName: t.name("flow-lock"),
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
  });
  const other = t.name("flow-lock-other"); // never created: a request would fail with ResourceNotFoundException
  await nr.deploy([
    E.TAB,
    cfg(),
    inject("injOther", { Key: { id: "x" }, TableName: other }, "get"),
    { ...inject("injOk", { Key: { id: "x" } }, "get"), y: 150 },
    { ...inject("injText", "text", "get"), y: 240 },
    E.service("aws3-dynamodb", "get", { operation: "get", wires: [["out"]], x: 450, y: 150 }),
    debug("out", "payload"),
    catcher("err", 330),
    debug("err", "error.code", 330),
  ]);
  await E.gotoEditor(page, nr);
  await E.openNode(page, "get");
  await E.setField(page, `#${P}-table`, table);
  await expect(page.locator(`#${P}-allowOverride`)).not.toBeChecked(); // Override is off by default
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);

  await E.openDebug(page);
  await E.clickInject(page, "injOther");
  await expect(E.statusLabel(page, "get")).toHaveText("INVALID_INPUT");
  await expect(E.debugMessages(page)).toHaveCount(1);
  await expect(E.debugMessages(page).last()).toContainText("INVALID_INPUT"); // Catch: msg.error.code
  await E.clickInject(page, "injOk"); // the table of the node: a get of a missing key succeeds
  await expect(E.debugMessages(page)).toHaveCount(2);
  await expect(E.debugMessages(page).last()).toContainText(/Object\s*\{ empty \}/);
  await expect(E.statusLabel(page, "get")).toHaveText(""); // the success clears the status, with no deploy
  await E.clickInject(page, "injText");
  await expect(E.statusLabel(page, "get")).toHaveText("INVALID_INPUT");
  await expect(E.debugMessages(page)).toHaveCount(3);
  await expect(E.debugMessages(page).last()).toContainText("INVALID_INPUT");
  await frame(page);
  await page.screenshot({ path: `${E.SHOTS}/flows-override-off.png` });
});

// Menu > Import > Examples: pick a shipped example in the tree of the real Import dialog and import it.
async function importExample(page, pkg, example) {
  await page.locator("#red-ui-header-button-sidemenu").click();
  await page.locator("#menu-item-import").click();
  await page.locator('#red-ui-clipboard-dialog-import-tabs a:has-text("Examples")').click();
  const tree = page.locator("#red-ui-clipboard-dialog-import-tab-examples");
  await tree.getByText(`@pauldeng/node-red-contrib-aws-${pkg}`, { exact: true }).click();
  await tree.getByText(example, { exact: true }).click();
  // the example file is fetched, then its tab is added
  await E.onEditorEvent(page, "flows:add", async () => {
    await page.locator("#red-ui-clipboard-dialog-ok").click();
    await expect(page.locator("#red-ui-clipboard-dialog-ok")).toBeHidden();
  });
  await page.evaluate(() => RED.workspaces.show(RED.nodes.getWorkspaceOrder().at(-1))); // open the new tab
  // Node-RED gives the imported nodes new ids: find them by type. Every imported node must be valid in the editor.
  const ids = await page.evaluate(() => {
    const ofType = (type) => RED.nodes.filterNodes({ type }).map((n) => n.id);
    const aws = RED.nodes.filterNodes({}).filter((n) => n.type.startsWith("aws3-") && n.type !== "aws3-config");
    let cfg;
    RED.nodes.eachConfig((n) => n.type === "aws3-config" && (cfg = n.id));
    const invalid = [];
    RED.nodes.eachNode((n) => n.valid || invalid.push(n.id));
    RED.nodes.eachConfig((n) => n.valid || invalid.push(n.id));
    return { cfg, inj: ofType("inject")[0], aws: aws.map((n) => n.id), invalid };
  });
  expect(ids.invalid, "imported nodes the editor marks invalid").toEqual([]);
  await expect(page.locator(".red-ui-flow-node-error:visible")).toHaveCount(0); // no red triangle on the canvas
  // Point the config node at the test target, as the note of the example tells.
  await E.openConfig(page, "aws3-config", ids.cfg);
  await E.setField(page, "#node-config-input-region", t.region);
  await E.setField(page, "#node-config-input-endpoint", t.endpoint ?? "");
  await E.closeDialog(page, { config: true });
  return ids;
}

const exampleTable = (name) =>
  t.createTable({
    TableName: t.name(name),
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
  });

test("S5: the DynamoDB example imports valid from the Examples tab, runs against the test target, and shows its item", async ({
  page,
}) => {
  const table = await exampleTable("flow-example");
  await nr.deploy([{ id: "home", type: "tab", label: "home" }]); // an empty editor: the example brings its own tab
  await E.gotoEditor(page, nr);
  const ids = await importExample(page, "dynamodb", "01-put-and-get");
  for (const id of ids.aws) {
    // the note of the example makes a table "example"; this test uses its own table
    await E.openNode(page, id);
    await E.setField(page, `#${P}-table`, table);
    await E.closeDialog(page);
  }
  await E.deployFromEditor(page, nr); // no confirmation dialog: every node is valid
  await E.openDebug(page);
  await E.clickInject(page, ids.inj);
  await expect(E.debugMessages(page)).toHaveCount(1);
  const handle = E.debugMessages(page).first().locator(".red-ui-debug-msg-object-handle");
  await handle.first().click(); // open payload, then Item
  await handle.nth(1).click();
  await expect(E.debugMessages(page).first()).toContainText('"example"'); // the item: id 42, name example
  await expect(E.debugMessages(page).first()).toContainText('"42"');
  for (const id of ids.aws) await expect(E.statusLabel(page, id)).toHaveText("");
  await frame(page);
  await page.screenshot({ path: `${E.SHOTS}/flows-example-dynamodb.png` });
});

test("S5: the Secrets Manager example imports valid from the Examples tab, creates and reads a secret, and shows only the user", async ({
  page,
}) => {
  const secret = t.name("flow-example-secret"); // the example's own name, example/credentials, is not a name of this run
  await nr.deploy([{ id: "home", type: "tab", label: "home" }]);
  await E.gotoEditor(page, nr);
  const ids = await importExample(page, "secrets-manager", "01-create-and-get-secret");
  await E.openNode(page, ids.inj);
  await expect(page.locator(".node-input-prop-property-value").first()).toBeAttached();
  await E.setTyped(
    page,
    ".node-input-prop-property-value >> nth=0",
    JSON.stringify({ Name: secret, SecretString: '{"user":"example","password":"not-a-real-password"}' }),
  );
  await E.closeDialog(page);
  t.track("secret", secret); // the flow creates it: the run deletes it
  await E.deployFromEditor(page, nr);
  await E.openDebug(page);
  await E.clickInject(page, ids.inj);
  await expect(E.debugMessages(page)).toHaveCount(1);
  await expect(E.debugMessages(page).first()).toContainText("example");
  await expect(E.debugMessages(page).first()).not.toContainText("not-a-real-password");
  for (const id of ids.aws) await expect(E.statusLabel(page, id)).toHaveText("");
  await frame(page);
  await page.screenshot({ path: `${E.SHOTS}/flows-example-secrets-manager.png` });
});

test("S5: the S3 example imports valid from the Examples tab, lists the buckets of the test target, and shows them", async ({
  page,
}) => {
  const bucket = await t.createBucket(t.name("flow-example-bucket")); // the account lists at least one bucket
  await nr.deploy([{ id: "home", type: "tab", label: "home" }]);
  await E.gotoEditor(page, nr);
  const ids = await importExample(page, "s3", "01-list-buckets");
  await E.deployFromEditor(page, nr); // no confirmation dialog: every node is valid
  await E.openDebug(page);
  // The list is in name order and can hold other buckets of the account: check the whole message for this bucket.
  const listed = nr.waitForDebug((m) => JSON.stringify(m).includes(bucket));
  await E.clickInject(page, ids.inj);
  await listed;
  await expect(E.debugMessages(page)).toHaveCount(1);
  const handle = E.debugMessages(page).first().locator(".red-ui-debug-msg-object-handle");
  await handle.first().click(); // open payload
  await handle.nth(1).click(); // open Buckets
  await handle.nth(2).click(); // open the first bucket
  await expect(E.debugMessages(page).first()).toContainText("Name");
  for (const id of ids.aws) await expect(E.statusLabel(page, id)).toHaveText("");
  await frame(page);
  await page.screenshot({ path: `${E.SHOTS}/flows-example-s3.png` });
});
