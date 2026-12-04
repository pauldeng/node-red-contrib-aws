#!/usr/bin/env node
// Runs check-package.mjs and check-editor-contract.mjs once per workspace package.
// Fails when no workspace package exists, so a broken workspace glob cannot pass vacuously.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dirs = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
  .workspaces.map((w) => join(root, w))
  .filter((d) => existsSync(join(d, "package.json")));
if (!dirs.length) {
  console.error("FAIL no workspace packages found");
  process.exit(1);
}
let failed = 0;
// A "node-red".dependencies entry hides the listed module's editor part when npm installs it as a peer (docs/SERVICE_PACKAGE.md).
for (const dir of dirs) {
  if (JSON.parse(readFileSync(join(dir, "package.json"), "utf8"))["node-red"]?.dependencies) {
    console.error(`FAIL ${dir.slice(root.length + 1)}: remove "node-red".dependencies`);
    failed++;
  }
}
for (const dir of dirs) {
  for (const script of ["check-package.mjs", "check-editor-contract.mjs"]) {
    console.log(`\n== ${script} ${dir.slice(root.length + 1)}`);
    const r = spawnSync(process.execPath, [join(root, "scripts", script), dir, ...process.argv.slice(2)], {
      stdio: "inherit",
    });
    if (r.status !== 0) failed++;
  }
}
console.log(`\n${dirs.length} package(s), ${failed} failed check run(s)`);
process.exit(failed ? 1 : 0);
