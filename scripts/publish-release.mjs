#!/usr/bin/env node
// Publishes the four packages for one release tag (vX.Y.Z), core first. Called by .github/workflows/release.yml.
//   node scripts/publish-release.mjs vX.Y.Z [--dry-run]
// 1. Packs each package once. The tarball that is checked is the tarball that is published.
// 2. Asks the registry for each package. Any registry error except "package not found" (E404) stops the run.
// 3. A version that is on the registry: the files of the registry tarball must equal the files of the local pack
//    (same paths, same SHA-256). Then the package is skipped. Tarball bytes are not compared, because gzip output
//    can differ between Node versions (a manual first publish is packed on another machine).
// 4. A version that is not on the registry must be newer than the dist-tag latest, so an old release that runs late
//    cannot move latest back.
// All checks pass before the first publish, so a check failure publishes nothing.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DIRS = ["core", "dynamodb", "secrets-manager", "s3"]; // publish order: core is the peer of the others
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

// True when a and b are X.Y.Z and a > b.
export function isNewer(a, b) {
  const x = SEMVER.exec(a);
  const y = SEMVER.exec(b);
  if (!x || !y) throw new Error(`not a version X.Y.Z: ${x ? b : a}`);
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]);
  return false;
}

// What to do with one package: "publish" or "compare". `info` is null for a package that is not on the registry.
export function decide(name, version, info) {
  if (!info) return "publish";
  if (info.versions.includes(version)) return "compare";
  if (info.latest && !isNewer(version, info.latest))
    throw new Error(`${name}@${version} is not newer than latest ${info.latest}`);
  return "publish";
}

// The paths that differ between two maps of path -> sha256.
export function diffFiles(a, b) {
  return [...new Set([...a.keys(), ...b.keys()])].filter((f) => a.get(f) !== b.get(f)).sort();
}

// The first entry of npm JSON output. npm 11 gives an object (view) or an array (pack); npm 12 gives an array (view)
// or an object keyed by package name (pack).
export function first(json) {
  const data = JSON.parse(json);
  return Array.isArray(data) ? data[0] : data;
}
export function firstPack(json) {
  const data = JSON.parse(json);
  return Array.isArray(data) ? data[0] : Object.values(data)[0];
}

async function npm(args, cwd = ROOT) {
  return run("npm", args, { cwd, maxBuffer: 64 * 1024 * 1024 });
}

// The registry entry of a package: { versions, latest }, or null when the package does not exist (E404).
export async function lookup(name) {
  try {
    const { stdout } = await npm(["view", name, "versions", "dist-tags", "--json"]);
    const data = first(stdout);
    return { versions: [data.versions ?? []].flat(), latest: data["dist-tags"]?.latest };
  } catch (err) {
    if (/\bE404\b/.test(`${err.stdout}${err.stderr}`)) return null;
    throw new Error(`npm view ${name} failed: ${err.stderr || err.message}`, { cause: err });
  }
}

export async function unpackedFiles(tgz, dir) {
  await run("tar", ["-xzf", tgz, "-C", dir]);
  const files = new Map();
  for (const f of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue;
    const path = join(f.parentPath, f.name);
    files.set(
      path.slice(dir.length + 1),
      createHash("sha256")
        .update(await readFile(path))
        .digest("hex"),
    );
  }
  return files;
}

// The paths that differ between the local tarball `tgz` and the package `spec` (name@version) from the registry.
// `dir` must be new: the registry tarball goes to its own folder, so it cannot replace the local one of the same name.
export async function differences(tgz, spec, dir) {
  for (const sub of ["download", "local", "registry"]) await mkdir(join(dir, sub), { recursive: true });
  const remote = firstPack(
    (await npm(["pack", "--json", "--pack-destination", join(dir, "download"), spec], dir)).stdout,
  );
  return diffFiles(
    await unpackedFiles(tgz, join(dir, "local")),
    await unpackedFiles(join(dir, "download", remote.filename), join(dir, "registry")),
  );
}

async function main(tag, dryRun) {
  const version = /^v(\d+\.\d+\.\d+)$/.exec(tag ?? "")?.[1];
  if (!version) throw new Error(`the tag must be vX.Y.Z, got ${tag}`);
  const work = await mkdtemp(join(tmpdir(), "release-"));
  try {
    const todo = [];
    for (const d of DIRS) {
      const pkg = JSON.parse(await readFile(join(ROOT, "packages", d, "package.json"), "utf8"));
      if (pkg.version !== version) throw new Error(`packages/${d} has version ${pkg.version}, the tag is ${tag}`);
      const out = join(work, d);
      await mkdir(out);
      const packed = firstPack(
        (await npm(["pack", "--json", "--pack-destination", out, "-w", `packages/${d}`])).stdout,
      );
      const tgz = join(out, packed.filename);
      const action = decide(pkg.name, version, await lookup(pkg.name));
      if (action === "compare") {
        const diff = await differences(tgz, `${pkg.name}@${version}`, join(out, "compare"));
        if (diff.length)
          throw new Error(`${pkg.name}@${version} on the registry differs from this commit: ${diff.join(", ")}`);
        console.log(`${pkg.name}@${version} is on the registry with the same files. Skip.`);
      } else todo.push({ name: pkg.name, tgz });
    }
    for (const { name, tgz } of todo) {
      if (dryRun) {
        console.log(`dry run: would publish ${name}@${version}`);
        continue;
      }
      await npm(["publish", tgz, "--access", "public", "--tag", "latest"]);
      console.log(`Published ${name}@${version}.`);
    }
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    await main(process.argv[2], process.argv.includes("--dry-run"));
  } catch (err) {
    console.error(`FAIL ${err.message}`);
    process.exitCode = 1;
  }
}
