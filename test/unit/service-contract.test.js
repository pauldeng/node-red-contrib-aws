"use strict";
// Our own service packages pass the same test-kit check that a third-party package uses.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { checkService, loadEditorDef } = require("@pauldeng/node-red-contrib-aws/test-kit");

for (const [dir, name] of [
  ["dynamodb", "aws3-dynamodb"],
  ["secrets-manager", "aws3-secrets-manager"],
  ["s3", "aws3-s3"],
]) {
  test(`${name}: checkService`, () => {
    const base = path.join(__dirname, "../../packages", dir, "nodes", name);
    checkService({ nodeFile: `${base}.js`, htmlFile: `${base}.html` });
  });
}

test("the service-node template (the base of a third-party node) loads and has valid defaults", () => {
  const def = loadEditorDef(path.join(__dirname, "../../packages/core/templates/service-node.html"));
  for (const name of ["name", "aws", "operation", "timeout", "inProp", "outProp"]) assert.ok(def.defaults[name], name);
  assert.equal(def.defaults.operation.validate.call({}, "describe"), true);
  for (const bad of ["toString", "__proto__", "constructor", "hasOwnProperty", ""])
    assert.equal(def.defaults.operation.validate.call({}, bad), false, bad);
});
