"use strict";
// T3a tracer: Inject → aws3-dynamodb put → get → Debug, through real Node-RED and the AWS test target.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { startTarget, skipReason } = require("../helpers/aws-target");

const stack = new AsyncDisposableStack();
let t, nr, table;
before(async () => {
  t = await startTarget();
  stack.defer(t.stop);
  if (t.mode === "none") return;
  table = await t.createTable({
    TableName: t.name("tracer"),
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
  });
  nr = await startNodeRed({ env: t.childEnv });
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

test("put then get returns the item", { skip: skipReason() }, async () => {
  const item = { id: "a", n: 7, tags: ["x", "y"] };
  await nr.deploy([
    { id: "tab1", type: "tab", label: "t" },
    { id: "cfg1", type: "aws3-config", region: t.region, endpoint: t.endpoint ?? "" },
    {
      id: "inj1",
      type: "inject",
      z: "tab1",
      payload: JSON.stringify({ Item: item }),
      payloadType: "json",
      wires: [["put1"]],
    },
    { id: "put1", type: "aws3-dynamodb", z: "tab1", aws: "cfg1", operation: "put", table, wires: [["fn1"]] },
    {
      id: "fn1",
      type: "change",
      z: "tab1",
      rules: [{ t: "set", p: "payload", pt: "msg", to: '{"Key":{"id":"a"},"ConsistentRead":true}', tot: "json" }],
      wires: [["get1"]],
    },
    { id: "get1", type: "aws3-dynamodb", z: "tab1", aws: "cfg1", operation: "get", table, wires: [["dbg1"]] },
    { id: "dbg1", type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
  ]);
  const seen = nr.waitForDebug((d) => d.id === "dbg1");
  await nr.inject("inj1");
  assert.deepEqual((await seen).msg.Item, item);
});
