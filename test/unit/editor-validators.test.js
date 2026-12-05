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
const base = { region: "us-east-1", endpoint: "", credMode: "chain", profile: "dev" };
const arn = "arn:aws:iam::123456789012:role/name";
// The saved value of each field, and the fields that accept a whole-value ${NAME} (Node-RED replaces it at deploy).
const ENV_FIELDS = ["region", "endpoint", "profile", "roleArn", "externalId", "sessionName"];

test("aws3-config editor validators accept and reject what resolveSettings does", () => {
  const { defaults } = loadDef("core/nodes/aws3-config.html");
  const padded = [" ${NAME}", "${NAME} "]; // Node-RED does not replace these, so both sides reject them
  const cases = {
    region: [undefined, null, "", "  ", 5, ["us-east-1"], "us-east-1", " eu-west-1 ", ...padded],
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
      ...padded,
    ],
    credMode: [undefined, null, "", "chain", "profile", "keys", "KEYS", "other", 5],
    // The profile is required only in the mode profile. Another mode ignores it.
    profile: [[undefined, null, "", "  ", "dev", 5, ...padded], { credMode: "profile" }],
    "profile ": [[undefined, "", "dev", 5, ...padded], { credMode: "keys" }],
    roleArn: [undefined, null, "", "  ", arn, ` ${arn} `, "role", "arn:aws:iam::1:role/x", 5, ...padded],
    externalId: [undefined, "", "  ", "ab", "a", "a b", "ext/1:x@y", 5, ...padded],
    sessionName: [undefined, "", "  ", "ab", "a", "a/b", "x".repeat(64), "x".repeat(65), 5, ...padded],
    maxAttempts: [undefined, null, "", "3", 3, " 4 ", "10", 10, "1e1", 0, "0", 11, "2.5", 1.5, "x", true, [], [5]],
    retryMode: [undefined, null, "", "standard", "adaptive", "ADAPTIVE", "fast", 5],
  };
  for (const [key, entry] of Object.entries(cases)) {
    const [values, extra] = Array.isArray(entry[0]) ? entry : [entry, {}];
    const prop = key.trim();
    for (const value of values) {
      const config = { ...base, ...extra, [prop]: value };
      const runtime = runtimeAccepts(() => resolveSettings(config, creds));
      assert.equal(defaults[prop].validate.call(config, value), runtime, `${key}=${JSON.stringify(value)}`);
    }
  }
});

test("aws3-config editor validators accept a whole-value ${NAME}, which the runtime gets already replaced", () => {
  const { defaults } = loadDef("core/nodes/aws3-config.html");
  for (const prop of ENV_FIELDS) {
    assert.equal(defaults[prop].validate.call({ credMode: "profile" }, "${NAME}"), true, prop);
    // After Node-RED replaced the variable, the runtime validates the value. An unset variable stays as the text.
    assert.equal(
      runtimeAccepts(() => resolveSettings({ ...base, credMode: "profile", [prop]: "${NAME}" }, creds)),
      false,
      prop,
    );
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

test("aws3-config oneditprepare backfills credMode chain and retryMode standard for an imported flow", () => {
  const set = [];
  const dollar = () => ({ val: (v) => (v === undefined ? "" : set.push(v)), on() {}, toggle() {} });
  const def = loadDef("core/nodes/aws3-config.html", dollar);
  def.oneditprepare.call({ credMode: "" });
  assert.deepEqual(set, ["chain", "standard"]);
  set.length = 0;
  def.oneditprepare.call({ credMode: "keys", retryMode: "adaptive" });
  assert.deepEqual(set, [], "saved values are kept");
});
