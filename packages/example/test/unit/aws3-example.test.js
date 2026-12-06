"use strict";
// The pure helpers of nodes/aws3-example.js. The node file exports them, so a test calls them directly: it does not
// reach into registerService or the spec. Branches that a flow reaches are tested in test/runtime. A unit test
// with a fake client is for a branch that the service cannot produce.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { checkService } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { allPagesOf, maxPagesOf, requireStore, listItems } = require("../../nodes/aws3-example");

const root = path.join(__dirname, "../..");

const invalidConfig = { name: "AwsNodeError", code: "INVALID_CONFIG" };

// No Node-RED and no flow: this test passes as soon as the editor part and the runtime part agree.
test("the editor part and the runtime part agree", () => {
  const { type, spec } = checkService({
    nodeFile: path.join(root, "nodes/aws3-example.js"),
    htmlFile: path.join(root, "nodes/aws3-example.html"),
  });
  assert.equal(type, "aws3-example");
  assert.deepEqual(Object.keys(spec.operations), ["echo", "getItem", "putItem", "listItems"]);
});

test("allPagesOf: true, false, or absent", () => {
  assert.equal(allPagesOf({}), false);
  assert.equal(allPagesOf({ allPages: false }), false);
  assert.equal(allPagesOf({ allPages: true }), true);
});

test("allPagesOf: anything else is INVALID_CONFIG (an imported flow can hold a string)", () => {
  for (const allPages of ["true", "false", "", 1, 0, null, {}, []]) {
    assert.throws(() => allPagesOf({ allPages }), invalidConfig, String(allPages));
  }
});

test("maxPagesOf: an integer from 1 to 100, absent means 10, and the editor saves a string", () => {
  assert.equal(maxPagesOf({}), 10);
  assert.equal(maxPagesOf({ maxPages: "" }), 10);
  assert.equal(maxPagesOf({ maxPages: "3" }), 3);
  assert.equal(maxPagesOf({ maxPages: 100 }), 100);
  for (const maxPages of [0, 101, 1.5, "abc", {}]) assert.throws(() => maxPagesOf({ maxPages }), invalidConfig);
});

test("requireStore: the store is required, and Override is never allowed", () => {
  requireStore({ storeId: "store-a" });
  requireStore({ storeId: "store-a", allowOverride: false });
  for (const config of [{}, { storeId: "" }, { storeId: 1 }, { storeId: "store-a", allowOverride: true }]) {
    assert.throws(() => requireStore(config), invalidConfig);
  }
});

// A fake client records each call. This one checks what only a fake can see: each call gets the abort signal.
test("listItems passes the signal to each SDK call", async () => {
  const signals = [];
  const pages = [
    { Items: [1], NextToken: "1", $metadata: {} },
    { Items: [2], $metadata: {} },
  ];
  const client = {
    send: async (_command, options) => {
      signals.push(options.abortSignal);
      return pages.shift();
    },
  };
  const signal = new AbortController().signal;
  const out = await listItems({ client, input: {}, config: { allPages: true }, signal });
  assert.deepEqual(out, { Items: [1, 2], Count: 2 });
  assert.deepEqual(signals, [signal, signal]);
});
