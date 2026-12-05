"use strict";
// `{ run }` operations through a fake RED: arguments and result. Deadline, close and error rules are the same code
// as for `{ command }` (run.js) and are tested in core-lifecycle.test.js and core-io.test.js.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { setup } = require("../helpers/fake-red");
const { AwsNodeError } = require("@pauldeng/node-red-contrib-aws");

const client = { name: "fake client" };
const cfgNode = { client: () => client };
let behaviour;
const received = [];
const make = setup(
  {
    type: "aws3-test",
    client: class {},
    operations: {
      op: {
        fields: { table: "TableName" },
        run: (args) => {
          received.push(args);
          return behaviour(args);
        },
      },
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
  assert.deepEqual(node.statuses, [{}]);
});

test("a falsy run result is still the payload; a synchronous throw is handled like a rejection", async () => {
  for (const value of [0, "", false, null, undefined]) {
    behaviour = async () => value;
    const { run, sent, calls } = start(make({ aws: "c", operation: "op" }));
    await run;
    assert.deepEqual(calls, [[]]);
    assert.equal(sent[0].payload, value);
    assert.ok(Object.hasOwn(sent[0], "payload"), "assignment: an own property, also for undefined");
  }
  // an array index is assigned, not spliced
  behaviour = async () => undefined;
  const at = start(make({ aws: "c", operation: "op", outProp: "a[1]" }), { payload: {}, a: [1, 2, 3] });
  await at.run;
  assert.deepEqual(at.sent[0].a, [1, undefined, 3]);
  behaviour = () => {
    throw new AwsNodeError("PARSE_ERROR", "static");
  };
  const { run, calls } = start(make({ aws: "c", operation: "op" }));
  await run;
  assert.equal(calls[0][0].code, "PARSE_ERROR");
});

test("the result is written into message data: the accepted shapes", async () => {
  behaviour = async () => "r";
  const sealedWithSlot = Object.seal({ res: 0 }); // a sealed parent still takes a new value in an existing slot
  const cases = [
    ["a.b.c", {}, (m) => m.a.b.c], // missing parents are created
    ["out.res", { out: { keep: 1 } }, (m) => m.out.res], // an existing object
    ["out.res", { out: sealedWithSlot }, (m) => m.out.res],
    ["a[1]", { a: [0, 0] }, (m) => m.a[1]], // an array index
    ["a[2]", { a: [0, 0] }, (m) => m.a[2]], // past the end: the array grows
  ];
  for (const [outProp, extra, at] of cases) {
    const { run, sent, calls } = start(make({ aws: "c", operation: "op", outProp }), { payload: {}, ...extra });
    await run;
    assert.deepEqual(calls, [[]], outProp);
    assert.equal(at(sent[0]), "r", outProp);
  }
});

test("a destination that is not message data is INVALID_INPUT before the operation runs; nothing shared changes", async () => {
  behaviour = async () => "r";
  const shared = { keep: 1 };
  const discards = { payload: {} };
  Object.defineProperty(discards, "res", { get: () => "old", set() {}, enumerable: true });
  const fresh = { payload: {} };
  Object.defineProperty(fresh, "out", { get: () => ({}), enumerable: true });
  const getterOnly = { payload: {} };
  Object.defineProperty(getterOnly, "res", { get: () => "old", enumerable: true });
  const slot = { payload: {} };
  Object.defineProperty(slot, "res", { value: 1, writable: false, enumerable: true });
  const fixedLength = [1];
  Object.defineProperty(fixedLength, "length", { writable: false });
  class Box {}
  const inherited = { payload: {}, out: Object.create(Object.assign(Object.create(null), { res: shared })) }; // still a plain object
  const frozen = Object.freeze({ res: 1 });
  const rejected = {
    "an own setter that discards": ["res", discards],
    "a getter that returns a fresh object": ["out.res", fresh],
    "an inherited object": ["out.res", inherited],
    "an own getter without a setter": ["res", getterOnly],
    "a non-writable slot": ["res", slot],
    "a frozen slot": ["out.res", { payload: {}, out: frozen }],
    "a sealed parent and a new key": ["out.res", { payload: {}, out: Object.seal({}) }],
    "a frozen parent and a new key": ["out.res", { payload: {}, out: Object.freeze({}) }],
    "a frozen message": ["payload", Object.freeze({ payload: {} })],
    "a frozen grandparent": ["a.b.c", { payload: {}, a: Object.freeze({}) }],
    "a non-extensible parent and a new key": ["out.res", { payload: {}, out: Object.preventExtensions({}) }],
    "an array with a non-writable length": ["a[1]", { payload: {}, a: fixedLength }],
    "a typed array": ["a[0]", { payload: {}, a: new Uint8Array(1) }],
    "a class instance": ["a.res", { payload: {}, a: new Box() }],
    "a function": ["a.res", { payload: {}, a() {} }],
    "a string": ["out.res", { payload: {}, out: "text" }],
    null: ["out.res", { payload: {}, out: null }],
    undefined: ["out.res", { payload: {}, out: undefined }],
  };
  const before = received.length;
  for (const [what, [outProp, msg]] of Object.entries(rejected)) {
    const { run, sent, calls } = start(make({ aws: "c", operation: "op", outProp }), msg);
    await run;
    assert.equal(calls[0][0].code, "INVALID_INPUT", what);
    assert.match(calls[0][0].message, new RegExp(`Cannot write the result to ${outProp.replace(/[[\]]/g, "\\$&")}`));
    assert.equal(sent.length, 0, what);
  }
  assert.equal(received.length, before, "no operation ran");
  assert.deepEqual(shared, { keep: 1 });
  assert.deepEqual(fixedLength, [1]);
  assert.deepEqual(frozen, { res: 1 });
});

test("a missing parent and an inherited name below it: INVALID_INPUT before the operation, msg unchanged", async () => {
  const before = received.length;
  for (const outProp of ["payload.toString", "payload.valueOf", "a.b.hasOwnProperty"]) {
    const msg = {};
    const { run, sent, calls } = start(make({ aws: "c", operation: "op", outProp }), msg);
    await run;
    assert.equal(calls[0][0].code, "INVALID_INPUT", outProp);
    assert.equal(sent.length, 0, outProp);
    assert.deepEqual(msg, {}, `${outProp}: no parent is created`);
  }
  assert.equal(received.length, before, "no operation ran");
});
