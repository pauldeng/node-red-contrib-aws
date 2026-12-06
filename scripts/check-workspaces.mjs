#!/usr/bin/env node
// Runs the checker of the core test kit (packages/core/test-kit/check.mjs) once per workspace package.
// Fails when no workspace package exists, so a broken workspace glob cannot pass vacuously.
// --release: the gate before a publish. Each package that is not private gets `check.mjs --release`; a private one gets
// the normal check. The private packages must be exactly PRIVATE: a new private package must be a conscious change.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const PRIVATE = ["packages/example"]; // the template: never published
const release = process.argv.includes("--release");
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const workspaces = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).workspaces.filter((w) =>
  existsSync(join(root, w, "package.json")),
);
if (!workspaces.length) {
  console.error("FAIL no workspace packages found");
  process.exit(1);
}
const isPrivate = (w) => JSON.parse(readFileSync(join(root, w, "package.json"), "utf8")).private === true;
let failed = 0;
if (release) {
  const found = workspaces.filter(isPrivate);
  if (JSON.stringify(found) !== JSON.stringify(PRIVATE)) {
    console.error(`FAIL the private workspaces are ${JSON.stringify(found)}, expected ${JSON.stringify(PRIVATE)}`);
    failed++;
  }
}
for (const w of workspaces) {
  const args = release && !isPrivate(w) ? ["--release"] : [];
  console.log(`\n==== ${w}${args.length ? " (release)" : ""}`);
  const r = spawnSync(process.execPath, [join(root, "packages/core/test-kit/check.mjs"), ...args, join(root, w)], {
    stdio: "inherit",
  });
  if (r.status !== 0) failed++;
}
console.log(`\n${workspaces.length} package(s), ${failed} failed`);
process.exit(failed ? 1 : 0);
