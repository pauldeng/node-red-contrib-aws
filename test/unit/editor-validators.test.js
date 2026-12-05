"use strict";
// Editor validators (HTML) against the runtime rules (lib/validate.js): one case table, both implementations.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadEditorDef } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { resolveSettings } = require("../../packages/core/lib/validate");

const loadDef = (file, dollar) => loadEditorDef(path.join(__dirname, "../../packages", file), dollar);
const runtimeAccepts = (fn) => {
  try {
    fn();
    return true;
  } catch (err) {
    assert.equal(err.code, "INVALID_CONFIG");
    return false;
  }
};
const creds = { accessKeyId: "id", secretAccessKey: "secret" };
const base = { region: "us-east-1", endpoint: "", credMode: "chain" };

test("aws3-config editor validators accept and reject what resolveSettings does", () => {
  const { defaults } = loadDef("core/nodes/aws3-config.html");
  const cases = {
    region: [undefined, null, "", "  ", 5, ["us-east-1"], "us-east-1", " eu-west-1 "],
    endpoint: [
      undefined,
      null,
      "",
      "  ",
      "http://localhost:4566",
      " https://aws.example.com ",
      "ftp://x",
      "not a url",
      "http://user:pw@host",
      "http://user@host",
      "http://host/?token=x",
      "http://host/?",
      "http://host#",
      "http://host/#frag",
      "http://host/a%3Fb",
      5,
      ["http://x"],
    ],
    credMode: [undefined, null, "", "chain", "keys", "KEYS", "other", 5],
  };
  for (const [prop, values] of Object.entries(cases)) {
    for (const value of values) {
      const runtime = runtimeAccepts(() => resolveSettings({ ...base, [prop]: value }, creds));
      assert.equal(defaults[prop].validate(value), runtime, `${prop}=${JSON.stringify(value)}`);
    }
  }
});

test("the service template: the validators do not throw for an operation that is a key of Object.prototype", () => {
  const { defaults } = loadEditorDef(path.join(__dirname, "../../packages/core/templates/service-node.html"));
  for (const operation of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
    assert.equal(defaults.operation.validate(operation), false, operation);
    assert.equal(defaults.verbose.validate.call({ operation }, "yes"), true, operation);
  }
  assert.equal(defaults.verbose.validate.call({ operation: "describe" }, "yes"), false);
  assert.equal(defaults.verbose.validate.call({ operation: "remove" }, "yes"), true);
});

test("aws3-config oneditprepare backfills credMode chain for an imported flow", () => {
  const set = [];
  const dollar = () => ({ val: (v) => (v === undefined ? "" : set.push(v)), on() {}, toggle() {} });
  const def = loadDef("core/nodes/aws3-config.html", dollar);
  def.oneditprepare.call({ credMode: "" });
  assert.deepEqual(set, ["chain"]);
  set.length = 0;
  def.oneditprepare.call({ credMode: "keys" });
  assert.deepEqual(set, [], "a saved mode is kept");
});
