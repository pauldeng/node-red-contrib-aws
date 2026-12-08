"use strict";
// The decisions of scripts/publish-release.mjs, without the registry.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");

let m;
before(async () => {
  m = await import("../../scripts/publish-release.mjs");
});

test("core is published first", () => {
  assert.equal(m.DIRS[0], "core");
  assert.equal(m.DIRS.length, 4);
});

test("isNewer compares X.Y.Z as numbers", () => {
  assert.equal(m.isNewer("0.1.1", "0.1.0"), true);
  assert.equal(m.isNewer("0.10.0", "0.9.9"), true);
  assert.equal(m.isNewer("1.0.0", "0.99.99"), true);
  assert.equal(m.isNewer("0.1.0", "0.1.0"), false);
  assert.equal(m.isNewer("0.1.0", "0.1.1"), false);
  assert.throws(() => m.isNewer("0.1.0", "0.2.0-beta.1"), /not a version X\.Y\.Z: 0\.2\.0-beta\.1/);
});

test("decide: new package, new version, existing version, old version", () => {
  assert.equal(m.decide("p", "0.1.0", null), "publish");
  assert.equal(m.decide("p", "0.1.1", { versions: ["0.1.0"], latest: "0.1.0" }), "publish");
  assert.equal(m.decide("p", "0.1.0", { versions: ["0.1.0"], latest: "0.1.0" }), "compare");
  assert.equal(m.decide("p", "0.1.0", { versions: ["0.1.0", "0.1.1"], latest: "0.1.1" }), "compare");
  assert.throws(
    () => m.decide("p", "0.1.1", { versions: ["0.1.0", "0.2.0"], latest: "0.2.0" }),
    /p@0\.1\.1 is not newer than latest 0\.2\.0/,
  );
  // A package that exists with no latest (all versions unpublished) accepts a new version.
  assert.equal(m.decide("p", "0.1.0", { versions: [], latest: undefined }), "publish");
});

// Shapes of the real output of npm 11.19.0 and npm 12.2.3.
test("first and firstPack read the JSON of npm 11 and npm 12", () => {
  const view = { versions: ["0.1.0"], "dist-tags": { latest: "0.1.0" } };
  assert.deepEqual(m.first(JSON.stringify(view)), view); // npm 11
  assert.deepEqual(m.first(JSON.stringify([view])), view); // npm 12
  const pack = { name: "@s/p", version: "0.1.0", filename: "s-p-0.1.0.tgz" };
  assert.deepEqual(m.firstPack(JSON.stringify([pack])), pack); // npm 11
  assert.deepEqual(m.firstPack(JSON.stringify({ "@s/p": pack })), pack); // npm 12
});

test("diffFiles lists added, removed, and changed paths", () => {
  const a = new Map([
    ["package/a", "1"],
    ["package/b", "2"],
    ["package/c", "3"],
  ]);
  const b = new Map([
    ["package/a", "1"],
    ["package/b", "x"],
    ["package/d", "4"],
  ]);
  assert.deepEqual(m.diffFiles(a, b), ["package/b", "package/c", "package/d"]);
  assert.deepEqual(m.diffFiles(a, new Map(a)), []);
});

// The whole compare path with local tarballs as the "registry" spec. The two tarballs have the same file name, as a
// local pack and a registry download of one version do: neither may replace the other.
test("differences compares the local tarball with the other tarball, file by file", async () => {
  const { mkdtemp, mkdir, writeFile, rm } = require("node:fs/promises");
  const { tmpdir } = require("node:os");
  const path = require("node:path");
  const { promisify } = require("node:util");
  const run = promisify(require("node:child_process").execFile);
  const work = await mkdtemp(path.join(tmpdir(), "publish-release-test-"));
  try {
    const make = async (name, text) => {
      const src = path.join(work, name, "package");
      await mkdir(src, { recursive: true });
      await writeFile(path.join(src, "package.json"), JSON.stringify({ name: "p", version: "1.0.0" }));
      await writeFile(path.join(src, "index.js"), text);
      await run("tar", ["-czf", path.join(work, name, "p-1.0.0.tgz"), "-C", path.join(work, name), "package"]);
      return path.join(work, name, "p-1.0.0.tgz");
    };
    const local = await make("local", "one");
    const same = await make("same", "one");
    const other = await make("other", "two");
    assert.deepEqual(await m.differences(local, same, path.join(work, "c1")), []);
    assert.deepEqual(await m.differences(local, other, path.join(work, "c2")), ["package/index.js"]);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});
