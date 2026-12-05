"use strict";
// T3d code order with a fake RED: close first, AwsNodeError code, timeout, then the generic rules.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { registerService, AwsNodeError } = require("@pauldeng/node-red-contrib-aws");
const configModule = require("../../packages/core/nodes/aws3-config");

// The parts of RED that the aws3-config module uses when it loads: the admin route and the debug log.
const adminStub = { httpAdmin: { post() {} }, auth: { needsPermission: () => () => {} } };

function setup(spec, configs) {
  let Ctor;
  const RED = {
    nodes: {
      createNode(node) {
        node.handlers = {};
        node.statuses = [];
        node.on = (ev, fn) => (node.handlers[ev] = fn);
        node.status = (s) => node.statuses.push(s);
      },
      getNode: (id) => configs[id],
      registerType: (_t, ctor) => (Ctor = ctor),
    },
  };
  registerService(RED, spec);
  return (config) => new Ctor(config);
}
class Cmd {
  constructor(input) {
    this.input = input;
  }
}
// The fake client records the signal and finishes only when told to (or never).
let impl;
const signals = [];
const cfgNode = {
  client: () => ({
    send: (command, opts) => {
      signals.push(opts.abortSignal);
      return impl(command, opts);
    },
  }),
};
const make = setup({ type: "aws3-test", client: class {}, operations: { op: { command: Cmd } } }, { c: cfgNode });
const start = (node, msg = { payload: {} }) => {
  const sent = [];
  const calls = [];
  const run = node.handlers.input(
    msg,
    (m) => sent.push(m),
    (...args) => calls.push(args),
  );
  return { run, sent, calls };
};
const ignoresSignal = () => new Promise(() => {}); // allow-promise: fake client that never settles

test("timeout: TIMEOUT even when the call ignores the signal; no timer left; signal aborted with reason", async () => {
  const timers = new Set();
  const { setTimeout: st, clearTimeout: ct } = globalThis;
  globalThis.setTimeout = (fn, ms, ...a) => {
    const t = st(fn, ms, ...a);
    if (ms === 1000) timers.add(t);
    return t;
  };
  globalThis.clearTimeout = (t) => (timers.delete(t), ct(t));
  try {
    impl = ignoresSignal;
    const node = make({ aws: "c", operation: "op", timeout: "1" });
    const { run, sent, calls } = start(node);
    await run;
    assert.equal(sent.length, 0);
    assert.equal(calls.length, 1);
    assert.ok(calls[0][0] instanceof AwsNodeError);
    assert.equal(calls[0][0].code, "TIMEOUT");
    assert.equal(calls[0][0].message, "Operation timed out");
    assert.equal(signals.at(-1).aborted, true);
    assert.equal(signals.at(-1).reason, "timeout");
    assert.deepEqual(node.statuses, [{ fill: "red", shape: "ring", text: "TIMEOUT" }]);
    assert.equal(timers.size, 0, "deadline timer cleared");
    // A fast success leaves no timer either.
    impl = async () => ({});
    await start(node).run;
    assert.equal(timers.size, 0);
  } finally {
    globalThis.setTimeout = st;
    globalThis.clearTimeout = ct;
  }
});

test("timeout vs other errors: a failure before the deadline keeps its rules; AbortError at the deadline is TIMEOUT", async () => {
  const node = make({ aws: "c", operation: "op", timeout: "1" });
  const own = new AwsNodeError("PARSE_ERROR", "static");
  for (const [thrown, code] of [
    [own, "PARSE_ERROR"],
    [Object.assign(new Error("x"), { name: "AbortError" }), "AbortError"], // not caused by our deadline
    [new Error("plain"), "AWS_ERROR"],
  ]) {
    impl = async () => {
      throw thrown;
    };
    const { run, calls } = start(node);
    await run;
    assert.equal(calls[0][0].code, code, String(thrown));
  }
  // The SDK rejects with an AbortError when the controller aborts: the recorded reason wins.
  impl = async (_c, { abortSignal }) => {
    await once(abortSignal, "abort");
    throw Object.assign(new Error("Request aborted"), { name: "AbortError" });
  };
  const { run, calls } = start(node);
  await run;
  assert.equal(calls[0][0].code, "TIMEOUT");
});

test("close first: in-flight settles with done() only; no send, no status, no Catch; late call ignored", async () => {
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    let release;
    const gate = new Promise((r) => (release = r)); // allow-promise: test gate controlled by the test
    impl = async () => {
      await gate;
      throw new Error("late failure after close");
    };
    const node = make({ aws: "c", operation: "op", timeout: "30" });
    const one = start(node);
    const two = start(node);
    const closed = Promise.withResolvers();
    const t0 = Date.now();
    node.handlers.close(false, closed.resolve);
    await closed.promise;
    await Promise.all([one.run, two.run]);
    assert.ok(Date.now() - t0 < 1000, "close does not wait on the stuck call");
    for (const r of [one, two]) {
      assert.deepEqual(r.calls, [[]], "done() with no error, once");
      assert.equal(r.sent.length, 0);
    }
    assert.deepEqual(node.statuses, []);
    assert.equal(signals.at(-1).reason, "close");
    release(); // the losing work now rejects; it must not surface
    try {
      await once(process, "unhandledRejection", { signal: AbortSignal.timeout(50) }); // bounded negative window
    } catch {
      // the window elapsing is the expected path
    }
    assert.deepEqual(unhandled, []);
    // Node-RED removes input listeners only after the async close ends: a late input must start no work.
    const before = signals.length;
    impl = ignoresSignal; // without the guard this message would hang until its deadline
    const late = start(node);
    await late.run;
    assert.deepEqual(late.calls, [[]], "input after close settles with done() only");
    assert.equal(signals.length, before, "no client call after close");
    assert.equal(late.sent.length, 0);
    assert.equal(node.statuses.length, 0);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("close first beats a success and an AwsNodeError that settle in the close window", async () => {
  for (const outcome of [
    async () => ({ ok: 1 }),
    async () => {
      throw new AwsNodeError("PARSE_ERROR", "m");
    },
  ]) {
    impl = outcome;
    const node = make({ aws: "c", operation: "op" });
    const r = start(node); // work already settled into a microtask; close runs before the handler resumes
    node.handlers.close(false, () => {});
    await r.run;
    assert.deepEqual(r.calls, [[]]);
    assert.equal(r.sent.length, 0);
    assert.deepEqual(node.statuses, []);
  }
});

test("aws3-config close destroys every raw client once and drops the caches", () => {
  let Ctor;
  const RED = {
    ...adminStub,
    nodes: {
      createNode(node) {
        node.handlers = {};
        node.on = (ev, fn) => (node.handlers[ev] = fn);
        node.debug = () => {};
      },
      registerType: (_t, ctor) => (Ctor = ctor),
    },
  };
  configModule(RED);
  const node = new Ctor({ region: "us-east-1" });
  const destroyed = [];
  class A {
    destroy() {
      destroyed.push("A");
    }
  }
  class B {
    destroy() {
      destroyed.push("B");
    }
  }
  const wrapA = { type: "wa", client: A, wrapClient: (raw) => ({ raw, destroy: () => destroyed.push("wrapper") }) };
  const first = node.client(wrapA);
  assert.equal(node.client(wrapA), first, "cached");
  node.client({ type: "b", client: B });
  node.handlers.close();
  assert.deepEqual(destroyed.sort(), ["A", "B"], "raw clients destroyed once, wrapper not");
  assert.throws(() => node.client(wrapA), { name: "AwsNodeError", code: "NO_CONFIG" }, "no client after close");
  assert.deepEqual(destroyed.length, 2, "no new client was made");
});

test("aws3-config close: a destroy() that throws does not leak the other clients", () => {
  let Ctor;
  const warnings = [];
  const RED = {
    ...adminStub,
    nodes: {
      createNode(node) {
        node.handlers = {};
        node.on = (ev, fn) => (node.handlers[ev] = fn);
        node.debug = () => {};
        node.warn = (m) => warnings.push(m);
      },
      registerType: (_t, ctor) => (Ctor = ctor),
    },
  };
  configModule(RED);
  const node = new Ctor({ region: "us-east-1" });
  const destroyed = [];
  class Bad {
    destroy() {
      throw new Error("boom");
    }
  }
  class Good {
    destroy() {
      destroyed.push("good");
    }
  }
  node.client({ type: "bad", client: Bad });
  node.client({ type: "good", client: Good });
  node.handlers.close();
  assert.deepEqual(destroyed, ["good"]);
  assert.equal(warnings.length, 1);
  assert.throws(() => node.client({ type: "good", client: Good }), { code: "NO_CONFIG" });
});
