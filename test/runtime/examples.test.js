"use strict";
// Every packages/*/examples/*.json deploys into real Node-RED against moto and produces its documented output.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { readdirSync, existsSync } = require("node:fs");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { DynamoDBClient, CreateTableCommand } = require("@aws-sdk/client-dynamodb");
const { startNodeRed } = require("../helpers/node-red");
const { startMoto } = require("../helpers/moto");

const packages = path.join(__dirname, "..", "..", "packages");
const stack = new AsyncDisposableStack();
let nr, moto;
before(async () => {
  moto = await startMoto();
  stack.defer(moto.stop);
  nr = await startNodeRed({ env: { AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test" } });
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

const examples = [];
for (const pkg of readdirSync(packages)) {
  const dir = path.join(packages, pkg, "examples");
  if (!existsSync(dir)) continue;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".json"))) examples.push(path.join(dir, file));
}

test("examples exist", () => assert.ok(examples.length > 0));

// The documented output of each example, keyed by file name.
const expected = {
  "01-put-and-get.json": { tableName: "example", item: { id: "42", name: "example" } },
};

for (const file of examples) {
  test(path.basename(file), async () => {
    const want = expected[path.basename(file)];
    assert.ok(want, "add the documented output of this example to `expected`");
    const flows = JSON.parse(await readFile(file, "utf8"));
    for (const n of flows) if (n.type === "aws3-config") n.endpoint = moto.endpoint;

    const admin = new DynamoDBClient({
      region: "us-east-1",
      endpoint: moto.endpoint,
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    });
    try {
      await admin.send(
        new CreateTableCommand({
          TableName: want.tableName,
          KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
          AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
          BillingMode: "PAY_PER_REQUEST",
        }),
      );
    } finally {
      admin.destroy();
    }

    await nr.deploy(flows);
    const debugs = flows.filter((n) => n.type === "debug").map((n) => n.id);
    const seen = nr.waitForDebug((d) => debugs.includes(d.id)); // the output Debug or the Catch Debug, whichever fires first
    await nr.inject(flows.find((n) => n.type === "inject").id);
    const out = await seen;
    const output = flows.find((n) => n.id === out.id);
    assert.equal(output.complete, "payload", `Catch fired: ${JSON.stringify(out.msg)}`);
    assert.deepEqual(out.msg.Item, want.item);
  });
}
