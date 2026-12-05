"use strict";
/* global RED, $ -- runs in the browser, inside page.evaluate */
// The editor to the runtime and back, against LocalStack (or real AWS): fill the dialogs, Deploy from the editor,
// click Inject, read the Debug sidebar and the node status on the canvas. Needs the AWS target; skips without it.
const { test, expect, useNodeRed } = require("./fixtures");
const E = require("./editor");
const { startTarget } = require("../helpers/aws-target");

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
  await page.selectOption(`#${P}-operation`, "put");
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
  await page.addStyleTag({ content: "#red-ui-notifications { visibility: hidden }" }); // toasts hide the canvas; Node-RED removes them itself
  await page.evaluate(() => $("#red-ui-workspace-chart").scrollTop(0).scrollLeft(0)); // the whole flow is in view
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
  await page.setChecked(`#${P}-parseJson`, true);
  await E.closeDialog(page);
  await E.deployFromEditor(page, nr);
  await E.clickInject(page, "inj");
  await expect(E.debugMessages(page)).toHaveCount(3);
  await expect(E.debugMessages(page).last()).toContainText(/Object\s*\{ a: 1 \}/); // the parsed object, not text
  await expect(E.statusLabel(page, "get")).toHaveText("");
  await page.addStyleTag({ content: "#red-ui-notifications { visibility: hidden }" }); // toasts hide the canvas; Node-RED removes them itself
  await page.evaluate(() => $("#red-ui-workspace-chart").scrollTop(0).scrollLeft(0)); // the whole flow is in view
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
    { id: "catch", type: "catch", z: E.TAB.id, scope: null, x: 450, y: 150, wires: [["err"]] },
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
  await page.addStyleTag({ content: "#red-ui-notifications { visibility: hidden }" }); // toasts hide the canvas; Node-RED removes them itself
  await page.evaluate(() => $("#red-ui-workspace-chart").scrollTop(0).scrollLeft(0)); // the whole flow is in view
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
