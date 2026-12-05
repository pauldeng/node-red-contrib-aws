"use strict";
// A service package written outside this repo (fixtures/sts, built from docs/SERVICE_PACKAGE.md and the template only)
// runs next to the core tarball in a clean Node-RED.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { cp, readFile, stat, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { createRequire } = require("node:module");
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

// The test of the fixture uses only the test kit. It runs in a project that has the core TARBALL, not the workspace.
test("the own tests of the fixture pass with the test kit of the core tarball", async () => {
  const project = path.join(host.dir, "sts-project");
  await cp(FIXTURE, project, { recursive: true });
  const nodeRed = require(path.join(ROOT, "package.json")).devDependencies["node-red"];
  await host.install(project, [host.tgz.core, `node-red@${nodeRed}`]);
  const kit = path.join(project, "node_modules/@pauldeng/node-red-contrib-aws/test-kit/index.js");
  assert.ok(await stat(kit), "the kit comes from the installed tarball");
  const env = { NODE_TEST_CONTEXT: undefined, ...t.childEnv, ...(t.endpoint && { AWS_ENDPOINT_URL: t.endpoint }) };
  const out = await host.npm(project, ["test"], env);
  assert.match(out, t.endpoint ? /pass 2\b/ : /pass 1\b/); // without a local endpoint the runtime test is skipped
  assert.match(out, /fail 0\b/);
  if (t.endpoint) assert.match(out, /skipped 0\b/, "the runtime test ran");
});

// The example flow of the package, with the region and endpoint of the test target.
async function callerIdentity(node) {
  const flow = JSON.parse(await readFile(path.join(FIXTURE, "examples/getCallerIdentity.json"), "utf8"));
  const cfg = flow.find((n) => n.type === "aws3-config");
  Object.assign(cfg, { region: t.region, endpoint: t.endpoint ?? "" });
  const inject = flow.find((n) => n.type === "inject");
  const debug = flow.find((n) => n.type === "debug");
  await node.deploy(flow);
  const seen = node.waitForDebug((d) => d.id === debug.id);
  await node.inject(inject.id);
  return (await seen).msg;
}

test("getCallerIdentity returns the caller identity", { skip: skipReason() }, async () => {
  const msg = await callerIdentity(nr);
  assert.match(msg.Account, /^\d{12}$/);
  assert.match(msg.Arn, /^arn:/);
  assert.equal(msg.$metadata, undefined);
});

test("a service with another @aws-sdk/client-sts version than core still works", { skip: skipReason() }, async () => {
  // A third party may use a range for the SDK. Here the fixture asks for the release before the pin of core (for example 3.1185.0 -> 3.1184.0).
  const sdk = require(path.join(ROOT, "packages/core/package.json")).dependencies["@aws-sdk/credential-providers"];
  const older = sdk.replace(/\.(\d+)\.\d+$/, (_, minor) => `.${Number(minor) - 1}.0`); // the AWS SDK releases a new minor each time
  assert.notEqual(older, sdk);
  const copy = path.join(host.dir, "sts-older");
  await cp(FIXTURE, copy, { recursive: true });
  const pkgFile = path.join(copy, "package.json");
  const pkg = JSON.parse(await readFile(pkgFile, "utf8"));
  pkg.dependencies["@aws-sdk/client-sts"] = older;
  await writeFile(pkgFile, JSON.stringify(pkg));
  const ud2 = await host.userDir();
  await host.install(ud2, [host.tgz.core, await host.pack(copy)]);
  // Core pins its own client-sts, so npm may keep the service copy nested: resolve it from the service package.
  const fromService = createRequire(path.join(ud2, "node_modules", pkg.name, "package.json"));
  const installed = JSON.parse(await readFile(fromService.resolve("@aws-sdk/client-sts/package.json"), "utf8"));
  assert.equal(installed.version, older, "the service uses its own SDK version");
  const nr2 = await host.start(ud2, { env: t.childEnv });
  try {
    const msg = await callerIdentity(nr2);
    assert.match(msg.Account, /^\d{12}$/);
  } finally {
    await nr2.stop();
  }
});
