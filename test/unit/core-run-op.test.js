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
  }
  behaviour = () => {
    throw new AwsNodeError("PARSE_ERROR", "static");
  };
  const { run, calls } = start(make({ aws: "c", operation: "op" }));
  await run;
  assert.equal(calls[0][0].code, "PARSE_ERROR");
});
