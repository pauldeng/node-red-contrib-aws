"use strict";
// T3f: a { run } operation through real Node-RED and moto (fixture node aws3-test-service).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { DynamoDBClient, CreateTableCommand } = require("@aws-sdk/client-dynamodb");
const { startNodeRed } = require("../helpers/node-red");
const { startMoto } = require("../helpers/moto");

const stack = new AsyncDisposableStack();
let nr, moto;

before(async () => {
  moto = await startMoto();
  stack.defer(moto.stop);
  const admin = new DynamoDBClient({
    region: "us-east-1",
    endpoint: moto.endpoint,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  });
  try {
    await admin.send(
      new CreateTableCommand({
        TableName: "runTable",
        KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
        AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
        BillingMode: "PAY_PER_REQUEST",
      }),
    );
  } finally {
    admin.destroy();
  }
  nr = await startNodeRed({ settings: { nodesDir: [path.join(__dirname, "fixtures")] } });
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

test("run operation: client.send with the per-message signal reaches moto; result is the payload as-is", async () => {
  await nr.deploy([
    { id: "tab1", type: "tab", label: "t" },
    {
      id: "runCfg",
      type: "aws3-config",
      region: "us-east-1",
      endpoint: moto.endpoint,
      credMode: "keys",
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    },
    { id: "runInj", type: "inject", z: "tab1", payload: '{"Limit":5}', payloadType: "json", wires: [["runSvc"]] },
    { id: "runSvc", type: "aws3-test-service", z: "tab1", aws: "runCfg", operation: "runTables", wires: [["runDbg"]] },
    { id: "runDbg", type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
  ]);
  const seen = nr.waitForDebug((d) => d.id === "runDbg");
  await nr.inject("runInj");
  // normalize() would remove $metadata, so its presence proves core did not touch what run returned.
  const { msg } = await seen;
  assert.deepEqual(msg.tables, ["runTable"]);
  assert.equal(msg.$metadata?.httpStatusCode, 200);
});
