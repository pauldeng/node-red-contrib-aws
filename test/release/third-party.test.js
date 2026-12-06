"use strict";
// The template packages/example, copied out of the repo as a third party would, runs next to the core tarball in a
// clean Node-RED, and its own tests (check, unit, runtime) pass with the test kit of the core TARBALL.
// packages/example/GUIDE.md is the guide for such a package. The example has a local stand-in client: no AWS.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { cp, readFile, stat } = require("node:fs/promises");
const path = require("node:path");
const { createHost, editorNodes, ROOT } = require("./host");

const EXAMPLE = path.join(ROOT, "packages/example");
// A copy as a developer starts it: the sources, without local install or test output.
const copyExample = (to) =>
  cp(EXAMPLE, to, { recursive: true, filter: (src) => !/[/\\](node_modules|test-results)$/.test(src) });
const stack = new AsyncDisposableStack();
let host, nr, ud;
before(async () => {
  host = await createHost();
  stack.defer(host.cleanup);
  const copy = path.join(host.dir, "example");
  await copyExample(copy);
  const tgz = await host.pack(copy);
  ud = await host.userDir();
  await host.install(ud, [host.tgz.core, tgz]);
  nr = await host.start(ud);
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

test("aws3-example loads next to core with its editor HTML", async () => {
  const ed = await editorNodes(nr);
  for (const type of ["aws3-config", "aws3-example"]) {
    assert.ok(ed.types.includes(type), `${type} in /nodes`);
    assert.ok(ed.hasEditor(type), `${type} editor HTML`);
  }
});

// The flow comes from the INSTALLED tarball: an examples/ folder that is missing from "files" fails here.
test("the example flow of the installed tarball deploys and runs", async () => {
  const file = path.join(ud, "node_modules/@pauldeng/node-red-contrib-aws-example/examples/01-echo-and-get.json");
  await nr.deploy(JSON.parse(await readFile(file, "utf8")));
  const seen = nr.waitForDebug((d) => d.id === "ex-debug");
  await nr.inject("ex-inject-echo");
  assert.deepEqual((await seen).msg, { Message: "hello" });
});

// npm test of the example: node-red-aws-check (the bin of core), then its unit and runtime tests.
test("the own tests of the example pass with the test kit of the core tarball", async () => {
  const project = path.join(host.dir, "example-project");
  await copyExample(project);
  const nodeRed = require(path.join(ROOT, "package.json")).devDependencies["node-red"];
  await host.install(project, [host.tgz.core, `node-red@${nodeRed}`]);
  const kit = path.join(project, "node_modules/@pauldeng/node-red-contrib-aws/test-kit/index.js");
  assert.ok(await stat(kit), "the kit comes from the installed tarball");
  const out = await host.npm(project, ["test"], { NODE_TEST_CONTEXT: undefined });
  assert.match(out, /0 failed check\(s\)/, "node-red-aws-check passed");
  const fails = [...out.matchAll(/\bfail (\d+)\b/g)].map((m) => Number(m[1]));
  assert.deepEqual(fails, [0, 0], "the unit run and the runtime run, without a failure");
  assert.deepEqual(
    [...out.matchAll(/\bskipped (\d+)\b/g)].map((m) => Number(m[1])),
    [0, 0],
  );
});
