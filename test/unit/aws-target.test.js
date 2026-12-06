"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  selectMode,
  skipReason,
  childEnv,
  validRunId,
  matchesPrefix,
  parseSweepArgs,
  SKIP_MESSAGE,
} = require("../helpers/aws-target");
const { isolatedEnv } = require("@pauldeng/node-red-contrib-aws/test-kit");

const KEYS = { AWS_ACCESS_KEY_ID: "AKIA", AWS_SECRET_ACCESS_KEY: "s", AWS_SESSION_TOKEN: "t" };
const TOKEN = { LOCALSTACK_AUTH_TOKEN: "ls-secret" };

test("mode selection matrix", () => {
  const rows = [
    ["nothing set", {}, "none"],
    ["token only", TOKEN, "local"],
    ["real with keys and region", { AWS_TEST_REAL: "1", ...KEYS, AWS_REGION: "eu-west-1" }, "real"],
    ["real with profile and region", { AWS_TEST_REAL: "1", AWS_PROFILE: "p", AWS_REGION: "eu-west-1" }, "real"],
    ["real wins over a token", { AWS_TEST_REAL: "1", ...KEYS, AWS_REGION: "r", ...TOKEN }, "real"],
    ["keys without opt-in, no token", { ...KEYS, AWS_REGION: "r" }, "none"],
    ["keys without opt-in, token", { ...KEYS, AWS_REGION: "r", ...TOKEN }, "local"],
    ["profile without opt-in", { AWS_PROFILE: "p", AWS_REGION: "r" }, "none"],
    ["AWS_TEST_REAL=0 is off", { AWS_TEST_REAL: "0", ...TOKEN }, "local"],
  ];
  for (const [label, env, mode] of rows) assert.equal(selectMode(env).mode, mode, label);
  assert.equal(selectMode({ AWS_TEST_REAL: "1", ...KEYS, AWS_REGION: "eu-west-1" }).region, "eu-west-1");
  assert.equal(selectMode(TOKEN).region, "us-east-1");
});

test("AWS_TEST_REAL=1 fails at once and never falls back to local", () => {
  assert.throws(() => selectMode({ AWS_TEST_REAL: "1", AWS_REGION: "r", ...TOKEN }), /AWS_ACCESS_KEY_ID.*AWS_PROFILE/);
  assert.throws(() => selectMode({ AWS_TEST_REAL: "1", AWS_ACCESS_KEY_ID: "a", AWS_REGION: "r", ...TOKEN }), /needs/);
  assert.throws(() => selectMode({ AWS_TEST_REAL: "1", ...KEYS, ...TOKEN }), /AWS_REGION/);
  assert.throws(() => selectMode({ AWS_TEST_REAL: "1", AWS_PROFILE: "p" }), /AWS_REGION/);
});

test("AWS_TEST_REAL=1 rejects endpoint variables (two targets), CI, and keys with a profile", () => {
  const real = { AWS_TEST_REAL: "1", ...KEYS, AWS_REGION: "r" };
  assert.throws(() => selectMode({ ...real, AWS_ENDPOINT_URL: "http://localhost:4566" }), /AWS_ENDPOINT_URL/);
  assert.throws(() => selectMode({ ...real, AWS_ENDPOINT_URL_S3: "http://localhost:4566" }), /AWS_ENDPOINT_URL_S3/);
  assert.throws(() => selectMode({ ...real, CI: "true" }), /not allowed in CI/);
  assert.throws(() => selectMode({ ...real, CI: "1" }), /not allowed in CI/);
  assert.throws(() => selectMode({ ...real, AWS_TEST_REAL: "true" }), /must be 1/);
  assert.throws(() => selectMode({ CI: "1" }), /no AWS test target in CI/);
  const files = { AWS_CONFIG_FILE: "/t/config", AWS_SHARED_CREDENTIALS_FILE: "/t/creds" };
  assert.deepEqual(childEnv("real", { AWS_REGION: "r", AWS_PROFILE: "p", ...files }), {
    AWS_REGION: "r",
    AWS_PROFILE: "p",
    ...files,
  });
  assert.throws(() => selectMode({ ...real, AWS_PROFILE: "p", ...KEYS }), /both access keys and AWS_PROFILE/);
  assert.equal(selectMode(real).mode, "real");
  // The endpoint is how the wrapper hands the shared LocalStack to the test files: allowed outside real mode.
  assert.equal(selectMode({ ...TOKEN, AWS_ENDPOINT_URL: "http://127.0.0.1:1" }).mode, "local");
});

test("run id: 8 lowercase hex characters", () => {
  for (const ok of ["0123abcd", "ffffffff", "00000000"]) assert.equal(validRunId(ok), ok);
  for (const bad of [
    "",
    "0123abc",
    "0123abcde",
    "0123ABCD",
    "0123abcg",
    "nrtest-1",
    "../../ab",
    "0123abc-",
    undefined,
    12345678,
  ])
    assert.throws(() => validRunId(bad), /8 lowercase hex/, String(bad));
});

test("prefix matching: any run, or exactly one run", () => {
  assert.equal(matchesPrefix("nrtest-0123abcd-t"), true);
  assert.equal(matchesPrefix("nrtest-"), true);
  assert.equal(matchesPrefix("prod-table"), false);
  assert.equal(matchesPrefix("my-nrtest-0123abcd-t"), false);
  assert.equal(matchesPrefix(undefined), false);
  assert.equal(matchesPrefix("nrtest-0123abcd-t", "0123abcd"), true);
  assert.equal(matchesPrefix("nrtest-0123abcd-example/credentials", "0123abcd"), true);
  assert.equal(matchesPrefix("nrtest-0123abce-t", "0123abcd"), false); // another run
  assert.equal(matchesPrefix("nrtest-0123abcd", "0123abcd"), false); // no separator: not a name of this run
  assert.equal(matchesPrefix("nrtest-0123abcd9-t", "0123abcd"), false);
  assert.throws(() => matchesPrefix("nrtest-x", ""), /run id/); // "" is no id: it must not widen to every run
});

test("none in CI is a failure, not a skip", () => {
  assert.throws(() => selectMode({ CI: "true" }), /LOCALSTACK_AUTH_TOKEN/);
  assert.equal(selectMode({ CI: "true", ...TOKEN }).mode, "local");
});

test("skipReason: AWS tests skip in none, local-only tests skip in real, stub-only tests run in none", () => {
  const none = {};
  const local = { ...TOKEN };
  const real = { AWS_TEST_REAL: "1", ...KEYS, AWS_REGION: "r" };
  assert.equal(skipReason({}, none), SKIP_MESSAGE);
  assert.equal(skipReason({ localOnly: "why" }, none), SKIP_MESSAGE);
  assert.equal(skipReason({ aws: false, localOnly: "why" }, none), false);
  assert.equal(skipReason({ aws: false, localOnly: "why" }, local), false);
  assert.equal(skipReason({ localOnly: "why" }, local), false);
  assert.equal(skipReason({}, real), false);
  assert.equal(skipReason({ localOnly: "why" }, real), "local only: why");
  assert.equal(skipReason({ aws: false, localOnly: "why" }, real), "local only: why");
  assert.throws(() => skipReason({ aws: false }, { CI: "true" }), /LOCALSTACK_AUTH_TOKEN/);
});

test("childEnv never has the token and carries only the allowed variables", () => {
  const host = {
    ...KEYS,
    ...TOKEN,
    AWS_REGION: "eu-west-1",
    AWS_PROFILE: "p",
    AWS_ENDPOINT_URL: "http://x",
    PATH: "/bin",
  };
  assert.deepEqual(childEnv("real", host), { ...KEYS, AWS_REGION: "eu-west-1" });
  const { AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, ...profileHost } = host; // eslint-disable-line no-unused-vars
  assert.deepEqual(childEnv("real", profileHost), { AWS_REGION: "eu-west-1", AWS_PROFILE: "p" });
  assert.deepEqual(childEnv("local", host), {
    AWS_ACCESS_KEY_ID: "test",
    AWS_SECRET_ACCESS_KEY: "test",
    AWS_REGION: "us-east-1",
  });
  assert.deepEqual(childEnv("none", host), childEnv("local", host)); // dummy keys for the stub-only tests
  for (const mode of ["real", "local", "none"]) {
    assert.ok(!JSON.stringify(childEnv(mode, host)).includes("ls-secret"), mode);
    assert.ok(!("LOCALSTACK_AUTH_TOKEN" in childEnv(mode, host)), mode);
  }
});

test("isolatedEnv scrubs host AWS_*; a profile keeps the normal config file paths", () => {
  const saved = { ...process.env };
  try {
    process.env.AWS_SECRET_ACCESS_KEY = "leak";
    process.env.LOCALSTACK_AUTH_TOKEN = "leak-token";
    process.env.AWS_CONFIG_FILE = "/home/u/cfg";
    process.env.AWS_SHARED_CREDENTIALS_FILE = "/home/u/cred";
    const plain = isolatedEnv();
    assert.equal(plain.AWS_SECRET_ACCESS_KEY, undefined);
    assert.ok(!("LOCALSTACK_AUTH_TOKEN" in plain), "the LocalStack token never reaches a Node-RED child");
    assert.equal(plain.AWS_CONFIG_FILE, "/nonexistent/aws-config");
    assert.equal(plain.AWS_SHARED_CREDENTIALS_FILE, "/nonexistent/aws-credentials");
    const keys = isolatedEnv({ AWS_ACCESS_KEY_ID: "a" });
    assert.equal(keys.AWS_CONFIG_FILE, "/nonexistent/aws-config");
    const prof = isolatedEnv({ AWS_PROFILE: "p" });
    assert.equal(prof.AWS_CONFIG_FILE, "/home/u/cfg");
    assert.equal(prof.AWS_SHARED_CREDENTIALS_FILE, "/home/u/cred");
    assert.equal(prof.AWS_SECRET_ACCESS_KEY, undefined);
    assert.equal(prof.AWS_EC2_METADATA_DISABLED, "true");
    delete process.env.AWS_CONFIG_FILE;
    assert.ok(!("AWS_CONFIG_FILE" in isolatedEnv({ AWS_PROFILE: "p" })), "unset stays unset: default ~/.aws");
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test("sweep arguments: list only by default, --delete to delete, any other argument is an error", () => {
  assert.deepEqual(parseSweepArgs([]), { dryRun: true });
  assert.deepEqual(parseSweepArgs(["--delete"]), { dryRun: false });
  assert.deepEqual(parseSweepArgs(["--run-id", "0123abcd", "--delete"]), { dryRun: false, runId: "0123abcd" });
  for (const bad of [
    ["--dry-run"],
    ["--runid", "0123abcd"],
    ["--run-id"],
    ["--run-id", "XYZ"],
    ["--run-id", "0123abcd", "--run-id", "0123abce"],
    ["delete"],
  ]) {
    assert.throws(() => parseSweepArgs(bad), Error, JSON.stringify(bad));
  }
});
