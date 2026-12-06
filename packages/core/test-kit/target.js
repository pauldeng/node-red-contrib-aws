"use strict";
// Where runtime tests send AWS calls. Public: exported by the test kit.
//   real:  AWS_TEST_REAL=1 with AWS_REGION and credentials (keys or AWS_PROFILE). A developer runs it on purpose.
//   local: LOCALSTACK_AUTH_TOKEN is set. The tests use LocalStack (startLocalStack).
//   none:  neither. The AWS tests skip with SKIP_MESSAGE. In CI (CI=true) this is an error, so a CI run never skips.
// Pure functions: they read the env object that they get and change nothing.

const SKIP_MESSAGE = "set LOCALSTACK_AUTH_TOKEN or AWS_TEST_REAL=1";
const LOCAL_REGION = "us-east-1";

// Pure: env in, decision out. Throws on a bad `real` request and on `none` in CI.
const inCI = (env) => /^(true|1)$/i.test(env.CI ?? "");

function selectMode(env) {
  // A typo such as AWS_TEST_REAL=true must not fall back to LocalStack or a skip without a word.
  if (![undefined, "", "0", "1"].includes(env.AWS_TEST_REAL))
    throw new Error("AWS_TEST_REAL must be 1 (real AWS) or unset");
  if (env.AWS_TEST_REAL === "1") {
    // A real AWS run creates resources and costs money: a developer starts it on purpose, never a CI job.
    if (inCI(env)) throw new Error("AWS_TEST_REAL=1 is not allowed in CI: run real AWS tests by hand");
    // The admin SDK clients read AWS_ENDPOINT_URL (and AWS_ENDPOINT_URL_<SERVICE>), the Node-RED child does not:
    // the two would use different targets.
    const endpointVar = Object.keys(env).find((k) => k.startsWith("AWS_ENDPOINT_URL") && env[k]);
    if (endpointVar) throw new Error(`AWS_TEST_REAL=1 conflicts with ${endpointVar}: unset it`);
    const keys = Boolean(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY);
    if (!keys && !env.AWS_PROFILE) {
      throw new Error("AWS_TEST_REAL=1 needs AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY or AWS_PROFILE");
    }
    // Keys win over a profile in the SDK: keys left in the shell would silently replace the profile that you chose.
    if (keys && env.AWS_PROFILE)
      throw new Error("AWS_TEST_REAL=1 with both access keys and AWS_PROFILE: unset the keys or the profile");
    if (!env.AWS_REGION) throw new Error("AWS_TEST_REAL=1 needs AWS_REGION");
    return { mode: "real", region: env.AWS_REGION };
  }
  if (env.LOCALSTACK_AUTH_TOKEN) return { mode: "local", region: LOCAL_REGION };
  if (inCI(env)) throw new Error("no AWS test target in CI: set LOCALSTACK_AUTH_TOKEN");
  // `none` still gets a region and dummy keys: the tests that need no AWS (blackhole/stub endpoints) run in it.
  return { mode: "none", region: LOCAL_REGION };
}

// Pure: the AWS variables the Node-RED child gets. Never the LocalStack token, never the rest of the host env.
function childEnv(mode, env) {
  if (mode !== "real") {
    return { AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test", AWS_REGION: LOCAL_REGION };
  }
  const out = { AWS_REGION: env.AWS_REGION };
  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    out.AWS_ACCESS_KEY_ID = env.AWS_ACCESS_KEY_ID;
    out.AWS_SECRET_ACCESS_KEY = env.AWS_SECRET_ACCESS_KEY;
    if (env.AWS_SESSION_TOKEN) out.AWS_SESSION_TOKEN = env.AWS_SESSION_TOKEN;
  } else {
    out.AWS_PROFILE = env.AWS_PROFILE; // node-red.js then keeps the normal config file paths
    // A profile in a file of its own: the child must read the same file as the test process.
    for (const k of ["AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE"]) if (env[k]) out[k] = env[k];
  }
  return out;
}

// For `test(name, { skip: skipReason(...) }, fn)`. The mode is known when the file loads, before any hook runs.
// `aws: false` marks a test that needs no AWS (blackhole or stub endpoint): it runs in `none`. `localOnly` is the reason
// a test cannot run against real AWS. Throws in CI with no target, so a CI run never skips silently.
function skipReason({ aws = true, localOnly } = {}, env = process.env) {
  const { mode } = selectMode(env);
  if (localOnly && mode === "real") return `local only: ${localOnly}`;
  if (aws && mode === "none") return SKIP_MESSAGE;
  return false;
}

module.exports = { selectMode, childEnv, skipReason, SKIP_MESSAGE, LOCAL_REGION };
