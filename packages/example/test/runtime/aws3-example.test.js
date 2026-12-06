"use strict";
// aws3-example in a real Node-RED (the test kit starts it as a child process). The client is the local stand-in, so
// no AWS and no LocalStack are needed. One Node-RED for the file, and one deploy for every case but the last.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { checkService, startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");

const root = path.join(__dirname, "../..");
// The example flow is deployed next to the test flow, so a broken example fails here.
const EXAMPLE = require("../../examples/01-echo-and-get.json");
let nr;

const TAB = { id: "tab", type: "tab", label: "test" };
const CONFIG = { id: "cfg", type: "aws3-config", region: "us-east-1", endpoint: "", credMode: "chain" };
// The node for the close test has its own config node: its first client is made when its message starts, and the
// config node logs that at debug level. That log line is the event that tells the test the message is in flight.
const CLOSE_CONFIG = { ...CONFIG, id: "cfg-close" };
// Node-RED takes a node without x and y for a config node: every flow node gets a position.
let row = 0;
const at = () => ({ x: 100, y: 20 + 40 * row++ });
const node = (id, props) => ({
  id,
  type: "aws3-example",
  z: TAB.id,
  aws: CONFIG.id,
  wires: [["ok"]],
  ...at(),
  ...props,
});
const NODES = [
  node("echo", { operation: "echo" }),
  node("echo-slow", { operation: "echo", timeout: 1 }),
  node("get", { operation: "getItem", itemId: "item-01" }),
  node("get-any", { operation: "getItem", itemId: "" }),
  node("get-override", { operation: "getItem", itemId: "item-01", allowOverride: true }),
  node("put", { operation: "putItem", storeId: "store-a" }),
  node("put-none", { operation: "putItem", storeId: "" }),
  node("put-override", { operation: "putItem", storeId: "store-a", allowOverride: true }),
  node("list", { operation: "listItems" }),
  node("list-off", { operation: "listItems", allPages: false, maxPages: "abc" }),
  node("list-all", { operation: "listItems", allPages: true }),
  node("list-short", { operation: "listItems", allPages: true, maxPages: "2" }),
  node("list-bad", { operation: "listItems", allPages: true, maxPages: "abc" }),
  node("list-string", { operation: "listItems", allPages: "true" }),
  node("close-me", { operation: "echo", aws: CLOSE_CONFIG.id }),
];
// One inject for each case: the topic names the case, and every message (result or error) keeps it.
const CASES = {
  echo: ["echo", { Message: "hello" }],
  get: ["get", {}],
  getOther: ["get", { ItemId: "item-02" }],
  getOverride: ["get-override", { ItemId: "item-02" }],
  getAny: ["get-any", { ItemId: "item-07" }],
  notObject: ["echo", [1, 2]],
  missing: ["get-any", { ItemId: "no-such-item" }],
  put: ["put", { Item: { ItemId: "a" } }],
  putOther: ["put", { StoreId: "store-b", Item: { ItemId: "a" } }],
  putSame: ["put", { StoreId: "store-a", Item: { ItemId: "b" } }],
  putNone: ["put-none", { StoreId: "store-b", Item: { ItemId: "a" } }],
  putOverride: ["put-override", { Item: { ItemId: "a" } }],
  list: ["list", {}],
  listOff: ["list-off", {}],
  listAll: ["list-all", {}],
  listShort: ["list-short", {}],
  listBad: ["list-bad", {}],
  listString: ["list-string", {}],
  slow: ["echo-slow", { DelayMs: 5000 }],
  close: ["close-me", { DelayMs: 30_000 }],
};
const injects = Object.entries(CASES).map(([topic, [target, payload]]) => ({
  id: `in-${topic}`,
  type: "inject",
  z: TAB.id,
  topic,
  payload: JSON.stringify(payload),
  payloadType: "json",
  wires: [[target]],
  ...at(),
}));
const FLOW = [
  TAB,
  CONFIG,
  CLOSE_CONFIG,
  ...NODES,
  ...injects,
  { id: "ok", type: "debug", z: TAB.id, active: true, complete: "true", wires: [], ...at() },
  { id: "catch", type: "catch", z: TAB.id, scope: null, wires: [["err"]], ...at() },
  { id: "err", type: "debug", z: TAB.id, active: true, complete: "true", wires: [], ...at() },
];

before(async () => {
  nr = await startNodeRed({
    packageDir: root,
    settings: { logging: { console: { level: "debug", metrics: false, audit: false } } },
  });
  // A node with a bad config shows its latched error when it starts: wait for each one before the deploy.
  const latched = ["list-bad", "list-string", "put-none", "put-override"].map((id) =>
    nr.waitForStatus(id, (s) => s.text === "INVALID_CONFIG"),
  );
  await nr.deploy([...FLOW, ...EXAMPLE]);
  await Promise.all(latched);
});
after(() => nr?.stop());

// Inject one case and return the message that reaches a debug node: "ok" (the result) or "err" (from Catch).
async function run(topic) {
  const seen = nr.waitForDebug((d) => d.msg?.topic === topic); // before the inject: a waiter sees only later messages
  await nr.inject(`in-${topic}`);
  const d = await seen;
  return { from: d.id, msg: d.msg };
}
const failsWith = async (topic, code) => {
  const { from, msg } = await run(topic);
  assert.equal(from, "err", `${topic} goes to Catch`);
  assert.equal(msg.error.code, code);
  return msg;
};

test("the editor part and the runtime part agree", () => {
  const { type, spec } = checkService({
    nodeFile: path.join(root, "nodes/aws3-example.js"),
    htmlFile: path.join(root, "nodes/aws3-example.html"),
  });
  assert.equal(type, "aws3-example");
  assert.deepEqual(Object.keys(spec.operations), ["echo", "getItem", "putItem", "listItems"]);
});

test("echo returns the message without $metadata", async () => {
  const { from, msg } = await run("echo");
  assert.equal(from, "ok");
  assert.deepEqual(msg.payload, { Message: "hello" });
});

test("getItem fills ItemId from the node and normalizes the Set of Tags", async () => {
  const { from, msg } = await run("get");
  assert.equal(from, "ok");
  assert.deepEqual(msg.payload, { Item: { ItemId: "item-01", Name: "Item 01", Tags: ["even"] } });
});

test("getItem with an empty Item field takes ItemId from the message", async () => {
  const { msg } = await run("getAny");
  assert.equal(msg.payload.Item.ItemId, "item-07");
});

test("the resource lock: another ItemId than the node fails with INVALID_INPUT", async () => {
  await failsWith("getOther", "INVALID_INPUT");
});

test("the resource lock with Override on: the same other ItemId passes", async () => {
  const { from, msg } = await run("getOverride");
  assert.equal(from, "ok");
  assert.equal(msg.payload.Item.ItemId, "item-02");
});

test("input that is not a plain object (an array) fails with INVALID_INPUT", async () => {
  await failsWith("notObject", "INVALID_INPUT");
});

test("an SDK-shaped error reaches Catch with its name as msg.error.code", async () => {
  await failsWith("missing", "ItemNotFoundException");
});

test("putItem writes to the store of the node and gives the store back", async () => {
  const { from, msg } = await run("put");
  assert.equal(from, "ok");
  // Count is the number of items in the store: the stand-in client keeps them, so a retry can make it larger.
  assert.equal(msg.payload.StoreId, "store-a");
  assert.equal(msg.payload.ItemId, "a");
  assert.ok(msg.payload.Count >= 1);
  assert.equal((await run("putSame")).msg.payload.StoreId, "store-a");
});

test("the destination lock: another StoreId than the node fails with INVALID_INPUT, with no way around it", async () => {
  await failsWith("putOther", "INVALID_INPUT");
});

test("a putItem node without Store, or with Override on, is latched: INVALID_CONFIG", async () => {
  // Without the property, a message could choose the store. With Override on, it could too.
  assert.match((await failsWith("putNone", "INVALID_CONFIG")).error.message, /Store is required/);
  assert.match((await failsWith("putOverride", "INVALID_CONFIG")).error.message, /Override is not allowed/);
});

test("listItems with All pages off (or absent) reads one page and gives its NextToken", async () => {
  for (const topic of ["list", "listOff"]) {
    const { from, msg } = await run(topic);
    assert.equal(from, "ok", topic);
    assert.equal(msg.payload.Items.length, 10);
    assert.equal(msg.payload.NextToken, "10");
  }
});

test("listItems with All pages on reads every page", async () => {
  const { from, msg } = await run("listAll");
  assert.equal(from, "ok");
  assert.equal(msg.payload.Count, 25);
  assert.equal(msg.payload.Items.length, 25);
  assert.equal(msg.payload.Items.at(-1).ItemId, "item-25");
});

test("listItems with All pages on stops at Max pages with PAGE_LIMIT", async () => {
  await failsWith("listShort", "PAGE_LIMIT");
});

test("a bad Max pages with All pages on is latched at startup: INVALID_CONFIG", async () => {
  const msg = await failsWith("listBad", "INVALID_CONFIG");
  assert.match(msg.error.message, /maxPages must be an integer from 1 to 100/);
});

test("All pages that is not true, false, or absent is latched at startup: INVALID_CONFIG", async () => {
  const msg = await failsWith("listString", "INVALID_CONFIG");
  assert.match(msg.error.message, /allPages must be true or false/);
});

test("a call that is slower than the timeout fails with TIMEOUT", async () => {
  await failsWith("slow", "TIMEOUT");
});

test("the example flow: echo, get, and a missing item that reaches Catch", async () => {
  const shown = async (inject, debug) => {
    const seen = nr.waitForDebug((d) => d.id === debug);
    await nr.inject(inject);
    return (await seen).msg;
  };
  assert.deepEqual(await shown("ex-inject-echo", "ex-debug"), { Message: "hello" });
  assert.equal((await shown("ex-inject-get", "ex-debug")).Item.ItemId, "item-01");
  assert.equal((await shown("ex-inject-missing", "ex-debug-error")).code, "ItemNotFoundException");
});

// Last: the deploy removes the node in flight.
test("a close aborts the message in flight without Catch", async () => {
  const inFlight = nr.waitForLog(/\[aws3-config:cfg-close\] AWS client created/);
  await nr.inject("in-close");
  await inFlight;
  const from = nr.lines.length;
  const destroyed = nr.waitForLog(/\[aws3-config:cfg-close\] AWS client destroyed/);
  // A "nodes" deploy that removes only the node in flight (and its config node and inject): Catch stays running.
  const gone = new Set(["close-me", CLOSE_CONFIG.id, "in-close"]);
  await nr.deploy(
    [...FLOW, ...EXAMPLE].filter((n) => !gone.has(n.id)),
    "nodes",
  );
  await destroyed;
  // A later message through the same Catch and debug nodes: once it arrives, an earlier Catch message would have too.
  await run("echo");
  // done(err) would log an error line for the node and send the message to Catch. Neither happened.
  assert.deepEqual(
    nr.lines.slice(from).filter((l) => /\[error\]/.test(l)),
    [],
  );
  assert.deepEqual(
    nr.debugLog.filter((d) => d.msg?.topic === "close"),
    [],
  );
});
