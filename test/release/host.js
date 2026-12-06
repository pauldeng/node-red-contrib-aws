"use strict";
// Clean-dir Node-RED for release tests: Node-RED installed in a temp dir OUTSIDE the repo (the registry scans every
// node_modules above Node-RED's own install, so inside the repo it always sees the workspaces), a user directory next
// to it, and tarballs from `npm pack`. Needs the network for `npm install` (Node-RED, the AWS SDK).
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { mkdtemp, mkdir, rm, writeFile } = require("node:fs/promises");
const { rmSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startNodeRed, isolatedEnv } = require("@pauldeng/node-red-contrib-aws/test-kit");

const ROOT = path.resolve(__dirname, "../..");
const run = promisify(execFile);
// A signal ends the test process without running after() hooks. Kill the npm children and remove the temp dirs at once.
// (The harness kills its Node-RED children in its own process "exit" handler, which process.exit below triggers.)
const dirs = new Set();
const children = new Set();
for (const [sig, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
]) {
  process.once(sig, () => {
    for (const child of children) child.kill("SIGKILL");
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); // a dying child can still write
    process.exit(code);
  });
}

const PACKAGES = { core: "core", dynamodb: "dynamodb", secrets: "secrets-manager", s3: "s3" };

async function createHost() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nr-release-"));
  dirs.add(dir);
  if (!path.relative(ROOT, dir).startsWith("..")) {
    dirs.delete(dir);
    await rm(dir, { recursive: true, force: true });
    throw new Error(`temp dir ${dir} is inside the repo: set TMPDIR outside it`);
  }
  const npm = async (cwd, args, env = {}) => {
    const pending = run("npm", [...args, "--no-audit", "--no-fund"], {
      cwd,
      env: { ...isolatedEnv(), ...env },
      timeout: 300_000,
    });
    children.add(pending.child);
    try {
      return (await pending).stdout;
    } catch (err) {
      throw new Error(`npm ${args.join(" ")} failed in ${cwd}:\n${err.stdout ?? ""}${err.stderr || err.message}`, {
        cause: err,
      });
    } finally {
      children.delete(pending.child);
    }
  };
  const cleanup = async () => {
    dirs.delete(dir);
    await rm(dir, { recursive: true, force: true });
  };
  try {
    const nrDir = path.join(dir, "nr");
    await mkdir(nrDir);
    await writeFile(path.join(nrDir, "package.json"), JSON.stringify({ name: "nr-host", private: true }));
    const version = require("../../package.json").devDependencies["node-red"];
    await npm(nrDir, ["install", `node-red@${version}`, "--prefer-offline"]);
    const redJs = path.join(nrDir, "node_modules/node-red/red.js");

    const tgzDir = path.join(dir, "tgz");
    await mkdir(tgzDir);
    const pack = async (pkgDir) => {
      const out = await npm(ROOT, ["pack", pkgDir, "--pack-destination", tgzDir, "--json", "--ignore-scripts"]);
      const parsed = JSON.parse(out);
      return path.join(tgzDir, (Array.isArray(parsed) ? parsed[0] : Object.values(parsed)[0]).filename); // npm 12: object
    };
    const tgz = {};
    for (const [key, name] of Object.entries(PACKAGES)) tgz[key] = await pack(path.join(ROOT, "packages", name));

    let count = 0;
    // A user directory. `overrides` (package name -> tarball path) lets npm install a peer that is in no registry.
    const userDir = async (overrides = {}) => {
      const ud = path.join(dir, `user-${count++}`);
      await mkdir(ud);
      const pkg = { name: "user", private: true };
      if (Object.keys(overrides).length)
        pkg.overrides = Object.fromEntries(Object.entries(overrides).map(([n, f]) => [n, `file:${f}`]));
      await writeFile(path.join(ud, "package.json"), JSON.stringify(pkg));
      return ud;
    };
    const install = (ud, specs, { legacyPeerDeps = false } = {}) =>
      npm(ud, ["install", ...(legacyPeerDeps ? ["--legacy-peer-deps"] : []), ...specs]);
    const start = async (ud, options = {}) => {
      const nr = await startNodeRed({ ...options, redJs, userDir: ud });
      children.add(nr.child);
      nr.child.once("exit", () => children.delete(nr.child));
      return nr;
    };
    return { dir, tgz, pack, userDir, install, start, npm, cleanup };
  } catch (err) {
    await cleanup();
    throw err;
  }
}

// What the editor gets: the module list (JSON) and the HTML of all node types. A module that Node-RED hides is in neither.
async function editorNodes(nr) {
  const modules = await nr.api("GET", "/nodes", undefined, { accept: "application/json" });
  const html = await nr.api("GET", "/nodes", undefined, { accept: "text/html" });
  const types = modules.filter((m) => !m.err && m.enabled !== false).flatMap((m) => m.types ?? []);
  return { modules, types, html, hasEditor: (type) => html.includes(`data-template-name="${type}"`) };
}

module.exports = { createHost, editorNodes, ROOT };
