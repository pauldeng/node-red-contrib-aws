"use strict";
// T3c: input, output, error and status contract through real Node-RED and the AWS test target.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { startTarget, skipReason } = require("../helpers/aws-target");

const stack = new AsyncDisposableStack();
let t, nr, table, missing;
before(async () => {
  t = await startTarget();
  stack.defer(t.stop);
  if (t.mode === "none") return;
  table = await t.createTable({
    TableName: t.name("io"),
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
  });
  missing = t.name("missing"); // never created
  nr = await startNodeRed({ env: t.childEnv });
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

const tab = { id: "tab1", type: "tab", label: "t" };
const cfg = () => ({ id: "cfg1", type: "aws3-config", region: t.region, endpoint: t.endpoint ?? "" });
const svc = (id, operation, wires, extra = {}) => ({
  id,
  type: "aws3-dynamodb",
  z: "tab1",
  aws: "cfg1",
  operation,
  table,
  ...extra,
  wires: [wires],
});
const fn = (id, func, wires) => ({ id, type: "function", z: "tab1", func, outputs: 1, wires: [wires] });
const dbg = (id) => ({ id, type: "debug", z: "tab1", active: true, complete: "true", wires: [] });
const inj = (id, wires) => ({ id, type: "inject", z: "tab1", payload: "", payloadType: "date", wires: [wires] });

test("Function-node payload (other vm realm) is accepted: put then get", { skip: skipReason() }, async () => {
  await nr.deploy([
    tab,
    cfg(),
    inj("i1", ["f1"]),
    // Object, array and Set are all created inside the Function sandbox; the Buffer is Node's.
    fn(
      "f1",
      'msg.payload = { Item: { id: "fn", tags: ["x"], s: new Set(["a", "b"]), b: Buffer.from("hi") } };\nreturn msg;',
      ["put1"],
    ),
    svc("put1", "put", ["f2"]),
    fn("f2", 'msg.payload = { Key: { id: "fn" }, ConsistentRead: true };\nreturn msg;', ["get1"]),
    svc("get1", "get", ["d1"]),
    dbg("d1"),
  ]);
  const seen = nr.waitForDebug((d) => d.id === "d1");
  await nr.inject("i1");
  const { Item, $metadata } = (await seen).msg.payload;
  assert.equal($metadata, undefined);
  assert.equal(Item.id, "fn");
  assert.deepEqual(Item.tags, ["x"]);
  assert.deepEqual(Item.s.sort(), ["a", "b"]);
  // Debug encodes a Buffer as { type: "Buffer", data }; a plain Uint8Array would be an object with numeric keys.
  assert.equal(Item.b.type, "Buffer");
  assert.deepEqual(Item.b.data, [...Buffer.from("hi")]);
});

test("INVALID_INPUT reaches Catch with the original msg", { skip: skipReason() }, async () => {
  await nr.deploy([
    tab,
    cfg(),
    inj("i2", ["f3"]),
    fn("f3", 'msg.payload = [1, 2];\nmsg.keep = "me";\nreturn msg;', ["get2"]),
    svc("get2", "get", []),
    { id: "c1", type: "catch", z: "tab1", scope: null, wires: [["d2"]] },
    dbg("d2"),
  ]);
  const seen = nr.waitForDebug((d) => d.id === "d2");
  await nr.inject("i2");
  const { msg } = await seen;
  assert.equal(msg.error.code, "INVALID_INPUT");
  assert.equal(msg.error.source.id, "get2");
  assert.deepEqual(msg.payload, [1, 2]);
  assert.equal(msg.keep, "me");
});

test(
  "Catch gets msg.error.code and msg.error.cause.$metadata (missing table); status set, then cleared",
  { skip: skipReason() },
  async () => {
    const key = (id, name) =>
      `msg.payload = { Key: { id: "a" }, TableName: "${name}", ConsistentRead: true };\nreturn msg;`;
    await nr.deploy([
      tab,
      cfg(),
      inj("i3", ["f4"]),
      inj("i4", ["f5"]),
      fn("f4", key("a", missing), ["get3"]),
      fn("f5", key("a", table), ["get3"]),
      svc("get3", "get", ["d3"], { table: "" }),
      { id: "c2", type: "catch", z: "tab1", scope: null, wires: [["chg1"]] },
      {
        id: "chg1",
        type: "change",
        z: "tab1",
        rules: [
          { t: "set", p: "code", pt: "msg", to: "error.code", tot: "msg" },
          { t: "set", p: "http", pt: "msg", to: "error.cause.$metadata.httpStatusCode", tot: "msg" },
          { t: "set", p: "causeName", pt: "msg", to: "error.cause.name", tot: "msg" },
        ],
        wires: [["d3e"]],
      },
      dbg("d3e"),
      dbg("d3"),
    ]);
    const failed = nr.waitForStatus("get3", (s) => s.text === "ResourceNotFoundException");
    const caught = nr.waitForDebug((d) => d.id === "d3e");
    await nr.inject("i3");
    const { msg } = await caught;
    assert.deepEqual(
      [msg.code, msg.http, msg.causeName],
      ["ResourceNotFoundException", 400, "ResourceNotFoundException"],
    );
    assert.equal(msg.payload.TableName, missing);
    assert.deepEqual(await failed, { fill: "red", shape: "ring", text: "ResourceNotFoundException" });

    const cleared = nr.waitForStatus("get3", (s) => !s.text);
    const ok = nr.waitForDebug((d) => d.id === "d3");
    await nr.inject("i4");
    await ok;
    await cleared;
  },
);
