"use strict";
// check-package.mjs (part of node-red-aws-check) on small temp packages: the core peer rule and the engines floor.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const SCRIPT = path.join(__dirname, "../../packages/core/test-kit/check-package.mjs");
const CORE = "@pauldeng/node-red-contrib-aws";

// A package with one node file that registers `type`. `pkg` replaces keys of the default package.json.
function check(type, pkg, args = []) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "check-package-"));
  try {
    mkdirSync(path.join(dir, "nodes"));
    writeFileSync(
      path.join(dir, "nodes/n.js"),
      `module.exports = (RED) => RED.nodes.registerType("${type}", function () {});`,
    );
    writeFileSync(
      path.join(dir, "nodes/n.html"),
      `<script type="text/javascript">RED.nodes.registerType("${type}", { defaults: {} });</script>` +
        `<script type="text/html" data-template-name="${type}"></script>` +
        `<script type="text/html" data-help-name="${type}"></script>`,
    );
    for (const f of ["README.md", "LICENSE"]) writeFileSync(path.join(dir, f), "x\n");
    const base = {
      name: "@scope/pkg",
      version: "1.0.0",
      license: "MIT",
      repository: "https://example.invalid/repo",
      keywords: ["node-red"],
      engines: { node: ">=24" },
      "node-red": { version: ">=5.0.0", nodes: { n: "nodes/n.js" } },
      peerDependencies: { [CORE]: "^0.1.0" },
    };
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ ...base, ...pkg }));
    const r = spawnSync(process.execPath, [SCRIPT, ...args, dir], { encoding: "utf8" });
    return { status: r.status, fails: r.stdout.split("\n").filter((l) => l.startsWith("FAIL")) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("a service package with the core peer and engines >=24 passes", () => {
  assert.deepEqual(check("aws3-x", {}), { status: 0, fails: [] });
});

test("core in dependencies fails, also when it is in peerDependencies", () => {
  const { status, fails } = check("aws3-x", { dependencies: { [CORE]: "0.1.0" } });
  assert.equal(status, 1);
  assert.deepEqual(fails, [`FAIL PEER ${CORE} is in dependencies: move it to peerDependencies`]);
});

test("a file: core in devDependencies warns, and fails with --release", () => {
  const pkg = { devDependencies: { [CORE]: "file:../core.tgz" } };
  assert.deepEqual(check("aws3-x", pkg), { status: 0, fails: [] });
  assert.deepEqual(check("aws3-x", pkg, ["--release"]), {
    status: 1,
    fails: [`FAIL DEV ${CORE} in devDependencies is file:../core.tgz: use the registry version before a release`],
  });
});

test("a service package without the core peer fails", () => {
  const { status, fails } = check("aws3-x", { peerDependencies: undefined });
  assert.equal(status, 1);
  assert.deepEqual(fails, [`FAIL PEER ${CORE} must be in peerDependencies`]);
});

test("core itself (it registers only aws3-config) needs no peer", () => {
  assert.deepEqual(check("aws3-config", { peerDependencies: undefined }), { status: 0, fails: [] });
});

for (const node of [">=22", ">=24 || >=18", "*", undefined]) {
  test(`engines.node ${node} fails`, () => {
    const { status, fails } = check("aws3-x", { engines: node && { node } });
    assert.equal(status, 1);
    assert.equal(fails.length, 1);
    assert.match(fails[0], /^FAIL P07 engines\.node must be ">=24"/);
  });
}
