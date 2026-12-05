"use strict";
// T2 smoke: the harness deploys a core-only flow and delivers a message. Needs no AWS.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");

let nr;
before(async () => {
  nr = await startNodeRed();
});
after(() => nr?.stop());

test("inject → debug flow deploys and delivers", async () => {
  await nr.deploy([
    { id: "tab1", type: "tab", label: "t" },
    { id: "inj1", type: "inject", z: "tab1", payload: "hello", payloadType: "str", wires: [["dbg1"]] },
    { id: "dbg1", type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
  ]);
  const seen = nr.waitForDebug((d) => d.id === "dbg1");
  await nr.inject("inj1");
  assert.equal((await seen).msg, "hello");
});
