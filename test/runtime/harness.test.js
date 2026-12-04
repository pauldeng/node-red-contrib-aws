"use strict";
// T2 smoke: the harness deploys a core-only flow and moto starts, answers, and is removed (LIFO teardown).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { startNodeRed } = require("../helpers/node-red");
const { startMoto } = require("../helpers/moto");

const stack = new AsyncDisposableStack();
let nr, moto;
before(async () => {
  moto = await startMoto();
  stack.defer(moto.stop);
  nr = await startNodeRed();
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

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

test("moto answers its health endpoint", async () => {
  const res = await fetch(`${moto.endpoint}/moto-api/`);
  assert.equal(res.status, 200);
});
