"use strict";
// Our own service packages pass the same test-kit check that a third-party package uses.
const { test } = require("node:test");
const path = require("node:path");
const { checkService } = require("@pauldeng/node-red-contrib-aws/test-kit");

for (const [dir, name] of [
  ["dynamodb", "aws3-dynamodb"],
  ["secrets-manager", "aws3-secrets-manager"],
]) {
  test(`${name}: checkService`, () => {
    const base = path.join(__dirname, "../../packages", dir, "nodes", name);
    checkService({ nodeFile: `${base}.js`, htmlFile: `${base}.html` });
  });
}
