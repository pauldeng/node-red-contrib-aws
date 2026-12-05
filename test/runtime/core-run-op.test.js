"use strict";
// T3f: a { run } operation through real Node-RED and the AWS test target (fixture node aws3-test-service).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { startTarget, skipReason } = require("../helpers/aws-target");

const stack = new AsyncDisposableStack();
let t, nr, table;

before(async () => {
  t = await startTarget();
  stack.defer(t.stop);
  if (t.mode === "none") return;
  table = await t.createTable({
    TableName: t.name("run"),
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
  });
  nr = await startNodeRed({ settings: { nodesDir: [path.join(__dirname, "fixtures")] }, env: t.childEnv });
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

test(
  "run operation: client.send with the per-message signal reaches AWS; result is the payload as-is",
  { skip: skipReason() },
  async () => {
    await nr.deploy([
      { id: "tab1", type: "tab", label: "t" },
      { id: "runCfg", type: "aws3-config", region: t.region, endpoint: t.endpoint ?? "" },
      {
        id: "runInj",
        type: "inject",
        z: "tab1",
        payload: JSON.stringify({ TableName: table }),
        payloadType: "json",
        wires: [["runSvc"]],
      },
      {
        id: "runSvc",
        type: "aws3-test-service",
        z: "tab1",
        aws: "runCfg",
        operation: "runDescribe",
        wires: [["runDbg"]],
      },
      { id: "runDbg", type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
    ]);
    const seen = nr.waitForDebug((d) => d.id === "runDbg");
    await nr.inject("runInj");
    // normalize() would remove $metadata, so its presence proves core did not touch what run returned.
    const { msg } = await seen;
    assert.equal(msg.table, table);
    assert.equal(msg.$metadata?.httpStatusCode, 200);
  },
);
