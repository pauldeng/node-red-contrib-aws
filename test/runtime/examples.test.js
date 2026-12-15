"use strict";
// Every packages/*/examples/*.json deploys into real Node-RED against the AWS test target and produces its documented output.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { readdirSync, existsSync } = require("node:fs");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { PutItemCommand } = require("@aws-sdk/client-dynamodb");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { startTarget, skipReason } = require("../helpers/aws-target");

const packages = path.join(__dirname, "..", "..", "packages");
const stack = new AsyncDisposableStack();
let t, nr;
before(async () => {
  t = await startTarget();
  stack.defer(t.stop);
  if (t.mode === "none") return;
  nr = await startNodeRed({ env: t.childEnv });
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
// `tableName` (optional): the harness creates a DynamoDB table with this name (made unique per run) first. Its key is
// the string partition key `id`, or `keys`: [[name, "S" | "N"], ...] (partition key, then an optional sort key).
// `seed` (optional): items that the harness puts first, which the output must not show (proves the query or filter).
// `secretName` (optional): the example creates a secret with this name; the harness makes it unique per run and cleans up.
// `output` (optional, default "payload"): the property that the output Debug node shows.
// `check(value)`: asserts that property, which is what the output Debug node shows.
// `deployOnly`: the example has no inject (only a configuration node and a comment): it must deploy.
const expected = {
  "core/examples/01-aws-config.json": { deployOnly: true },
  "dynamodb/examples/01-put-and-get.json": {
    tableName: "example",
    check: (payload) => assert.deepEqual(payload.Item, { id: "42", name: "example" }),
  },
  "dynamodb/examples/02-update-item.json": {
    tableName: "example",
    check: (payload) => assert.deepEqual(payload.Attributes, { id: "42", name: "updated", count: 2 }),
  },
  "dynamodb/examples/03-query.json": {
    tableName: "readings",
    keys: [
      ["deviceId", "S"],
      ["ts", "N"],
    ],
    seed: [{ deviceId: { S: "sensor-1" }, ts: { N: "1699999999" }, temp: { N: "20" } }], // before the range
    check: (payload) => {
      assert.deepEqual(payload.Items, [{ deviceId: "sensor-1", ts: 1700000000, temp: 21.5 }]);
      assert.equal(payload.Count, 1);
    },
  },
  "dynamodb/examples/04-scan.json": {
    tableName: "example",
    seed: [{ id: { S: "7" }, name: { S: "other" } }], // the filter drops it
    check: (payload) => assert.deepEqual(payload.Items, [{ id: "42", name: "example" }]),
  },
  // The template: its first inject is Echo (its own runtime test covers the other injects).
  "example/examples/01-echo-and-get.json": {
    check: (payload) => assert.deepEqual(payload, { Message: "hello" }),
  },
  "secrets-manager/examples/01-create-and-get-secret.json": {
    secretName: "example/credentials",
    output: "payload.user", // the Debug node shows only the user name, never the password
    check: (user) => assert.equal(user, "example"),
  },
  "s3/examples/01-list-buckets.json": {
    check: (payload) => assert.ok(Array.isArray(payload.Buckets)),
  },
};

const rel = (file) => path.relative(packages, file).split(path.sep).join("/");

test("the discovered examples are exactly the expected ones (a deleted or an unlisted example fails)", () => {
  assert.deepEqual(examples.map(rel).sort(), Object.keys(expected).sort());
});

for (const file of examples) {
  test(rel(file), { skip: skipReason() }, async () => {
    const want = expected[rel(file)];
    assert.ok(want, "add the documented output of this example to `expected`");
    const flows = JSON.parse(await readFile(file, "utf8"));
    for (const n of flows) {
      if (n.type === "aws3-config") Object.assign(n, { endpoint: t.endpoint ?? "", region: t.region });
    }
    if (want.tableName) {
      const keys = want.keys ?? [["id", "S"]];
      const table = await t.createTable({
        TableName: t.name(`${path.basename(file, ".json")}-${want.tableName}`), // one table for each example file
        KeySchema: keys.map(([AttributeName], i) => ({ AttributeName, KeyType: i === 0 ? "HASH" : "RANGE" })),
        AttributeDefinitions: keys.map(([AttributeName, AttributeType]) => ({ AttributeName, AttributeType })),
      });
      for (const Item of want.seed ?? []) await t.ddb.send(new PutItemCommand({ TableName: table, Item }));
      const nodes = flows.filter((n) => n.table === want.tableName);
      assert.ok(nodes.length > 0, `no node uses table ${want.tableName}`);
      for (const n of nodes) n.table = table;
    }
    if (want.secretName) {
      const secret = t.name(want.secretName);
      t.track("secret", secret); // created by the example flow
      const nodes = flows.filter((n) => typeof n.payload === "string" && n.payload.includes(want.secretName));
      assert.ok(nodes.length > 0, `no payload contains ${want.secretName}`);
      for (const n of nodes) n.payload = n.payload.replaceAll(want.secretName, secret);
    }

    await nr.deploy(flows);
    if (want.deployOnly) return assert.ok(!flows.some((n) => n.type === "inject"));
    // The examples have no Catch node: a failed node sends its error to the Debug sidebar with its own id.
    const watched = flows.filter((n) => n.type === "debug" || n.type.startsWith("aws3-")).map((n) => n.id);
    const seen = nr.waitForDebug((d) => watched.includes(d.id)); // the output Debug or a node error, whichever comes first
    await nr.inject(flows.find((n) => n.type === "inject").id);
    const out = await seen;
    const output = flows.find((n) => n.id === out.id);
    assert.equal(output.type, "debug", `${out.id} failed: ${JSON.stringify(out.msg)}`);
    assert.equal(output.complete, want.output ?? "payload");
    want.check(out.msg); // with complete: "<property>", the Debug message is that property
  });
}
