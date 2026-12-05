"use strict";
// T3d: deadline, close and redeploy through real Node-RED and local fake endpoints (a blackhole socket server and
// a selective-stall HTTP server). Local only (a fake endpoint), and no AWS: these tests also run in `none` mode.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const net = require("node:net");
const http = require("node:http");
const { once } = require("node:events");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { childEnv, skipReason } = require("../helpers/aws-target");

const stack = new AsyncDisposableStack();
let nr, hole, stall;
const REGION = "us-east-1";
const localOnly = { skip: skipReason({ aws: false, localOnly: "blackhole and stall endpoints are fakes" }) };
before(async () => {
  if (localOnly.skip) return; // real AWS: every test here skips, so start nothing
  // Blackhole: accepts connections and never answers. The "connection" event is the observable.
  const sockets = [];
  const server = net.createServer((sock) => {
    sockets.push(sock);
    sock.on("error", () => {});
    sock.resume(); // read and discard so the socket sees the client close
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  hole = { server, endpoint: `http://127.0.0.1:${server.address().port}` };
  stack.defer(async () => {
    for (const s of sockets) s.destroy();
    server.close();
    await once(server, "close");
  });
  // Selective stall: a request for a table whose name starts with "stall" never gets an answer; every other
  // request gets an empty DynamoDB response. One endpoint, so two service nodes can share ONE aws3-config.
  // The siblings that must keep working use this endpoint too (a get of a missing key answers `{}`).
  const stallServer = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    if (body.includes('"TableName":"stall')) return stallServer.emit("stalled", req);
    res.writeHead(200, { "content-type": "application/x-amz-json-1.0" }).end("{}");
  });
  stallServer.listen(0, "127.0.0.1");
  await once(stallServer, "listening");
  stall = { server: stallServer, endpoint: `http://127.0.0.1:${stallServer.address().port}` };
  stack.defer(async () => {
    stallServer.closeAllConnections();
    stallServer.close();
    await once(stallServer, "close");
  });
  nr = await startNodeRed({ env: childEnv("none", {}) }); // dummy keys: no request leaves this machine
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

const tab = { id: "tab1", type: "tab", label: "t" };
const fn = (id, wires) => ({
  id,
  type: "function",
  z: "tab1",
  func: 'msg.payload = { Key: { id: "none" } };\nreturn msg;',
  outputs: 1,
  wires: [wires],
});
const inj = (id, wires) => ({ id, type: "inject", z: "tab1", payload: "", payloadType: "date", wires: [wires] });
const dbg = (id) => ({ id, type: "debug", z: "tab1", active: true, complete: "true", wires: [] });
// bh talks to a blackhole endpoint, sib to the stall endpoint, which answers `{}` for table t1.
const flow = ({ table = "t1", timeout = "30" } = {}) => [
  tab,
  { id: "cfg1", type: "aws3-config", region: REGION, endpoint: stall.endpoint },
  { id: "cfgbh", type: "aws3-config", region: REGION, endpoint: hole.endpoint },
  inj("injbh", ["fbh"]),
  fn("fbh", ["bh"]),
  { id: "bh", type: "aws3-dynamodb", z: "tab1", aws: "cfgbh", operation: "get", table, timeout, wires: [["dout"]] },
  inj("injsib", ["fsib"]),
  fn("fsib", ["sib"]),
  { id: "sib", type: "aws3-dynamodb", z: "tab1", aws: "cfg1", operation: "get", table: "t1", wires: [["dsib"]] },
  { id: "catch1", type: "catch", z: "tab1", scope: null, wires: [["derr"]] },
  dbg("dout"),
  dbg("dsib"),
  dbg("derr"),
];
const siblingWorks = async () => {
  const seen = nr.waitForDebug((d) => d.id === "dsib");
  await nr.inject("injsib");
  assert.deepEqual((await seen).msg.payload, {});
};

test(
  "TIMEOUT: a blackholed endpoint fails with TIMEOUT at the deadline and the socket is released",
  localOnly,
  async () => {
    await nr.deploy(flow({ timeout: "1" }));
    const connected = once(hole.server, "connection");
    const caught = nr.waitForDebug((d) => d.id === "derr");
    const status = nr.waitForStatus("bh", (s) => s.text === "TIMEOUT");
    const t0 = Date.now();
    await nr.inject("injbh");
    const { msg } = await caught;
    const elapsed = Date.now() - t0;
    assert.equal(msg.error.code, "TIMEOUT");
    assert.equal(msg.error.source.id, "bh");
    assert.ok(elapsed >= 900 && elapsed < 5000, `deadline fired in ${elapsed} ms`);
    assert.deepEqual(await status, { fill: "red", shape: "ring", text: "TIMEOUT" });
    const [sock] = await connected;
    if (!sock.destroyed) await once(sock, "close", { signal: AbortSignal.timeout(5000) });
    await siblingWorks();
  },
);

for (const type of ["nodes", "full"]) {
  test(
    `close aborts in-flight (${type} deploy): no Catch, no output, socket released, close in budget, sibling works`,
    localOnly,
    async () => {
      await nr.deploy(flow({ timeout: "30" }));
      const connected = once(hole.server, "connection");
      await nr.inject("injbh");
      const [sock] = await connected;
      const closed = once(sock, "close", { signal: AbortSignal.timeout(10_000) });
      // Bounded negative window: the wait must time out because nothing arrives.
      const nothing = assert.rejects(
        nr.waitForDebug((d) => d.id === "derr" || d.id === "dout", 2000),
        /timed out/,
        "no Catch and no output for the aborted message",
      );
      const t0 = Date.now();
      // "nodes": only the bh node is modified (table), catch/debug stay alive and would show a Catch message.
      // "full": every node restarts.
      await nr.deploy(flow({ table: type === "nodes" ? "t2" : "t1", timeout: "30" }), type);
      const took = Date.now() - t0;
      assert.ok(took < 5000, `redeploy took ${took} ms (Node-RED close budget is 15 s)`);
      await closed;
      await nothing;
      await siblingWorks();
    },
  );
}

// Two service nodes share ONE aws3-config (cfgS). Only `bh` is modified; its close must not break the shared
// config node, so the sibling on the same config still works while the stalled request is canceled.
test(
  "modified-node deploy: closing one consumer of a shared aws3-config leaves the sibling working",
  localOnly,
  async () => {
    const shared = (bhTable) => [
      tab,
      { id: "cfgS", type: "aws3-config", region: REGION, endpoint: stall.endpoint },
      inj("injbh", ["fbh"]),
      fn("fbh", ["bh"]),
      { id: "bh", type: "aws3-dynamodb", z: "tab1", aws: "cfgS", operation: "get", table: bhTable, wires: [["dout"]] },
      inj("injsib", ["fsib"]),
      fn("fsib", ["sib"]),
      { id: "sib", type: "aws3-dynamodb", z: "tab1", aws: "cfgS", operation: "get", table: "t1", wires: [["dsib"]] },
      { id: "catch1", type: "catch", z: "tab1", scope: null, wires: [["derr"]] },
      dbg("dout"),
      dbg("dsib"),
      dbg("derr"),
    ];
    await nr.deploy(shared("stall-a"));
    await siblingWorks(); // creates the shared client
    const stalled = once(stall.server, "stalled");
    await nr.inject("injbh");
    const [req] = await stalled;
    const canceled = once(req.socket, "close", { signal: AbortSignal.timeout(10_000) });
    const nothing = assert.rejects(
      nr.waitForDebug((d) => d.id === "derr" || d.id === "dout", 2000),
      /timed out/,
      "no Catch and no output for the canceled message",
    );
    await nr.deploy(shared("stall-b"), "nodes"); // only bh changes; cfgS and sib keep running
    await canceled;
    await nothing;
    await siblingWorks();
  },
);
