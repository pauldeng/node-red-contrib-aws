"use strict";
// Probe 4: the tarballs from `npm pack`, installed into a Node-RED outside the repo. Release tier, not in the PR gate.
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { createHost, editorNodes } = require("./host");
const { startTarget, skipReason } = require("../helpers/aws-target");

const run = promisify(execFile);
const CORE = "@pauldeng/node-red-contrib-aws";
const stack = new AsyncDisposableStack();
let host, t;
before(async () => {
  host = await createHost();
  stack.defer(host.cleanup);
  t = await startTarget();
  stack.defer(t.stop);
});
after(() => stack.disposeAsync());

// Per package: files that must be in the tarball, and the only other paths that may be there.
const COMMON = /^(package\.json|README\.md|CHANGELOG\.md|LICENSE)$/;
const CONTENT = {
  core: {
    required: [
      "index.js",
      "lib/run.js",
      "test-kit/index.js",
      "test-kit/node-red.js",
      "test-kit/editor.js",
      "nodes/aws3-config.js",
      "nodes/aws3-config.html",
      "templates/service-node.html",
    ],
    allowed:
      /^(index\.js|lib\/[\w-]+\.js|test-kit\/[\w-]+\.js|nodes\/aws3-config\.(js|html)|templates\/service-node\.html)$/,
  },
  dynamodb: {
    required: [
      "nodes/aws3-dynamodb.js",
      "nodes/aws3-dynamodb.html",
      "nodes/icons/aws3-dynamodb.svg",
      "examples/01-put-and-get.json",
    ],
    allowed: /^(nodes\/aws3-dynamodb\.(js|html)|nodes\/icons\/aws3-dynamodb\.svg|examples\/[\w-]+\.json)$/,
  },
  secrets: {
    required: [
      "nodes/aws3-secrets-manager.js",
      "nodes/aws3-secrets-manager.html",
      "nodes/icons/aws3-secrets-manager.svg",
      "examples/01-create-and-get-secret.json",
    ],
    allowed:
      /^(nodes\/aws3-secrets-manager\.(js|html)|nodes\/icons\/aws3-secrets-manager\.svg|examples\/[\w-]+\.json)$/,
  },
};

test("each tarball holds the required files and no others", async () => {
  for (const [key, tgz] of Object.entries(host.tgz)) {
    const { stdout } = await run("tar", ["-tzf", tgz]);
    const files = stdout
      .trim()
      .split("\n")
      .filter((f) => !f.endsWith("/"))
      .map((f) => f.replace(/^package\//, ""));
    const { required, allowed } = CONTENT[key];
    assert.deepEqual(
      required.filter((f) => !files.includes(f)),
      [],
      `${key}: missing files`,
    );
    assert.deepEqual(
      files.filter((f) => !COMMON.test(f) && !allowed.test(f)),
      [],
      `${key}: unexpected files`,
    );
    assert.ok(files.includes("package.json"), `${key}: package.json`);
  }
});

describe("core and service tarballs together", () => {
  let nr;
  before(async () => {
    const ud = await host.userDir();
    await host.install(ud, Object.values(host.tgz));
    nr = await host.start(ud, { env: t.childEnv });
  });
  after(() => nr?.stop());

  test("all types load with editor HTML", async () => {
    const ed = await editorNodes(nr);
    for (const type of ["aws3-config", "aws3-dynamodb", "aws3-secrets-manager"]) {
      assert.ok(ed.types.includes(type), `${type} in /nodes`);
      assert.ok(ed.hasEditor(type), `${type} editor HTML`);
    }
  });

  test("deploy: DynamoDB put then get", { skip: skipReason() }, async () => {
    const table = await t.createTable({
      TableName: t.name("release"),
      KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
      AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
    });
    await nr.deploy([
      { id: "tab1", type: "tab", label: "t" },
      { id: "cfg1", type: "aws3-config", region: t.region, endpoint: t.endpoint ?? "" },
      {
        id: "inj1",
        type: "inject",
        z: "tab1",
        payload: '{"Item":{"id":"a","n":7}}',
        payloadType: "json",
        wires: [["put1"]],
      },
      { id: "put1", type: "aws3-dynamodb", z: "tab1", aws: "cfg1", operation: "put", table, wires: [["chg1"]] },
      {
        id: "chg1",
        type: "change",
        z: "tab1",
        rules: [{ t: "set", p: "payload", pt: "msg", to: '{"Key":{"id":"a"},"ConsistentRead":true}', tot: "json" }],
        wires: [["get1"]],
      },
      { id: "get1", type: "aws3-dynamodb", z: "tab1", aws: "cfg1", operation: "get", table, wires: [["dbg1"]] },
      { id: "dbg1", type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
    ]);
    const seen = nr.waitForDebug((d) => d.id === "dbg1");
    await nr.inject("inj1");
    assert.deepEqual((await seen).msg.Item, { id: "a", n: 7 });
  });
});

test("service alone (no core) fails clearly and Node-RED keeps running; core added later and restart loads it", async () => {
  const ud = await host.userDir();
  await host.install(ud, [host.tgz.dynamodb], { legacyPeerDeps: true });
  const nr = await host.start(ud, { env: t.childEnv });
  try {
    const ed = await editorNodes(nr);
    assert.ok(!ed.types.includes("aws3-dynamodb"), "service must not load without core");
    const failed = ed.modules.find((m) => m.module === "@pauldeng/node-red-contrib-aws-dynamodb");
    assert.equal(failed?.err?.code, "MODULE_NOT_FOUND", "the /nodes error is a missing module");
    assert.ok(
      nr.lines.some((l) => l.includes(CORE) && /Cannot find module|Error/i.test(l)),
      "the log names the missing module",
    );
    assert.equal(nr.child.exitCode, null, "Node-RED keeps running");
  } finally {
    await nr.stop();
  }

  await host.install(ud, [host.tgz.core]);
  const again = await host.start(ud, { env: t.childEnv });
  try {
    const loaded = await editorNodes(again);
    for (const type of ["aws3-config", "aws3-dynamodb"]) {
      assert.ok(loaded.types.includes(type), `${type} in /nodes`);
      assert.ok(loaded.hasEditor(type), `${type} editor HTML`);
    }
  } finally {
    await again.stop();
  }
});

test("plain npm install of the service installs the core peer; aws3-config is visible in the editor", async () => {
  // Core is in no registry yet, so an override points the peer to the tarball. The user package.json lists only the service.
  const ud = await host.userDir({ [CORE]: host.tgz.core });
  await host.install(ud, [host.tgz.dynamodb]);
  const pkg = JSON.parse(await readFile(path.join(ud, "package.json"), "utf8"));
  assert.deepEqual(Object.keys(pkg.dependencies), ["@pauldeng/node-red-contrib-aws-dynamodb"]);
  const nr = await host.start(ud, { env: t.childEnv });
  try {
    const ed = await editorNodes(nr);
    for (const type of ["aws3-config", "aws3-dynamodb"]) {
      assert.ok(ed.types.includes(type), `${type} in /nodes (not hidden)`);
      assert.ok(ed.hasEditor(type), `${type} editor HTML`);
    }
  } finally {
    await nr.stop();
  }
});
