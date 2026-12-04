"use strict";
// A service package written outside this repo (fixtures/sts, built from docs/SERVICE_PACKAGE.md and the template only)
// runs next to the core tarball in a clean Node-RED.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { cp, readFile } = require("node:fs/promises");
const path = require("node:path");
const { createHost, editorNodes, ROOT } = require("./host");
const { startTarget, skipReason } = require("../helpers/aws-target");

const FIXTURE = path.join(__dirname, "fixtures/sts");
const stack = new AsyncDisposableStack();
let host, t, nr, ud;
before(async () => {
  host = await createHost();
  stack.defer(host.cleanup);
  t = await startTarget();
  stack.defer(t.stop);
  const copy = path.join(host.dir, "sts");
  await cp(FIXTURE, copy, { recursive: true });
  const sts = await host.pack(copy);
  ud = await host.userDir();
  await host.install(ud, [host.tgz.core, sts]);
  nr = await host.start(ud, { env: t.childEnv });
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

test("fixture pins the SDK version of the repo, and the install holds one @aws-sdk/core", async () => {
  const sdk = require(path.join(ROOT, "packages/core/package.json")).dependencies["@aws-sdk/credential-providers"];
  const fixture = JSON.parse(await readFile(path.join(FIXTURE, "package.json"), "utf8"));
  assert.equal(fixture.dependencies["@aws-sdk/client-sts"], sdk);
  const tree = JSON.parse(await host.npm(ud, ["ls", "@aws-sdk/core", "--all", "--json"]));
  const versions = new Set();
  const walk = (deps = {}) =>
    Object.entries(deps).forEach(([name, d]) => {
      if (name === "@aws-sdk/core" && typeof d.version === "string") versions.add(d.version);
      walk(d.dependencies);
    });
  walk(tree.dependencies);
  assert.equal(versions.size, 1, `versions: ${[...versions]}`);
});

test("aws3-sts loads next to core with its editor HTML", async () => {
  const ed = await editorNodes(nr);
  for (const type of ["aws3-config", "aws3-sts"]) {
    assert.ok(ed.types.includes(type), `${type} in /nodes`);
    assert.ok(ed.hasEditor(type), `${type} editor HTML`);
  }
});

test("getCallerIdentity returns the caller identity", { skip: skipReason() }, async () => {
  // The example flow of the package, with the region and endpoint of the test target.
  const flow = JSON.parse(await readFile(path.join(FIXTURE, "examples/getCallerIdentity.json"), "utf8"));
  const cfg = flow.find((n) => n.type === "aws3-config");
  Object.assign(cfg, { region: t.region, endpoint: t.endpoint ?? "" });
  const inject = flow.find((n) => n.type === "inject");
  const debug = flow.find((n) => n.type === "debug");
  await nr.deploy(flow);
  const seen = nr.waitForDebug((d) => d.id === debug.id);
  await nr.inject(inject.id);
  const { msg } = await seen;
  assert.match(msg.Account, /^\d{12}$/);
  assert.match(msg.Arn, /^arn:/);
  assert.equal(msg.$metadata, undefined);
});
