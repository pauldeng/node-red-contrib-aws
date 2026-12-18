"use strict";
// The aws3-s3 operations through real Node-RED and the AWS test target. One Node-RED for the file, one deploy for the
// operations. The blackhole tests (TIMEOUT, close during a call) need no AWS: they also run in `none` mode.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const { once } = require("node:events");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { startTarget, skipReason } = require("../helpers/aws-target");

const stack = new AsyncDisposableStack();
let t, nr, hole;
const portable = { skip: skipReason() };
const holeOnly = { skip: skipReason({ aws: false, localOnly: "a blackhole endpoint is a fake" }) };

const TAB = "tab";
const node = (id, props) => ({ id, type: "aws3-s3", z: TAB, aws: "cfg", wires: [["isbuf"]], ...props });
const dbg = (id) => ({ id, type: "debug", z: TAB, active: true, complete: "true", wires: [] });
// One inject for each case. The topic names the case and every message, result or error, keeps it.
const inject = (topic, target, payload) => ({
  id: `in-${topic}`,
  type: "inject",
  z: TAB,
  topic,
  payload: JSON.stringify(payload),
  payloadType: "json",
  wires: [[target]],
});

before(async () => {
  t = await startTarget();
  stack.defer(t.stop);
  const server = net.createServer((sock) => {
    sock.on("error", () => {});
    sock.resume(); // accepts and never answers
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  hole = { server, endpoint: `http://127.0.0.1:${server.address().port}`, sockets: new Set() };
  server.on("connection", (sock) => hole.sockets.add(sock));
  stack.defer(async () => {
    for (const s of hole.sockets) s.destroy();
    server.close();
    await once(server, "close");
  });
  nr = await startNodeRed({ env: t.childEnv });
  stack.defer(nr.stop);
  if (t.mode === "none") return;

  const B = await t.createBucket(t.name("b")); // holds the objects
  const E = await t.createBucket(t.name("e")); // stays empty
  const M = t.name("m"); // created by the node
  t.track("bucket", M);
  const OTHER = t.name("other");
  t.track("bucket", OTHER); // only a broken lock creates it: then the cleanup removes it
  const conf = t.region === "us-east-1" ? {} : { CreateBucketConfiguration: { LocationConstraint: t.region } };
  const cases = {
    list: ["list", {}],
    create: ["create", conf],
    createOther: ["create", { Bucket: OTHER }],
    put: ["put", { Body: "hello world" }],
    putOtherKey: ["put", { Key: "b.txt", Body: "x" }],
    putOtherBucket: ["put", { Bucket: E, Body: "x" }],
    putAny: ["put-any", { Key: "b.txt", Body: "second" }],
    putC: ["put-any", { Key: "c.txt", Body: "c" }],
    putD: ["put-any", { Key: "d.txt", Body: "d" }],
    notObject: ["put-any", [1, 2]],
    get: ["get", {}],
    getHost: ["get-host", {}],
    getSmall: ["get-small", {}],
    getAny: ["get-any", { Key: "b.txt" }],
    getMissing: ["get-any", { Key: "nope" }],
    del: ["del", { Key: "b.txt" }],
    getDeleted: ["get-any", { Key: "b.txt" }],
    listPage: ["list-page", { MaxKeys: 2 }],
    listAll: ["list-all", { MaxKeys: 2 }],
    listLimit: ["list-limit", { MaxKeys: 1 }],
    listEmpty: ["list-empty", {}],
    listDelimiter: ["list-all", { Delimiter: "/" }],
    listZeroOne: ["list-zero", { MaxKeys: 1 }],
    emptyBucket: ["bad-empty", {}],
    override: ["bad-override", {}],
    badPages: ["bad-pages", {}],
    badAllPages: ["bad-all-pages", {}],
    zeroPages: ["bad-zero", {}],
    badSize: ["bad-size", {}],
  };
  await nr.deploy([
    { id: TAB, type: "tab", label: "t" },
    { id: "cfg", type: "aws3-config", region: t.region, endpoint: t.endpoint ?? "" },
    // The same endpoint by a host name (as MinIO or a Docker service has): the bucket must go in the path.
    {
      id: "cfg-host",
      type: "aws3-config",
      region: t.region,
      endpoint: (t.endpoint ?? "").replace("127.0.0.1", "localhost"),
    },
    node("list", { operation: "listBuckets" }),
    node("create", { operation: "createBucket", bucket: M }),
    node("put", { operation: "putObject", bucket: B, key: "a.txt" }),
    node("put-any", { operation: "putObject", bucket: B, key: "" }),
    node("get", { operation: "getObject", bucket: B, key: "a.txt" }),
    node("get-host", { operation: "getObject", bucket: B, key: "a.txt", aws: "cfg-host" }),
    node("get-small", { operation: "getObject", bucket: B, key: "a.txt", maxSize: "5" }),
    node("get-any", { operation: "getObject", bucket: B, key: "" }),
    node("del", { operation: "deleteObject", bucket: B, key: "" }),
    node("list-page", { operation: "listObjectsV2", bucket: B }),
    node("list-all", { operation: "listObjectsV2", bucket: B, allPages: true, maxPages: "10" }),
    node("list-limit", { operation: "listObjectsV2", bucket: B, allPages: true, maxPages: "2" }),
    node("list-empty", { operation: "listObjectsV2", bucket: E, allPages: true }),
    // Max pages counts only with All pages: a stale 0 does not block one page.
    node("list-zero", { operation: "listObjectsV2", bucket: B, maxPages: "0" }),
    // Configuration errors latch when the node starts.
    node("bad-empty", { operation: "putObject", bucket: "" }),
    node("bad-override", { operation: "putObject", bucket: B, allowOverride: true }),
    node("bad-pages", { operation: "listObjectsV2", bucket: B, allPages: true, maxPages: "abc" }),
    node("bad-all-pages", { operation: "listObjectsV2", bucket: B, allPages: "true" }),
    node("bad-zero", { operation: "listObjectsV2", bucket: B, allPages: true, maxPages: "0" }),
    node("bad-size", { operation: "getObject", bucket: B, key: "", maxSize: "abc" }),
    // Body must be a Buffer: debug shows it as JSON, so a function node records the type.
    {
      id: "isbuf",
      type: "function",
      z: TAB,
      func: "if (msg.payload && msg.payload.Body) msg.isBuffer = Buffer.isBuffer(msg.payload.Body);\nreturn msg;",
      outputs: 1,
      wires: [["ok"]],
    },
    dbg("ok"),
    { id: "catcher", type: "catch", z: TAB, scope: null, wires: [["err"]] },
    dbg("err"),
    ...Object.entries(cases).map(([topic, [target, payload]]) => inject(topic, target, payload)),
  ]);
  t.cases = { B, E, M, OTHER };
});
after(() => stack.disposeAsync());

// Inject one case and return where the message came out ("ok" or "err") and the message.
async function run(topic) {
  const seen = nr.waitForDebug((d) => d.msg?.topic === topic); // before the inject
  await nr.inject(`in-${topic}`);
  const d = await seen;
  return { from: d.id, msg: d.msg };
}
async function failsWith(topic, code) {
  const { from, msg } = await run(topic);
  assert.equal(from, "err", `${topic} goes to Catch`);
  assert.equal(msg.error.code, code);
  return msg;
}
async function succeeds(topic) {
  const { from, msg } = await run(topic);
  assert.equal(from, "ok", `${topic} reaches the output: ${JSON.stringify(msg.error)}`);
  return msg;
}
const body = (payload) => Buffer.from(payload.Body.data).toString();

test("createBucket makes the bucket, listBuckets shows it; the bucket is locked", portable, async () => {
  await succeeds("create");
  const listed = await succeeds("list");
  assert.ok(listed.payload.Buckets.some((b) => b.Name === t.cases.M));
  assert.equal("$metadata" in listed.payload, false);
  const other = await failsWith("createOther", "INVALID_INPUT");
  assert.ok(!other.error.message.includes(t.cases.OTHER), "the message does not hold the value");
});

test(
  "putObject, getObject (Body is a Buffer), the Key and bucket locks, input that is not an object",
  portable,
  async () => {
    assert.ok((await succeeds("put")).payload.ETag);
    await failsWith("putOtherKey", "INVALID_INPUT");
    await failsWith("putOtherBucket", "INVALID_INPUT");
    await failsWith("notObject", "INVALID_INPUT");
    const got = await succeeds("get");
    assert.equal(body(got.payload), "hello world");
    assert.equal(got.isBuffer, true);
    assert.equal(got.payload.ContentLength, 11);
    assert.equal(body((await succeeds("getHost")).payload), "hello world");
    await failsWith("getSmall", "TOO_LARGE");
  },
);

test("a Key from the message when the node has none; a missing key is NoSuchKey; deleteObject", portable, async () => {
  await succeeds("putAny");
  await succeeds("putC");
  await succeeds("putD");
  assert.equal(body((await succeeds("getAny")).payload), "second");
  await failsWith("getMissing", "NoSuchKey");
  await succeeds("del");
  await failsWith("getDeleted", "NoSuchKey");
});

test("listObjectsV2: one page, all pages, an empty bucket, PAGE_LIMIT", portable, async () => {
  const page = (await succeeds("listPage")).payload;
  assert.equal(page.Contents.length, 2);
  assert.equal(page.IsTruncated, true);
  assert.equal(typeof page.NextContinuationToken, "string");
  const all = (await succeeds("listAll")).payload;
  assert.deepEqual(all.Contents.map((o) => o.Key).sort(), ["a.txt", "c.txt", "d.txt"]);
  assert.equal(all.KeyCount, 3);
  assert.equal(all.IsTruncated, false);
  assert.deepEqual((await succeeds("listEmpty")).payload, { Contents: [], KeyCount: 0, IsTruncated: false });
  await failsWith("listLimit", "PAGE_LIMIT");
  // All pages does not return CommonPrefixes, so a Delimiter fails instead of losing the prefixes.
  await failsWith("listDelimiter", "INVALID_INPUT");
  assert.equal((await succeeds("listZeroOne")).payload.Contents.length, 1);
});

test("a bad configuration latches INVALID_CONFIG at start and fails every message", portable, async () => {
  for (const topic of ["emptyBucket", "override", "badPages", "badAllPages", "zeroPages", "badSize"])
    await failsWith(topic, "INVALID_CONFIG");
});

const holeFlow = ({ name = "", timeout = "30" } = {}) => [
  { id: TAB, type: "tab", label: "t" },
  { id: "cfg", type: "aws3-config", region: t.region, endpoint: hole.endpoint },
  node("bh", { operation: "listBuckets", name, timeout, wires: [["ok"]] }),
  dbg("ok"),
  { id: "catcher", type: "catch", z: TAB, scope: null, wires: [["err"]] },
  dbg("err"),
  inject("bh", "bh", {}),
];

test("TIMEOUT: a blackholed endpoint fails with TIMEOUT and the socket is released", holeOnly, async () => {
  await nr.deploy(holeFlow({ timeout: "1" }));
  const connected = once(hole.server, "connection");
  const status = nr.waitForStatus("bh", (s) => s.text === "TIMEOUT");
  const caught = nr.waitForDebug((d) => d.id === "err");
  await nr.inject("in-bh");
  const { msg } = await caught;
  assert.equal(msg.error.code, "TIMEOUT");
  assert.equal(msg.error.source.id, "bh");
  await status;
  const [sock] = await connected;
  if (!sock.destroyed) await once(sock, "close", { signal: AbortSignal.timeout(5000) });
});

test("close aborts a call in flight: no Catch, no output, the socket is released", holeOnly, async () => {
  await nr.deploy(holeFlow());
  const connected = once(hole.server, "connection");
  await nr.inject("in-bh");
  const [sock] = await connected;
  const closed = once(sock, "close", { signal: AbortSignal.timeout(10_000) });
  const mark = nr.debugLog.length;
  const logMark = nr.lines.length;
  await nr.deploy(holeFlow({ name: "renamed" }), "nodes"); // only bh changes
  await closed;
  assert.deepEqual(
    nr.debugLog.slice(mark).filter((d) => d.id === "err" || d.id === "ok"),
    [],
  );
  assert.deepEqual(
    nr.lines.slice(logMark).filter((l) => l.includes("Error stopping node")),
    [],
  );
});
