"use strict";
// registerService validates the spec at registration: an author error is a TypeError that names the bad key.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { registerService, API_VERSION } = require("@pauldeng/node-red-contrib-aws");

const good = () => ({ type: "aws3-x", client: class {}, operations: { op: { command: class {} } } });
const register = (spec) => {
  const types = [];
  registerService({ nodes: { registerType: (...args) => types.push(args) } }, spec);
  return types;
};

test("a valid spec registers once and the constructor carries the spec", () => {
  const spec = { ...good(), apiVersion: API_VERSION, wrapClient: (c) => c };
  spec.operations.run = { run: async () => 1, fields: { a: "A" }, validate: () => {} };
  const types = register(spec);
  assert.equal(API_VERSION, 1);
  assert.equal(types.length, 1);
  assert.equal(types[0][0], "aws3-x");
  assert.equal(types[0][1].spec, spec);
  assert.equal(Object.keys(types[0][1]).includes("spec"), false);
});

const rejects = {
  "apiVersion: 0": [{ apiVersion: 0 }, /apiVersion/],
  "apiVersion: 1.5": [{ apiVersion: 1.5 }, /apiVersion/],
  'apiVersion: "1"': [{ apiVersion: "1" }, /apiVersion/],
  "apiVersion: 2": [
    { apiVersion: 2 },
    /apiVersion is 2, but this core package supports up to 1: update the core package/,
  ],
  "type empty": [{ type: "" }, /type/],
  "type number": [{ type: 5 }, /type/],
  "client missing": [{ client: undefined }, /client/],
  "wrapClient string": [{ wrapClient: "x" }, /wrapClient/],
  "operations missing": [{ operations: undefined }, /operations/],
  "operations empty": [{ operations: {} }, /operations/],
  "operation neither": [{ operations: { op: {} } }, /operations\.op .*exactly one of command or run/],
  "operation both": [{ operations: { op: { command: class {}, run: async () => 1 } } }, /operations\.op/],
  "run string": [{ operations: { op: { run: "fn" } } }, /operations\.op/],
  "operation null": [{ operations: { op: null } }, /operations\.op must be an object/],
  "command object": [{ operations: { op: { command: {} } } }, /operations\.op/],
  "fields array": [{ operations: { op: { command: class {}, fields: ["a"] } } }, /operations\.op\.fields/],
  "fields empty string": [{ operations: { op: { command: class {}, fields: { a: "" } } } }, /operations\.op\.fields/],
  "fields number": [{ operations: { op: { command: class {}, fields: { a: 1 } } } }, /operations\.op\.fields/],
  "validate string": [{ operations: { op: { command: class {}, validate: "x" } } }, /operations\.op\.validate/],
};
test("registerService rejects a bad spec with a TypeError that names the key, before registerType", () => {
  for (const [name, [patch, message]] of Object.entries(rejects)) {
    const types = [];
    const RED = { nodes: { registerType: (...args) => types.push(args) } };
    assert.throws(
      () => registerService(RED, { ...good(), ...patch }),
      (err) => err instanceof TypeError && message.test(err.message),
      name,
    );
    assert.equal(types.length, 0, name);
  }
  for (const spec of [undefined, null, "aws3-x", [], () => {}]) {
    assert.throws(
      () => registerService({ nodes: { registerType() {} } }, spec),
      /registerService: spec must be an object/,
    );
  }
});
