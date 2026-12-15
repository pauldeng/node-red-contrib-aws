"use strict";
// T3d code order with a fake RED: close first, AwsNodeError code, timeout, then the generic rules.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once, EventEmitter, getEventListeners } = require("node:events");
const { setImmediate } = require("node:timers/promises");
const { setup } = require("../helpers/fake-red");
const { AwsNodeError } = require("@pauldeng/node-red-contrib-aws");
const configModule = require("../../packages/core/nodes/aws3-config");

// The parts of RED that the aws3-config module uses when it loads: the admin route and the debug log.
const adminStub = { httpAdmin: { post() {} }, auth: { needsPermission: () => () => {} } };

class Cmd {
  constructor(input) {
    this.input = input;
  }
}
// The fake client records the signal and finishes only when told to (or never).
let impl;
const signals = [];
const cfgNode = {
  type: "aws3-config",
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
const ignoresSignal = async () => {
  await once(new EventEmitter(), "never"); // a fake client that never settles
};

// Fake: a client that never settles and ignores its signal; the fake also counts the deadline timers.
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
    assert.deepEqual(node.statuses, [{}, { fill: "red", shape: "ring", text: "TIMEOUT" }]);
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

// Fake: a client that fails on demand just before or at the deadline.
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
  // The SDK rejects with an AbortError when the controller aborts: the recorded reason wins. A client that resolves
  // with partial data on abort is TIMEOUT too, not a success. Both run side by side: one deadline of waiting.
  impl = async (_c, { abortSignal }) => {
    await once(abortSignal, "abort");
    throw Object.assign(new Error("Request aborted"), { name: "AbortError" });
  };
  const rejects = start(node);
  impl = async (_c, { abortSignal }) => {
    await once(abortSignal, "abort");
    return { partial: true };
  };
  const partial = start(node);
  await Promise.all([rejects.run, partial.run]);
  assert.equal(rejects.calls[0][0].code, "TIMEOUT");
  assert.equal(partial.calls[0][0].code, "TIMEOUT");
  assert.equal(partial.sent.length, 0, "no partial result is sent");
});

// Fake: a close window: the client settles after the close, at a moment the test chooses.
test("close first: in-flight settles with done() only; no send, no status, no Catch; late call ignored", async () => {
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    const gate = new EventEmitter(); // a test gate controlled by the test
    const release = () => gate.emit("release");
    impl = async () => {
      await once(gate, "release");
      throw new Error("late failure after close");
    };
    const node = make({ aws: "c", operation: "op", timeout: "30" });
    const one = start(node);
    const two = start(node);
    await node.handlers.close(false, () => {}); // resolves after the close callback
    await Promise.all([one.run, two.run]);
    for (const r of [one, two]) {
      assert.deepEqual(r.calls, [[]], "done() with no error, once");
      assert.equal(r.sent.length, 0);
    }
    assert.deepEqual(node.statuses, [{}]);
    assert.equal(signals.at(-1).reason, "close");
    release(); // the losing work now rejects; it must not surface
    await setImmediate(); // Node reports an unhandled rejection before the next macrotask: this is the marker
    assert.deepEqual(unhandled, []);
    // Node-RED removes input listeners only after the async close ends: a late input must start no work.
    const before = signals.length;
    impl = ignoresSignal; // without the guard this message would hang until its deadline
    const late = start(node);
    await late.run;
    assert.deepEqual(late.calls, [[]], "input after close settles with done() only");
    assert.equal(signals.length, before, "no client call after close");
    assert.equal(late.sent.length, 0);
    assert.deepEqual(node.statuses, [{}]);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

// Fake: a close window: the work has settled in a microtask before the close runs.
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
    assert.deepEqual(node.statuses, [{}]);
  }
});

// Fake: counts destroy() calls of the raw and the wrapping clients; Node-RED shows no client.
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

// Fake: a client whose destroy() throws, on demand.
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
      throw Object.defineProperty(new Error("boom"), "name", {
        get() {
          throw new Error("name getter");
        },
      });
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

// The queue. The fake client holds each request until the test releases it; every request is an event.
function held() {
  const requests = [];
  const events = new EventEmitter();
  impl = async (command) => {
    const gate = new EventEmitter();
    requests.push({ n: command.input.n, release: (v = {}) => gate.emit("release", v) });
    events.emit("request");
    const [value] = await once(gate, "release");
    return value;
  };
  const nth = async (i) => {
    while (requests.length <= i) await once(events, "request");
    return requests[i];
  };
  return { requests, nth };
}
const msgOf = (n) => ({ payload: { n } });

// Fake: a client that holds each request until the test releases it (race order); counts warnings and debug lines.
test("queue: maxConcurrent in flight, FIFO wait, QUEUE_FULL for the rest, warn on the change only", async () => {
  const { requests, nth } = held();
  const node = make({ aws: "c", operation: "op", maxConcurrent: "2", queueLimit: 2 });
  const runs = [1, 2, 3, 4, 5, 6].map((n) => start(node, msgOf(n)));
  assert.deepEqual(
    requests.map((r) => r.n),
    [1, 2],
    "only two requests in flight",
  );
  for (const r of runs.slice(4)) {
    await r.run;
    assert.equal(r.calls[0][0].code, "QUEUE_FULL");
    assert.ok(r.calls[0][0] instanceof AwsNodeError);
    assert.equal(r.sent.length, 0);
  }
  assert.deepEqual(node.statuses.at(-1), { fill: "red", shape: "ring", text: "QUEUE_FULL" });
  assert.equal(node.warnings.length, 1, "one warning for the full queue, not one for each message");
  assert.equal(
    node.logs.filter((l) => l.startsWith("op QUEUE_FULL")).length,
    2,
    "a debug line for each rejected message",
  );
  requests[0].release();
  await runs[0].run;
  assert.equal((await nth(2)).n, 3, "the first message in the queue is the next");
  assert.equal(requests.length, 3, "one finished, one started");
  requests[1].release();
  requests[2].release();
  assert.equal((await nth(3)).n, 4);
  assert.equal(node.warnings.length, 2, "one warning when the queue is empty again");
  requests[3].release();
  await Promise.all(runs.slice(0, 4).map((r) => r.run));
  for (const r of runs.slice(0, 4)) assert.deepEqual(r.calls, [[]]);
  assert.equal(node.warnings.length, 2);
  assert.ok(node.logs.some((l) => /^op OK \d+ ms, queued \d+ ms$/.test(l)));
});

// Fake: a client that holds the first request until the test releases it.
test("queue: queueLimit 0 fails at once when all slots are busy, with no queue warning", async () => {
  const { requests } = held();
  const node = make({ aws: "c", operation: "op", maxConcurrent: 1, queueLimit: 0 });
  const one = start(node, msgOf(1));
  const two = start(node, msgOf(2));
  await two.run;
  assert.equal(two.calls[0][0].code, "QUEUE_FULL");
  requests[0].release();
  await one.run;
  assert.deepEqual(one.calls, [[]]);
  assert.deepEqual(node.warnings, []);
});

// Fake: a held client and a count of the deadline timers in the order they start.
test("queue: the time limit starts when the message leaves the queue", async () => {
  const { requests, nth } = held();
  const limits = [];
  const { setTimeout: st } = globalThis;
  globalThis.setTimeout = (fn, ms, ...a) => (ms === 7000 && limits.push(requests.length), st(fn, ms, ...a));
  try {
    const node = make({ aws: "c", operation: "op", maxConcurrent: 1, timeout: "7" });
    const one = start(node, msgOf(1));
    const two = start(node, msgOf(2));
    assert.equal(limits.length, 1, "one timer while the second message waits");
    requests[0].release();
    await one.run;
    await nth(1);
    assert.deepEqual(limits, [0, 1], "the second timer starts after the first request finished");
    requests[1].release();
    await two.run;
  } finally {
    globalThis.setTimeout = st;
  }
});

// Fake: a close window with one held request and queued messages.
test("queue: close drops the queued messages with done() only and aborts the one in flight", async () => {
  const { requests } = held();
  const node = make({ aws: "c", operation: "op", maxConcurrent: 1, queueLimit: 2 });
  const runs = [1, 2, 3].map((n) => start(node, msgOf(n)));
  await node.handlers.close(false, () => {}); // resolves after the close callback
  await Promise.all(runs.map((r) => r.run));
  for (const r of runs) {
    assert.deepEqual(r.calls, [[]], "done() with no error, once");
    assert.equal(r.sent.length, 0);
  }
  assert.equal(requests.length, 1, "a queued message never starts");
  assert.equal(node.warnings.length, 1, "the warning for the full queue only: a close is not a drain");
  assert.deepEqual(node.statuses, [{}]);
});

// Kept: region and retry settings of the own client, the nodeId check, and close of every own client: no real test
// reaches them. The runtime test "per-node credentials" proves the signer and the destroy on node close.
test("aws3-config: a node with its own credentials gets its own client, destroyed on release and on close", () => {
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
  const node = new Ctor({ region: "eu-west-1", maxAttempts: "5" });
  const destroyed = [];
  class A {
    constructor(config) {
      this.config = config;
    }
    destroy() {
      destroyed.push(this.config.credentials.accessKeyId ?? "shared");
    }
  }
  const spec = { type: "a", client: A };
  const shared = node.client(spec);
  const keys = { accessKeyId: "AKIA1", secretAccessKey: "s" };
  const mine = node.client(spec, { nodeId: "n1", credentials: keys });
  assert.notEqual(mine, shared);
  assert.equal(node.client(spec, { nodeId: "n1", credentials: keys }), mine, "cached for the node");
  assert.notEqual(node.client(spec, { nodeId: "n2", credentials: keys }), mine, "one client for each node");
  assert.deepEqual(
    [mine.config.region, mine.config.maxAttempts, mine.config.credentials],
    ["eu-west-1", 5, keys],
    "region and retry settings of the config node, own keys",
  );
  assert.equal(
    typeof node.client({ ...spec, client: A }, { nodeId: "n3", profile: "dev" }).config.credentials,
    "function",
  );
  assert.throws(() => node.client(spec, { credentials: keys }), TypeError, "no nodeId");
  assert.throws(() => node.client(spec, { nodeId: "", credentials: keys }), TypeError, "empty nodeId");
  node.release("n1");
  node.release("n1"); // a second release is safe
  assert.deepEqual(destroyed, ["AKIA1"], "only the client of that node");
  node.handlers.close();
  assert.equal(destroyed.length, 4, "close destroys the shared client and the other own clients");
  node.release("n2"); // after close: nothing left
  assert.equal(destroyed.length, 4);
});

// Kept: no real test runs a role together with per-node credentials (the runtime role test uses the config keys).
test("aws3-config: a role wraps the per-node credentials, and the credentials of the config node do not leak", () => {
  let Ctor;
  const RED = {
    ...adminStub,
    nodes: {
      createNode(node, config) {
        node.on = () => {};
        node.debug = () => {};
        node.credentials = config.creds;
      },
      registerType: (_t, ctor) => (Ctor = ctor),
    },
  };
  configModule(RED);
  const cfg = { region: "eu-west-1", credMode: "keys", creds: { accessKeyId: "AKIACFG", secretAccessKey: "c" } };
  class A {
    constructor(config) {
      this.config = config;
    }
  }
  const spec = { type: "a", client: A };
  const keys = { accessKeyId: "AKIA1", secretAccessKey: "s" };
  assert.deepEqual(new Ctor(cfg).client(spec).config.credentials, cfg.creds, "the shared client has the config keys");
  const own = new Ctor(cfg).client(spec, { nodeId: "n1", credentials: keys });
  assert.deepEqual(own.config.credentials, keys, "own keys, not the config keys");
  const profile = new Ctor(cfg).client(spec, { nodeId: "n2", profile: "dev" });
  assert.equal(typeof profile.config.credentials, "function", "own profile, not the config keys");
  const role = "arn:aws:iam::123456789012:role/r";
  const wrapped = new Ctor({ ...cfg, roleArn: role }).client(spec, { nodeId: "n3", credentials: keys });
  assert.equal(typeof wrapped.config.credentials, "function", "the role of the config node wraps the own keys");
});

// Fake: a send() that delivers the message back into the node synchronously (race order).
test("the slot is free when send() runs: a message sent back into the node is not QUEUE_FULL", async () => {
  impl = async () => ({});
  const node = make({ aws: "c", operation: "op", maxConcurrent: 1, queueLimit: 0 });
  let back;
  const run = node.handlers.input(
    { payload: {} },
    () => (back = start(node)), // synchronous delivery
    () => {},
  );
  await run;
  await back.run;
  assert.deepEqual(back.calls, [[]]);
  assert.equal(back.sent.length, 1);
});

// Fake: a send() that throws, on demand.
test("send() that throws: one done(err), red status and a debug line with the error code", async () => {
  impl = async () => ({});
  const node = make({ aws: "c", operation: "op" });
  const calls = [];
  await node.handlers.input(
    { payload: {} },
    () => {
      throw new Error("downstream");
    },
    (...args) => calls.push(args),
  );
  assert.equal(calls.length, 1);
  const code = calls[0][0].code;
  assert.ok(calls[0][0] instanceof AwsNodeError);
  assert.deepEqual(node.statuses.at(-1), { fill: "red", shape: "ring", text: code });
  assert.ok(node.logs.at(-1).startsWith(`op ${code} `), node.logs.at(-1));
});

// Fake: a close window: the job that the queue starts begins the close.
test("a close that a queued job begins: the message before it is not sent and ends with done() only", async () => {
  const { requests } = held();
  const node = make({ aws: "c", operation: "op", maxConcurrent: 1 });
  const first = start(node, msgOf(1));
  impl = () => {
    node.handlers.close(false, () => {}); // the job that pump() starts begins a close at once
    return ignoresSignal();
  };
  const second = start(node, msgOf(2));
  requests[0].release();
  await first.run;
  await second.run;
  assert.equal(first.sent.length, 0, "no send after the close began");
  assert.deepEqual(first.calls, [[]]);
  assert.match(
    node.logs.find((l) => l.startsWith("op ")),
    /^op CLOSED /,
  );
});

// Fake: a send() that throws, on demand.
test("two send() failures in a row: the red status is not cleared between them", async () => {
  impl = async () => ({});
  const node = make({ aws: "c", operation: "op" });
  const boom = () => {
    throw new Error("downstream");
  };
  for (let i = 0; i < 2; i++) await node.handlers.input({ payload: {} }, boom, () => {});
  assert.deepEqual(node.statuses, [{}, { fill: "red", shape: "ring", text: "AWS_ERROR" }]);
});

// Fake: race order: a dequeued job sends back into the node at once.
test("queue warnings stay paired when a dequeued job sends back into the node at once", async () => {
  const { requests } = held();
  const node = make({ aws: "c", operation: "op", maxConcurrent: 1, queueLimit: 1 });
  const a = start(node, msgOf(1));
  start(node, msgOf(2)); // queued
  await start(node, msgOf(3)).run; // QUEUE_FULL: full
  let reentered = false;
  impl = () => {
    if (!reentered) {
      reentered = true;
      start(node, msgOf(4)); // queued again at once
      start(node, msgOf(5)); // QUEUE_FULL: full again
    }
    return ignoresSignal();
  };
  requests[0].release();
  await a.run;
  assert.deepEqual(node.warnings, [
    "The queue is full. New messages fail with QUEUE_FULL.",
    "The queue is empty again.",
    "The queue is full. New messages fail with QUEUE_FULL.",
  ]);
  await node.handlers.close(false, () => {}); // ends the held jobs and their timers
});

// Fake: a done() that throws, on demand.
test("a done() that throws is logged, never an unhandled rejection", async () => {
  impl = async () => ({});
  const node = make({ aws: "c", operation: "op" });
  await node.handlers.input(
    { payload: {} },
    () => {},
    () => {
      throw new Error("cannot clone for Catch");
    },
  );
  assert.deepEqual(node.errors, ["The message could not be delivered."]);
});

// Fake: a queued done() that throws during the close.
test("close: a queued done() that throws does not stop the drain or the abort", async () => {
  const { requests } = held();
  const node = make({ aws: "c", operation: "op", maxConcurrent: 1 });
  const active = start(node, msgOf(1));
  node.handlers.input(
    msgOf(2),
    () => {},
    () => {
      throw new Error("cannot clone for Complete");
    },
  );
  const last = start(node, msgOf(3));
  await node.handlers.close(false, () => {});
  assert.deepEqual(last.calls, [[]], "the next queued message still ends");
  assert.ok(requests.length === 1 && signals.at(-1).aborted, "the active request is aborted");
  await active.run;
  assert.deepEqual(node.errors, ["The message could not be delivered."]);
});

// A config node made by the aws3-config constructor with a recording RED.
function newConfig() {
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
  return { node: new Ctor({ region: "us-east-1" }), warnings };
}

// Fake: an async validate hook and wrapClient: an author error that no shipped service makes.
test("an async validate or wrapClient is INVALID_CONFIG, never an unhandled rejection", async () => {
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    const validate = async () => {
      throw new Error("async validate");
    };
    const makeAsync = setup(
      { type: "aws3-test", client: class {}, operations: { op: { command: Cmd, validate } } },
      { c: cfgNode },
    );
    const node = makeAsync({ aws: "c", operation: "op" });
    assert.deepEqual(node.statuses, [{ fill: "red", shape: "ring", text: "INVALID_CONFIG" }]);
    const { run, calls } = start(node);
    await run;
    assert.equal(calls[0][0].code, "INVALID_CONFIG");
    let wraps = 0;
    const { node: config } = newConfig();
    const spec = {
      type: "w",
      client: class {},
      wrapClient: async () => {
        wraps++;
        throw new Error("async wrap");
      },
    };
    for (let i = 0; i < 2; i++)
      assert.throws(() => config.client(spec), { name: "AwsNodeError", code: "INVALID_CONFIG" });
    assert.equal(wraps, 2, "a thenable is not cached");
    await setImmediate();
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

// Fake: the raw clients are visible only in the process.
test("aws3-config: each wrapping type has its own raw client; other types share one by class", () => {
  const { node } = newConfig();
  class A {
    destroy() {}
  }
  const raws = [];
  const wrap = (raw) => (raws.push(raw), { raw });
  node.client({ type: "w1", client: A, wrapClient: wrap });
  node.client({ type: "w2", client: A, wrapClient: wrap });
  assert.notEqual(raws[0], raws[1], "a wrapper cannot change the raw client of another type");
  assert.equal(node.client({ type: "p1", client: A }), node.client({ type: "p2", client: A }), "shared by class");
});

// Fake: a config node of another type that has a client() function; no real config node has one (the runtime
// latching case "config node of another type" fails on the missing client()).
test("a config node that is not aws3-config is NO_CONFIG", () => {
  const makeWrong = setup(
    { type: "aws3-test", client: class {}, operations: { op: { command: Cmd } } },
    { other: { type: "other-config", client: cfgNode.client } },
  );
  assert.deepEqual(makeWrong({ aws: "other", operation: "op" }).statuses, [
    { fill: "red", shape: "ring", text: "NO_CONFIG" },
  ]);
});

// Fake: a config node whose release() throws, on demand.
test("close: a release() that throws still calls done()", async () => {
  const makeOwn = setup(
    { type: "aws3-test", client: class {}, operations: { op: { command: Cmd } } },
    {
      c: {
        ...cfgNode,
        release() {
          throw new Error("release");
        },
      },
    },
  );
  const node = makeOwn({ aws: "c", operation: "op", credSource: "profile", profile: "dev" });
  let closed = 0;
  try {
    await node.handlers.close(false, () => closed++);
  } catch {
    // without the fix the handler rejects with the release error
  }
  assert.equal(closed, 1);
  assert.equal(node.warnings.length, 1);
});

// Fake: counts the abort listeners of the signal; visible only in the process.
test("no listener is left on the signal after a success, and many waiting messages give no listener warning", async () => {
  const warnings = [];
  const onWarning = (w) => warnings.push(w.name);
  process.on("warning", onWarning);
  try {
    const { requests, nth } = held();
    const node = make({ aws: "c", operation: "op", maxConcurrent: 1 });
    const runs = Array.from({ length: 12 }, (_, n) => start(node, msgOf(n))); // 1 in flight, 11 waiting
    for (let i = 0; i < 12; i++) (await nth(i)).release();
    await Promise.all(runs.map((r) => r.run));
    assert.equal(requests.length, 12);
    assert.equal(getEventListeners(signals.at(-1), "abort").length, 0, "the abort wait is removed after a success");
    await setImmediate(); // warnings are emitted on the next tick
    assert.deepEqual(warnings, []);
  } finally {
    process.off("warning", onWarning);
  }
});

// Fake: a close window: send() begins the close.
test("a close that send() begins: the close callback runs after the message has ended", async () => {
  impl = async () => ({});
  const node = make({ aws: "c", operation: "op" });
  const order = [];
  let closing;
  await node.handlers.input(
    { payload: {} },
    () => (closing = node.handlers.close(false, () => order.push("close"))),
    () => order.push("done"),
  );
  await closing;
  assert.deepEqual(order, ["done", "close"]);
});
