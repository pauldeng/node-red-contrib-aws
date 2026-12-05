"use strict";
// T3c pure logic: normalize, plain-object check, error wrapping, and the input/output/status contract (fake RED).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { setup } = require("../helpers/fake-red");
const { AwsNodeError, normalize } = require("@pauldeng/node-red-contrib-aws");
const { toAwsNodeError } = require("../../packages/core/lib/errors");
const { isPlainObject } = require("../../packages/core/lib/validate");

test("normalize: a __proto__ key stays an own data key and never sets the prototype", () => {
  const input = JSON.parse('{"$metadata":{},"__proto__":{"polluted":1},"Item":{"__proto__":{"x":2}}}');
  const out = normalize(input);
  for (const o of [out, out.Item]) assert.equal(Object.getPrototypeOf(o), Object.prototype);
  assert.deepEqual(Object.getOwnPropertyDescriptor(out, "__proto__").value, { polluted: 1 });
  assert.equal(out.polluted, undefined);
  assert.equal(out.Item.x, undefined);
  assert.ok(!("$metadata" in out));
});

test("normalize: $metadata, Uint8Array, Set, Date", () => {
  const backing = new Uint8Array([1, 2, 3, 4, 5]);
  const view = new Uint8Array(backing.buffer, 1, 3);
  const buf = Buffer.from("x");
  const when = new Date(0);
  const out = normalize({
    $metadata: { httpStatusCode: 200 },
    Item: { b: view, buf, s: new Set([new Uint8Array([9]), "a"]), when, n: [view], deep: { $metadata: 1 } },
    Count: 0,
    Nil: null,
  });
  assert.ok(!("$metadata" in out));
  assert.ok(Buffer.isBuffer(out.Item.b));
  assert.deepEqual([out.Item.b.byteOffset - backing.byteOffset, out.Item.b.byteLength], [1, 3]);
  assert.equal(out.Item.b.buffer, backing.buffer, "no copy");
  assert.equal(out.Item.buf, buf, "Buffer kept");
  assert.ok(Array.isArray(out.Item.s) && Buffer.isBuffer(out.Item.s[0]) && out.Item.s[1] === "a");
  assert.equal(out.Item.when, when);
  assert.ok(Buffer.isBuffer(out.Item.n[0]));
  assert.deepEqual(out.Item.deep, { $metadata: 1 }, "only the top level loses $metadata");
  assert.deepEqual([out.Count, out.Nil], [0, null]);
  assert.deepEqual(normalize({ a: 1 }), { a: 1 });
  assert.equal(normalize(undefined), undefined);
});

test("normalize: Uint8Array and Set from another vm realm (Function node) are converted", () => {
  const out = normalize({
    $metadata: {},
    b: vm.runInNewContext("new Uint8Array([1, 2])"),
    s: vm.runInNewContext("new Set(['a', new Uint8Array([3])])"),
  });
  assert.ok(Buffer.isBuffer(out.b));
  assert.deepEqual([...out.b], [1, 2]);
  assert.ok(Array.isArray(out.s) && out.s[0] === "a" && Buffer.isBuffer(out.s[1]));
});

test("toAwsNodeError: always an AwsNodeError with a non-empty string code, across realms", () => {
  const foreign = (src) => vm.runInNewContext(src);
  const code = (e) => toAwsNodeError(e).code;
  // Not a real Error: wrapped, never returned as is.
  const fake = { name: "AwsNodeError", code: "X" };
  assert.ok(toAwsNodeError(fake) instanceof AwsNodeError);
  assert.equal(code(fake), "AWS_ERROR");
  assert.equal(toAwsNodeError(fake).cause, fake);
  // Empty code is not usable.
  const empty = new AwsNodeError("", "m");
  assert.notEqual(toAwsNodeError(empty), empty);
  assert.equal(code(empty), "AWS_ERROR");
  // A real AwsNodeError passes unchanged, also from another realm.
  const own = new AwsNodeError("PARSE_ERROR", "m");
  assert.equal(toAwsNodeError(own), own);
  const foreignOwn = foreign('Object.assign(new Error("m"), { name: "AwsNodeError", code: "PARSE_ERROR" })');
  assert.equal(toAwsNodeError(foreignOwn), foreignOwn);
  // Other realm: code, AggregateError inner code, name with $metadata are kept.
  assert.equal(code(foreign('Object.assign(new Error("x"), { code: "ECONNREFUSED" })')), "ECONNREFUSED");
  assert.equal(
    code(foreign('new AggregateError([new Error("a"), Object.assign(new Error("b"), { code: "ETIMEDOUT" })], "m")')),
    "ETIMEDOUT",
  );
  assert.equal(
    code(foreign('Object.assign(new Error("x"), { name: "ResourceNotFoundException", $metadata: {} })')),
    "ResourceNotFoundException",
  );
  // A name that is not a string never becomes the code.
  assert.equal(code(Object.assign(new Error("x"), { name: 5, $metadata: {} })), "AWS_ERROR");
  assert.equal(code(Object.assign(new Error("x"), { name: "", $metadata: {} })), "AWS_ERROR");
  assert.equal(toAwsNodeError(foreign('new Error("x")')).cause.message, "x");
  assert.equal(code("a string"), "AWS_ERROR");
});

test("isPlainObject: same realm, other realm, null prototype, rejects the rest", () => {
  class Foo {}
  const yes = [
    {},
    { a: 1 },
    Object.create(null),
    vm.runInNewContext("({a: 1})"),
    vm.runInNewContext("Object.create(null)"),
  ];
  const no = [
    0,
    false,
    "",
    "s",
    [],
    Buffer.alloc(1),
    new Date(),
    new Map(),
    new Set(),
    new Foo(),
    () => 1,
    1n,
    Symbol("s"),
  ];
  for (const v of yes) assert.ok(isPlainObject(v));
  for (const v of no) assert.ok(!isPlainObject(v), String(typeof v));
  assert.ok(!isPlainObject(vm.runInNewContext("[]")));
  assert.ok(!isPlainObject(vm.runInNewContext("new Set()")));
  assert.ok(!isPlainObject(vm.runInNewContext("new (class A {})")));
});

class Cmd {
  constructor(input) {
    this.input = input;
  }
}
let behaviour = async (command) => ({ $metadata: { httpStatusCode: 200 }, echoed: command.input });
const cfgNode = { type: "aws3-config", client: () => ({ send: (command) => behaviour(command) }) };
const spec = {
  type: "aws3-test",
  client: class {},
  operations: { op: { command: Cmd, fields: { table: "TableName" } } },
};
const make = setup(spec, { c: cfgNode });
const send = async (node, msg) => {
  const sent = [];
  const calls = [];
  await node.handlers.input(
    msg,
    (m) => sent.push(m),
    (...args) => calls.push(args),
  );
  assert.equal(calls.length, 1, "done() called exactly once");
  return { sent, err: calls[0][0] };
};

test("payload matrix", async () => {
  const node = make({ aws: "c", operation: "op", table: "T" });
  for (const payload of [undefined, null, {}, vm.runInNewContext("({Key: 1})")]) {
    const { sent, err } = await send(node, { payload, topic: "t" });
    assert.equal(err, undefined);
    assert.equal(sent[0].topic, "t");
    assert.equal(sent[0].payload.echoed.TableName, "T");
  }
  class Foo {}
  for (const payload of ["s", 0, "", new Foo()]) {
    // the rule itself is the isPlainObject test
    const msg = { payload, topic: "t" };
    const { sent, err } = await send(node, msg);
    assert.equal(sent.length, 0);
    assert.ok(err instanceof AwsNodeError);
    assert.equal(err.code, "INVALID_INPUT");
    assert.deepEqual(Object.keys(msg), ["payload", "topic"]);
    assert.equal(msg.payload, payload, "msg unchanged on error");
  }
});

test("field fill and lock: the node value fills a missing key; a different message value needs allowOverride", async () => {
  const seen = [];
  behaviour = async (command) => (seen.push(command.input), {});
  // [config, payload, TableName that reaches the client, or "INVALID_INPUT"]
  const cases = [
    [{ table: "N" }, {}, "N"],
    [{ table: "N" }, { TableName: undefined }, "N"],
    [{ table: "N" }, { TableName: "N" }, "N"],
    [{ table: "N" }, { TableName: "P" }, "INVALID_INPUT"],
    [{ table: "N" }, { TableName: "" }, "INVALID_INPUT"],
    [{ table: "N" }, { TableName: null }, "INVALID_INPUT"],
    [{ table: "N", allowOverride: true }, { TableName: "P" }, "P"],
    [{ table: "N", allowOverride: true }, { TableName: "" }, ""],
    [{ table: "N", allowOverride: true }, { TableName: null }, null],
    [{ table: "N", allowOverride: false }, { TableName: "P" }, "INVALID_INPUT"],
    [{ table: "" }, { TableName: "P" }, "P"], // an empty node field takes the value from the message
    [{ table: "" }, {}, undefined],
    [{}, { TableName: "P" }, "P"],
    [{}, {}, undefined],
    [{ table: null }, { TableName: "P" }, "P"],
  ];
  for (const [config, payload, expected] of cases) {
    const original = { ...payload };
    const before = seen.length;
    const { err } = await send(make({ aws: "c", operation: "op", ...config }), { payload });
    const label = JSON.stringify([config, payload]);
    if (expected === "INVALID_INPUT") {
      assert.equal(err.code, "INVALID_INPUT", label);
      assert.equal(seen.length, before, "no request");
      assert.ok(!err.message.includes("P") && !err.message.includes('"N"'), "no value in the message");
      assert.match(err.message, /TableName/);
    } else {
      assert.equal(err, undefined, label);
      assert.equal(seen.at(-1).TableName, expected, label);
      assert.notEqual(seen.at(-1), payload, "shallow copy");
    }
    assert.deepEqual(payload, original, "caller payload not mutated");
  }
});

test("a resource field that is set and is not a string is INVALID_CONFIG; no request, the message cannot choose", async () => {
  let requests = 0;
  behaviour = async () => (requests++, {});
  for (const table of [5, 0, false, true, {}, ["T"]]) {
    const node = make({ aws: "c", operation: "op", table });
    const { err } = await send(node, { payload: { TableName: "P" } });
    assert.equal(err.code, "INVALID_CONFIG", JSON.stringify(table));
    assert.deepEqual(node.statuses.at(-1), { fill: "red", shape: "ring", text: "INVALID_CONFIG" });
  }
  assert.equal(requests, 0);
});

test("an input that cannot be read (a getter or a setter on the path or in the input) is INVALID_INPUT before the client is used", async () => {
  let requests = 0;
  behaviour = async () => (requests++, {});
  const throwing = () => {
    throw new Error("SECRET-boom");
  };
  const withAccessor = (target, key, accessor) => Object.defineProperty(target, key, { ...accessor, enumerable: true });
  const cases = {
    "a throwing getter on the path": [{ inProp: "req" }, withAccessor({}, "req", { get: throwing })],
    "a getter on the path that does not throw": [{ inProp: "req" }, withAccessor({}, "req", { get: () => ({}) })],
    "a getter on a parent": [{ inProp: "a.b" }, { a: withAccessor({}, "b", { get: () => ({}) }) }],
    "a throwing getter in the input": [{}, { payload: withAccessor({}, "field", { get: throwing }) }],
    "a getter in the input": [{}, { payload: withAccessor({}, "field", { get: () => 1 }) }],
    "a setter in the input": [{}, { payload: withAccessor({}, "field", { set() {} }) }],
    "a string parent": [{ inProp: "a.b" }, { a: "text" }],
  };
  for (const [what, [extra, msg]] of Object.entries(cases)) {
    const { err } = await send(make({ aws: "c", operation: "op", ...extra }), msg);
    assert.equal(err.code, "INVALID_INPUT", what);
    assert.ok(!err.message.includes("SECRET") && !err.cause, what);
  }
  assert.equal(requests, 0);
});

test("the debug line logs an outcome code only when it looks like a code; Catch gets the code as it is", async () => {
  const code = "SENTINEL\nforged line";
  behaviour = async () => {
    throw Object.assign(new Error("x"), { code });
  };
  const node = make({ aws: "c", operation: "op" });
  const { err } = await send(node, { payload: {} });
  assert.equal(err.code, code);
  assert.match(node.logs.at(-1), /^op ERROR \d+ ms, queued \d+ ms$/);
  assert.ok(node.logs.every((l) => !l.includes("SENTINEL")));
});

test("inProp and outProp: the input and the result use a msg property path", async () => {
  behaviour = async (command) => ({ echoed: command.input });
  const cfg = { aws: "c", operation: "op" };
  // [config, msg, where the result is, the input that the client got]
  const cases = [
    [{ inProp: "req", outProp: "res" }, { req: { K: 1 }, payload: "keep" }, (m) => m.res, { K: 1 }],
    [{ inProp: "a.b", outProp: "x.y" }, { a: { b: { K: 2 } } }, (m) => m.x.y, { K: 2 }],
    [{ inProp: "a[0]" }, { a: [{ K: 3 }] }, (m) => m.payload, { K: 3 }],
    [{ inProp: "msg.req" }, { req: { K: 4 } }, (m) => m.payload, { K: 4 }],
    [{ inProp: "", outProp: null }, { payload: { K: 5 } }, (m) => m.payload, { K: 5 }], // the defaults
    [{ inProp: "gone" }, {}, (m) => m.payload, {}], // an absent property is an empty input
    [{ inProp: "gone.deeper" }, {}, (m) => m.payload, {}], // also when a parent is absent
    [{ outProp: "a.b.c" }, { payload: {} }, (m) => m.a.b.c, {}], // missing parents are created
  ];
  for (const [config, msg, result, input] of cases) {
    const { sent, err } = await send(make({ ...cfg, ...config }), msg);
    assert.equal(err, undefined, JSON.stringify(config));
    assert.deepEqual(result(sent[0]).echoed, input, JSON.stringify(config));
  }
  const { sent, err } = await send(make({ ...cfg, inProp: "req" }), { req: "text", payload: {} });
  assert.equal(err.code, "INVALID_INPUT");
  assert.equal(err.message, "msg.req must be an object");
  assert.equal(sent.length, 0);
});

test("toAwsNodeError: code order for what the SDK and the runtime throw", () => {
  const aws = Object.assign(new Error("not found"), {
    name: "ResourceNotFoundException",
    $metadata: { httpStatusCode: 400 },
  });
  const nameOnly = Object.assign(new Error("x"), { name: "Custom" });
  const generic$ = Object.assign(new Error("x"), { $metadata: {} });
  const aggregate = new AggregateError(
    [new Error("a"), Object.assign(new Error("b"), { code: "ECONNREFUSED" })],
    "all",
  );
  const own = new AwsNodeError("PARSE_ERROR", "static");
  const cases = [
    [own, "PARSE_ERROR", own],
    [aws, "ResourceNotFoundException", aws],
    [Object.assign(new Error("m"), { code: "ECONNREFUSED" }), "ECONNREFUSED"],
    [Object.assign(new Error("m"), { code: "E1", name: "Named", $metadata: {} }), "E1"],
    [Object.assign(new Error("m"), { code: 42 }), "AWS_ERROR"],
    [Object.assign(new Error("m"), { code: "" }), "AWS_ERROR"],
    [aggregate, "ECONNREFUSED", aggregate],
    [new AggregateError([new Error("a")], "all"), "AWS_ERROR"],
    [nameOnly, "Custom", nameOnly],
    [generic$, "Error", generic$],
    [new Error("plain"), "AWS_ERROR"],
    [new TypeError("t"), "AWS_ERROR"],
    ["a string", "AWS_ERROR"],
    [undefined, "AWS_ERROR"],
    [{ code: "FAKE", message: "m" }, "AWS_ERROR"],
  ];
  for (const [thrown, code, cause] of cases) {
    const err = toAwsNodeError(thrown);
    assert.ok(err instanceof AwsNodeError, String(thrown));
    assert.equal(err.code, code, String(thrown));
    if (thrown === own) assert.equal(err, own, "AwsNodeError passes unchanged");
    else assert.equal(err.cause, thrown);
    assert.equal(typeof err.message, "string");
    if (cause === undefined && !(thrown instanceof Error)) assert.equal(err.message, "Operation failed");
  }
});

test("status: only on a code change, cleared by the first success; a latched error is announced once", async () => {
  const node = make({ aws: "c", operation: "op" });
  const run = async (fn) => {
    behaviour = fn;
    const msg = { payload: {} };
    const res = await send(node, msg);
    if (res.err) assert.deepEqual(msg, { payload: {} }, "msg unchanged on an operation error");
    return res;
  };
  const fail = (code) => async () => {
    throw new AwsNodeError(code, "m");
  };
  const ok = async () => ({});
  await run(ok);
  assert.deepEqual(node.statuses, [{}], "startup clears the status; an initial success adds nothing");
  await run(fail("A"));
  await run(fail("A"));
  await run(fail("B"));
  await run(fail("B"));
  await run(ok);
  await run(ok);
  await run(fail("B"));
  assert.deepEqual(node.statuses, [
    {},
    { fill: "red", shape: "ring", text: "A" },
    { fill: "red", shape: "ring", text: "B" },
    {},
    { fill: "red", shape: "ring", text: "B" },
  ]);
  await send(node, { payload: 0 }); // INVALID_INPUT is an error code too
  assert.deepEqual(node.statuses.at(-1), { fill: "red", shape: "ring", text: "INVALID_INPUT" });
  // A latched startup error is announced once, not per message.
  const latched = make({ aws: "ghost", operation: "op" });
  assert.deepEqual(latched.statuses, [{ fill: "red", shape: "ring", text: "NO_CONFIG" }]);
  for (let i = 0; i < 2; i++) assert.equal((await send(latched, { payload: {} })).err.code, "NO_CONFIG");
  assert.equal(latched.statuses.length, 1);
});

test("toAwsNodeError: the first inner code of an AggregateError wins; later ones are not read", () => {
  let reads = 0;
  const later = Object.defineProperty(new Error("c"), "code", { get: () => (reads++, "LATER") });
  const throwing = Object.defineProperty(new Error("t"), "code", {
    get() {
      throw new Error("getter");
    },
  });
  const first = Object.assign(new Error("b"), { code: "FIRST" });
  assert.equal(toAwsNodeError(new AggregateError([throwing, new Error("a"), first, later], "all")).code, "FIRST");
  assert.equal(reads, 0);
});
