#!/usr/bin/env node
// `npm run test:runtime`: one LocalStack for the whole runtime tier (docs/TESTING.md).
//   local: start LocalStack once, pass it in AWS_ENDPOINT_URL, stop it afterwards (also on failure or Ctrl-C)
//   real / none: start nothing. `none` skips the AWS tests; in CI it fails. `--real` fails without AWS_TEST_REAL=1.
import { spawn, execFile } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { createRequire } from "node:module";

const { selectMode, startLocalStack } = createRequire(import.meta.url)("../test/helpers/aws-target.js");
const run = promisify(execFile);
const globs = process.argv.slice(2).filter((a) => !a.startsWith("--")); // tier to run
if (!globs.length) globs.push("test/runtime/*.test.js");
// --coverage: node's built-in coverage of packages/**. Node-RED children inherit NODE_V8_COVERAGE, so one run over the
// unit and runtime tests measures the parent and every child. The thresholds are the measured value minus 2 points.
const coverage = process.argv.includes("--coverage")
  ? [
      "--experimental-test-coverage",
      "--test-coverage-include=packages/**/*.js",
      "--test-coverage-exclude=packages/core/test-kit/**", // test infrastructure: every test drives it
      "--test-coverage-exclude=packages/*/test/**", // the tests of a package (packages/example)
      "--test-coverage-lines=97", // measured 99.56, 97.34 and 98.31 on 2026-12-06 (with packages/example)
      "--test-coverage-branches=94",
      "--test-coverage-functions=96",
    ]
  : [];

if (process.argv.includes("--real") && process.env.AWS_TEST_REAL !== "1") {
  console.error("test:real needs AWS_TEST_REAL=1, AWS credentials and AWS_REGION");
  process.exit(1);
}

let mode;
try {
  mode = selectMode(process.env).mode; // throws: AWS_TEST_REAL=1 without credentials, or no target in CI
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

// Handlers come first: a signal during the LocalStack start aborts it (it removes its own container), and a signal
// during the tests goes to the child. Either way the `finally` below runs and the process exits normally.
const abort = new AbortController();
let child;
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    abort.abort();
    child?.kill(sig); // Ctrl-C also reaches the child through the process group; this covers a plain SIGTERM
  });
}

// Stops the container and proves it is gone (a missed teardown must fail the run, not leak a container).
async function teardown(ls) {
  try {
    await ls.stop();
    const { stdout } = await run("docker", ["ps", "-a", "-q", "--filter", `name=^${ls.container}$`]);
    if (stdout.trim()) throw new Error(`container ${ls.container} still exists after teardown`);
    return true;
  } catch (err) {
    console.error(`LocalStack teardown failed: ${err.message}`);
    return false;
  }
}

const env = { ...process.env };
let ls;
let code;
try {
  if (mode === "local" && !env.AWS_ENDPOINT_URL) {
    ls = await startLocalStack(env.LOCALSTACK_AUTH_TOKEN, { signal: abort.signal });
    env.AWS_ENDPOINT_URL = ls.endpoint;
  }
  if (!abort.signal.aborted) {
    child = spawn(process.execPath, ["--test", "--test-concurrency=1", ...coverage, ...globs], {
      stdio: "inherit",
      env,
    });
    [code] = await once(child, "exit"); // null = killed by a signal
  }
} catch (err) {
  if (!abort.signal.aborted) console.error(`runtime tier failed to start: ${err.message}`);
} finally {
  if (ls && !(await teardown(ls))) code = 1;
}
process.exit(abort.signal.aborted ? 130 : (code ?? 1));
