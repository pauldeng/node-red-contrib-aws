"use strict";
// T3f: { run } operations through a fake RED. Same deadline, close and error rules as { command }.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { registerService, AwsNodeError } = require("@pauldeng/node-red-contrib-aws");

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

const client = { name: "fake client" };
const cfgNode = { client: () => client };
let behaviour;
const received = [];
const make = setup(
  {
    type: "aws3-test",
    operations: {
      op: {
        fields: { table: "TableName" },
        run: (args) => {
          received.push(args);
          return behaviour(args);
        },
      },
      neither: {},
      both: { command: class {}, run: async () => 1 },
      runFalse: { run: false },
      commandObject: { command: {} },
      runString: { run: "fn" },
    },
  },
  { c: cfgNode },
);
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

test("run result is msg.payload as-is: no normalize, no $metadata strip; args are client, filled input, config, node, signal", async () => {
  const result = { $metadata: { httpStatusCode: 200 }, bytes: new Uint8Array([1]), set: new Set(["a"]) };
  behaviour = async () => result;
  const config = { aws: "c", operation: "op", table: "T" };
  const node = make(config);
  const payload = { Key: 1 };
  const { run, sent, calls } = start(node, { payload, topic: "t" });
  await run;
  assert.deepEqual(calls, [[]]);
  assert.equal(sent[0].payload, result, "same object, nothing converted");
  assert.equal(sent[0].topic, "t");
  const [args] = received.slice(-1);
  assert.deepEqual(Object.keys(args).sort(), ["client", "config", "input", "node", "signal"]);
  assert.equal(args.client, client);
  assert.equal(args.config, config);
  assert.equal(args.node, node);
  assert.deepEqual(args.input, { Key: 1, TableName: "T" });
  assert.notEqual(args.input, payload, "shallow copy");
  assert.deepEqual(payload, { Key: 1 }, "caller payload not mutated");
  assert.ok(args.signal instanceof AbortSignal);
  assert.equal(args.signal.aborted, false);
  assert.deepEqual(node.statuses, []);
});

test("a falsy run result is still the payload", async () => {
  for (const value of [0, "", false, null, undefined]) {
    behaviour = async () => value;
    const { run, sent, calls } = start(make({ aws: "c", operation: "op" }));
    await run;
    assert.deepEqual(calls, [[]]);
    assert.equal(sent[0].payload, value);
  }
});

test("errors: AwsNodeError keeps its code and identity; others are wrapped; status only on a code change", async () => {
  const node = make({ aws: "c", operation: "op" });
  const own = new AwsNodeError("PAGE_LIMIT", "static");
  const aws = Object.assign(new Error("nf"), { name: "ResourceNotFoundException", $metadata: {} });
  for (const [thrown, code] of [
    [own, "PAGE_LIMIT"],
    [own, "PAGE_LIMIT"],
    [new Error("plain"), "AWS_ERROR"],
    [aws, "ResourceNotFoundException"],
  ]) {
    behaviour = async () => {
      throw thrown;
    };
    const msg = { payload: { a: 1 } };
    const { run, sent, calls } = start(node, msg);
    await run;
    assert.equal(sent.length, 0);
    assert.equal(calls.length, 1);
    const err = calls[0][0];
    assert.ok(err instanceof AwsNodeError);
    assert.equal(err.code, code);
    if (thrown === own) assert.equal(err, own);
    else assert.equal(err.cause, thrown);
    assert.deepEqual(msg, { payload: { a: 1 } }, "msg unchanged on error");
  }
  assert.deepEqual(node.statuses, [
    { fill: "red", shape: "ring", text: "PAGE_LIMIT" },
    { fill: "red", shape: "ring", text: "AWS_ERROR" },
    { fill: "red", shape: "ring", text: "ResourceNotFoundException" },
  ]);
});

test("a synchronous throw in run is handled like a rejection", async () => {
  behaviour = () => {
    throw new AwsNodeError("PARSE_ERROR", "static");
  };
  const { run, calls } = start(make({ aws: "c", operation: "op" }));
  await run;
  assert.equal(calls[0][0].code, "PARSE_ERROR");
});

test("timeout: a run that ignores the signal still gets TIMEOUT; signal aborted with reason", async () => {
  behaviour = () => new Promise(() => {}); // allow-promise: fake run that never settles
  const node = make({ aws: "c", operation: "op", timeout: "1" });
  const { run, sent, calls } = start(node);
  await run;
  assert.equal(sent.length, 0);
  assert.ok(calls[0][0] instanceof AwsNodeError);
  assert.equal(calls[0][0].code, "TIMEOUT");
  assert.equal(received.at(-1).signal.reason, "timeout");
  assert.deepEqual(node.statuses, [{ fill: "red", shape: "ring", text: "TIMEOUT" }]);
});

test("an AbortError thrown before the deadline keeps its own rules (not TIMEOUT)", async () => {
  const thrown = Object.assign(new Error("aborted"), { name: "AbortError" });
  behaviour = async () => {
    throw thrown;
  };
  const { run, calls } = start(make({ aws: "c", operation: "op" }));
  await run;
  assert.ok(calls[0][0] instanceof AwsNodeError);
  assert.notEqual(calls[0][0].code, "TIMEOUT");
  assert.equal(calls[0][0].cause, thrown);
});

test("timeout: a run that throws on abort gives one TIMEOUT and no unhandledRejection", async () => {
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    behaviour = async ({ signal }) => {
      await once(signal, "abort");
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    };
    const { run, calls } = start(make({ aws: "c", operation: "op", timeout: "1" }));
    await run;
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0].code, "TIMEOUT");
    try {
      await once(process, "unhandledRejection", { signal: AbortSignal.timeout(50) }); // bounded negative window
    } catch {
      // the window elapsing is the expected path
    }
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("close while a run is in flight: quiet done(), signal aborted with reason close, late result ignored", async () => {
  const unhandled = [];
  const onUnhandled = (e) => unhandled.push(e);
  process.on("unhandledRejection", onUnhandled);
  try {
    const gate = Promise.withResolvers();
    behaviour = async () => {
      await gate.promise; // ignores the signal
      throw new Error("late failure after close");
    };
    const node = make({ aws: "c", operation: "op" });
    const r = start(node);
    const closed = Promise.withResolvers();
    node.handlers.close(false, closed.resolve);
    await closed.promise;
    await r.run;
    assert.deepEqual(r.calls, [[]], "done() with no error, once");
    assert.equal(r.sent.length, 0);
    assert.deepEqual(node.statuses, []);
    assert.equal(received.at(-1).signal.reason, "close");
    gate.resolve();
    try {
      await once(process, "unhandledRejection", { signal: AbortSignal.timeout(50) }); // bounded negative window
    } catch {
      // the window elapsing is the expected path
    }
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

for (const operation of ["neither", "both", "runFalse", "commandObject", "runString"]) {
  test(`spec "${operation}" (not exactly one function of command and run) is latched as INVALID_CONFIG`, async () => {
    const node = make({ aws: "c", operation });
    assert.deepEqual(node.statuses, [{ fill: "red", shape: "ring", text: "INVALID_CONFIG" }]);
    const before = received.length;
    const { run, sent, calls } = start(node);
    await run;
    assert.equal(sent.length, 0);
    assert.equal(calls[0][0].code, "INVALID_CONFIG");
    assert.equal(received.length, before, "no run call");
    assert.equal(node.statuses.length, 1, "not re-announced per message");
  });
}
