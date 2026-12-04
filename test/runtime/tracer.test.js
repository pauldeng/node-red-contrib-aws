"use strict";
// T3a tracer: Inject → aws3-dynamodb put → get → Debug, through real Node-RED and moto.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { DynamoDBClient, CreateTableCommand } = require("@aws-sdk/client-dynamodb");
const { startNodeRed } = require("../helpers/node-red");
const { startMoto } = require("../helpers/moto");

const stack = new AsyncDisposableStack();
let nr, moto;
before(async () => {
  moto = await startMoto();
  stack.defer(moto.stop);
  nr = await startNodeRed({ env: { AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test" } });
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

test("put then get returns the item", async () => {
  const admin = new DynamoDBClient({
    region: "us-east-1",
    endpoint: moto.endpoint,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  });
  try {
    await admin.send(
      new CreateTableCommand({
        TableName: "t1",
        KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
        AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
        BillingMode: "PAY_PER_REQUEST",
      }),
    );
  } finally {
    admin.destroy();
  }

  const item = { id: "a", n: 7, tags: ["x", "y"] };
  await nr.deploy([
    { id: "tab1", type: "tab", label: "t" },
    { id: "cfg1", type: "aws3-config", region: "us-east-1", endpoint: moto.endpoint },
    {
      id: "inj1",
      type: "inject",
      z: "tab1",
      payload: JSON.stringify({ Item: item }),
      payloadType: "json",
      wires: [["put1"]],
    },
    { id: "put1", type: "aws3-dynamodb", z: "tab1", aws: "cfg1", operation: "put", table: "t1", wires: [["fn1"]] },
    {
      id: "fn1",
      type: "change",
      z: "tab1",
      rules: [{ t: "set", p: "payload", pt: "msg", to: '{"Key":{"id":"a"}}', tot: "json" }],
      wires: [["get1"]],
    },
    { id: "get1", type: "aws3-dynamodb", z: "tab1", aws: "cfg1", operation: "get", table: "t1", wires: [["dbg1"]] },
    { id: "dbg1", type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
  ]);
  const seen = nr.waitForDebug((d) => d.id === "dbg1");
  await nr.inject("inj1");
  assert.deepEqual((await seen).msg.Item, item);
});
