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

// What each example needs and what its output Debug node must show, keyed by the path relative to packages/.
// `tableName` (optional): the harness creates this DynamoDB table first.
// `check(payload)`: asserts `msg.payload`, which is what the output Debug node shows.
const expected = {
  "dynamodb/examples/01-put-and-get.json": {
    tableName: "example",
    check: (payload) => assert.deepEqual(payload.Item, { id: "42", name: "example" }),
  },
  "secrets-manager/examples/01-create-and-get-secret.json": {
    check: (payload) => assert.deepEqual(payload, { user: "example", password: "not-a-real-password" }),
  },
};

const rel = (file) => path.relative(packages, file).split(path.sep).join("/");

test("the discovered examples are exactly the expected ones (a deleted or an unlisted example fails)", () => {
  assert.deepEqual(examples.map(rel).sort(), Object.keys(expected).sort());
});

for (const file of examples) {
  test(rel(file), async () => {
    const want = expected[rel(file)];
    assert.ok(want, "add the documented output of this example to `expected`");
    const flows = JSON.parse(await readFile(file, "utf8"));
    for (const n of flows) if (n.type === "aws3-config") n.endpoint = moto.endpoint;

    if (want.tableName) {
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
    }

    await nr.deploy(flows);
    const debugs = flows.filter((n) => n.type === "debug").map((n) => n.id);
    const seen = nr.waitForDebug((d) => debugs.includes(d.id)); // the output Debug or the Catch Debug, whichever fires first
    await nr.inject(flows.find((n) => n.type === "inject").id);
    const out = await seen;
    const output = flows.find((n) => n.id === out.id);
    assert.equal(output.complete, "payload", `Catch fired: ${JSON.stringify(out.msg)}`);
    want.check(out.msg); // with complete: "payload", the Debug message is msg.payload
  });
}
