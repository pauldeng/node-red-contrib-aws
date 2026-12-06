#!/usr/bin/env node
// node-red-aws-check [--release] [package-dir]: the static checks of a service package, the same ones this repository runs on its own
// packages. Package metadata and the tarball (check-package), the editor contract (check-editor-contract), and the
// async/await and event-wait rules on nodes/, lib/ and test/ (check-async-style). Exit 1 when any check fails.
// --release: the gate before a publish (a private package fails).
import { existsSync, readFileSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const kit = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const release = args.includes("--release");
const dir = resolve(args.find((a) => !a.startsWith("--")) ?? ".");
if (!existsSync(join(dir, "package.json"))) {
  console.error(`no package.json in ${dir}`);
  process.exit(2);
}
let failed = 0;
// A "node-red".dependencies entry hides the editor part of the core package when npm installs it as a peer.
if (JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))["node-red"]?.dependencies) {
  console.error('FAIL remove "node-red".dependencies: it hides aws3-config in the editor');
  failed++;
}
const sources = ["nodes", "lib", "test"].map((d) => join(dir, d)).filter((d) => existsSync(d));
const runs = [
  ["check-package.mjs", ...(release ? ["--release"] : []), dir],
  ["check-editor-contract.mjs", dir],
  ...(sources.length ? [["check-async-style.mjs", ...sources]] : []),
];
for (const [script, ...args] of runs) {
  console.log(`\n== ${script}`);
  if (spawnSync(process.execPath, [join(kit, script), ...args], { stdio: "inherit" }).status !== 0) failed++;
}
console.log(`\n${failed} failed check(s) in ${dir}`);
process.exit(failed ? 1 : 0);
