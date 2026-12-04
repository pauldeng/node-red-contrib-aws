"use strict";
// Where runtime tests send AWS calls (DESIGN "Test targets"): `real` AWS, a `local` LocalStack container, or `none`.
// Tests never start a container or read AWS env vars; they call startTarget() and pass t.childEnv to startNodeRed.
// CLI: `node test/helpers/aws-target.js pull` | `sweep [--run-id <id>] [--delete]`.
const { execFile, spawnSync } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { randomBytes, randomUUID } = require("node:crypto");
const {
  DynamoDBClient,
  CreateTableCommand,
  DeleteTableCommand,
  ListTablesCommand,
  DescribeTableCommand,
  waitUntilTableExists,
} = require("@aws-sdk/client-dynamodb");
const {
  SecretsManagerClient,
  CreateSecretCommand,
  DeleteSecretCommand,
  ListSecretsCommand,
} = require("@aws-sdk/client-secrets-manager");

// Owner decision: the moving tag, not a digest. Each start logs the resolved digest and version for traceability.
const IMAGE = "localstack/localstack:latest";
const SKIP_MESSAGE = "set LOCALSTACK_AUTH_TOKEN or AWS_TEST_REAL=1";
const LOCAL_REGION = "us-east-1";
const run = promisify(execFile);

// A run id is 8 random lowercase hex chars per startTarget() call, never set from outside, so two runs almost never share resource
// names. Every resource name is `nrtest-<runId>-<name>`, so the IAM policy `nrtest-*` still matches.
const RUN_ID = /^[0-9a-f]{8}$/;
function validRunId(id) {
  if (typeof id !== "string" || !RUN_ID.test(id)) throw new Error("run id must be 8 lowercase hex characters");
  return id;
}
// Pure: does a resource name belong to this run (or, without a run id, to any test run)?
function matchesPrefix(name, runId) {
  return typeof name === "string" && name.startsWith(runId === undefined ? "nrtest-" : `nrtest-${validRunId(runId)}-`);
}

// Pure: env in, decision out. Throws on a bad `real` request and on `none` in CI.
function selectMode(env) {
  if (env.AWS_TEST_REAL === "1") {
    // The admin SDK clients read AWS_ENDPOINT_URL, the Node-RED child does not: the two would use different targets.
    if (env.AWS_ENDPOINT_URL)
      throw new Error("AWS_TEST_REAL=1 conflicts with AWS_ENDPOINT_URL: unset AWS_ENDPOINT_URL");
    const keys = Boolean(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY);
    if (!keys && !env.AWS_PROFILE) {
      throw new Error("AWS_TEST_REAL=1 needs AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY or AWS_PROFILE");
    }
    if (!env.AWS_REGION) throw new Error("AWS_TEST_REAL=1 needs AWS_REGION");
    return { mode: "real", region: env.AWS_REGION };
  }
  if (env.LOCALSTACK_AUTH_TOKEN) return { mode: "local", region: LOCAL_REGION };
  if (env.CI === "true") throw new Error(`no AWS test target in CI: ${SKIP_MESSAGE}`);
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
  }
  return out;
}

// Admin SDK clients of the test process. Local: dummy keys + endpoint. Real: default chain (env keys or profile).
function adminClients({ endpoint, region }) {
  const cfg = endpoint
    ? { region, endpoint, credentials: { accessKeyId: "test", secretAccessKey: "test" } }
    : { region };
  return { ddb: new DynamoDBClient(cfg), sm: new SecretsManagerClient(cfg) };
}

// One line per start: the image digest and LocalStack version that ran. Never the token.
async function logVersion(container, endpoint, healthVersion) {
  let digest = "unknown digest";
  let version = healthVersion;
  try {
    const { stdout } = await run("docker", ["image", "inspect", "--format", "{{index .RepoDigests 0}}", IMAGE]);
    digest = stdout.trim();
    const res = await fetch(`${endpoint}/_localstack/info`, { signal: AbortSignal.timeout(2000) });
    version = (await res.json()).version ?? version;
  } catch {
    // diagnostics only
  }
  console.error(`LocalStack ${container}: ${digest} version ${version ?? "unknown"}`);
}

// `signal` (optional) cancels the start: the readiness poll stops and the container is removed before this throws.
async function startLocalStack(token, { timeoutMs = 120_000, signal } = {}) {
  const container = `localstack-test-${randomUUID().slice(0, 8)}`;
  const redact = (s) => (token ? s.replaceAll(token, "***") : s);
  // No --rm: a crashed container keeps its logs. Teardown is `stop --time 5`, then `rm -f -v`, once.
  let stopping;
  const stop = () =>
    (stopping ??= (async () => {
      try {
        await run("docker", ["stop", "--time", "5", container]);
      } finally {
        await run("docker", ["rm", "-f", "-v", container]);
      }
    })());
  try {
    // `-e LOCALSTACK_AUTH_TOKEN` without a value: docker reads it from the env below, never from argv.
    // No signal here: killing the docker client between create and start can leave a container that nothing removes.
    await run(
      "docker",
      [
        "run",
        "-d",
        "--name",
        container,
        "-e",
        "LOCALSTACK_AUTH_TOKEN",
        "-e",
        "SERVICES=dynamodb,secretsmanager,sts",
        "-p",
        "127.0.0.1:0:4566",
        IMAGE,
      ],
      { env: { ...process.env, LOCALSTACK_AUTH_TOKEN: token } },
    );
  } catch (err) {
    try {
      await run("docker", ["rm", "-f", "-v", container]); // a failed `run` can leave a created container
    } catch {
      // no container to remove
    }
    // Redact the error itself before it becomes the cause: message, cmd, stdout and stderr can hold the token.
    for (const key of ["message", "cmd", "stdout", "stderr"])
      if (typeof err[key] === "string") err[key] = redact(err[key]);
    throw new Error(`docker run failed: ${err.stderr || err.message}`, { cause: err });
  }
  try {
    signal?.throwIfAborted(); // the container exists now: the catch below removes it
    const { stdout } = await run("docker", ["port", container, "4566"]);
    const endpoint = `http://${stdout.trim().split("\n")[0]}`;
    const deadline = Date.now() + timeoutMs;
    let last;
    for (;;) {
      try {
        const res = await fetch(`${endpoint}/_localstack/health`, {
          signal: AbortSignal.any([AbortSignal.timeout(2000), ...(signal ? [signal] : [])]),
        });
        const body = res.ok ? await res.json() : await res.body?.cancel();
        const up = (name) => ["available", "running"].includes(body?.services?.[name]);
        if (up("dynamodb") && up("secretsmanager")) {
          await logVersion(container, endpoint, body.version);
          return { container, endpoint, stop };
        }
        last = new Error(body ? "services not available yet" : `HTTP ${res.status}`);
      } catch (err) {
        signal?.throwIfAborted();
        last = err;
      }
      if (Date.now() > deadline) throw new Error(`LocalStack not ready at ${endpoint}`, { cause: last });
      await delay(250, undefined, { signal }); // allow-timer: process-boundary readiness poll; LocalStack has no ready event
    }
  } catch (err) {
    if (!signal?.aborted) {
      try {
        const { stdout, stderr } = await run("docker", ["logs", "--tail", "50", container]);
        console.error(`LocalStack ${container} logs:\n${redact(stdout + stderr)}`);
      } catch {
        // no logs to show
      }
    }
    try {
      await stop();
    } catch {
      // report the start failure, not the cleanup failure
    }
    throw err;
  }
}

async function startTarget({ env = process.env } = {}) {
  const { mode, region } = selectMode(env);
  const runId = randomBytes(4).toString("hex");
  const prefix = `nrtest-${runId}-`;
  const name = (base) => `${prefix}${base}`;
  if (mode === "none") {
    return { mode, region, runId, skipReason: SKIP_MESSAGE, childEnv: childEnv(mode, env), name, stop: async () => {} };
  }

  // `npm run test:runtime` starts one LocalStack and passes it in AWS_ENDPOINT_URL. Without it (a single test
  // file run directly) this target starts, and later stops, its own container.
  const shared = mode === "local" ? env.AWS_ENDPOINT_URL : undefined;
  const ls = mode === "local" && !shared ? await startLocalStack(env.LOCALSTACK_AUTH_TOKEN) : undefined;
  const endpoint = shared || ls?.endpoint;
  const { ddb, sm } = adminClients({ endpoint, region });
  const tracked = [];
  const checkName = (kind, resource) => {
    if (!["table", "secret"].includes(kind)) throw new Error(`unknown resource kind: ${kind}`);
    if (!resource.startsWith(prefix)) throw new Error(`resource name must come from t.name(): ${resource}`);
  };
  const track = (kind, resource) => {
    checkName(kind, resource);
    tracked.push({ kind, name: resource });
  };

  const stop = async () => {
    const errors = [];
    for (const { kind, name: resource } of tracked.splice(0).reverse()) {
      try {
        if (kind === "table") await ddb.send(new DeleteTableCommand({ TableName: resource }));
        else await sm.send(new DeleteSecretCommand({ SecretId: resource, ForceDeleteWithoutRecovery: true }));
      } catch (err) {
        if (err.name !== "ResourceNotFoundException") errors.push(err); // never created: nothing to delete
      }
    }
    ddb.destroy();
    sm.destroy();
    try {
      await ls?.stop();
    } catch (err) {
      errors.push(err);
    }
    if (errors.length) throw new AggregateError(errors, "aws-target cleanup failed");
  };
  let stopping;
  return {
    mode,
    endpoint,
    region,
    runId,
    childEnv: childEnv(mode, env),
    name,
    ddb,
    sm,
    track,
    async createTable(def) {
      // Name checked before the create, tracked only after AWS accepts it: a failed create (for example "already
      // exists") never makes this run delete a resource of another run.
      checkName("table", def.TableName);
      await ddb.send(new CreateTableCommand({ BillingMode: "PAY_PER_REQUEST", ...def }));
      track("table", def.TableName);
      await waitUntilTableExists({ client: ddb, maxWaitTime: 60 }, { TableName: def.TableName });
      return def.TableName;
    },
    async createSecret(def) {
      checkName("secret", def.Name);
      await sm.send(new CreateSecretCommand(def));
      track("secret", def.Name);
      return def.Name;
    },
    stop: () => (stopping ??= stop()),
  };
}

// Sweep: list (or with dryRun false delete) nrtest-* tables and secrets older than 1 hour. With `runId`: only
// nrtest-<runId>-* resources, of any age (that run is over, so none of them is in use).
// Needs a running endpoint (AWS_ENDPOINT_URL) or real mode; never starts a container.
async function sweep({ env = process.env, dryRun = true, log = console.log, maxAgeMs = 3_600_000, runId } = {}) {
  if (runId !== undefined) validRunId(runId);
  let region, endpoint;
  if (env.AWS_TEST_REAL === "1") {
    region = selectMode(env).region;
  } else if (env.AWS_ENDPOINT_URL) {
    endpoint = env.AWS_ENDPOINT_URL;
    region = env.AWS_REGION ?? LOCAL_REGION;
  } else {
    throw new Error("sweep needs AWS_ENDPOINT_URL (running LocalStack) or AWS_TEST_REAL=1 with credentials and region");
  }
  const { ddb, sm } = adminClients({ endpoint, region });
  const cutoff = Date.now() - maxAgeMs;
  const oldEnough = (date) => runId !== undefined || date?.getTime() <= cutoff;
  let found = 0;
  try {
    for (let token; ;) {
      const page = await ddb.send(new ListTablesCommand({ ExclusiveStartTableName: token }));
      for (const TableName of (page.TableNames ?? []).filter((n) => matchesPrefix(n, runId))) {
        let Table;
        try {
          ({ Table } = await ddb.send(new DescribeTableCommand({ TableName })));
        } catch (err) {
          if (err?.name === "ResourceNotFoundException") continue; // deleted since the list call
          throw err;
        }
        // A table that is already DELETING can come back without CreationDateTime: nothing to do.
        if (Table?.TableStatus === "DELETING" || !oldEnough(Table?.CreationDateTime)) continue;
        found++;
        log(`${dryRun ? "would delete" : "delete"} table ${TableName}`);
        if (!dryRun) await ddb.send(new DeleteTableCommand({ TableName }));
      }
      token = page.LastEvaluatedTableName;
      if (!token) break;
    }
    for (let token; ;) {
      const page = await sm.send(
        new ListSecretsCommand({
          NextToken: token,
          Filters: [{ Key: "name", Values: [runId === undefined ? "nrtest-" : `nrtest-${runId}-`] }],
        }),
      );
      for (const { Name, CreatedDate } of page.SecretList ?? []) {
        if (!matchesPrefix(Name, runId) || !oldEnough(CreatedDate)) continue;
        found++;
        log(`${dryRun ? "would delete" : "delete"} secret ${Name}`);
        if (!dryRun) await sm.send(new DeleteSecretCommand({ SecretId: Name, ForceDeleteWithoutRecovery: true }));
      }
      token = page.NextToken;
      if (!token) break;
    }
  } finally {
    ddb.destroy();
    sm.destroy();
  }
  log(
    `${dryRun ? "found" : "deleted"} ${found} resource(s) ${runId === undefined ? "older than 1 hour" : `of run ${runId}`}`,
  );
  return found;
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

// Pure: sweep arguments -> options. Lists only, unless --delete. Any other argument is an error, so a typo never
// widens the sweep.
function parseSweepArgs(args) {
  const opts = { dryRun: true };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--delete") opts.dryRun = false;
    else if (args[i] === "--run-id" && opts.runId === undefined && args[i + 1] !== undefined)
      opts.runId = validRunId(args[++i]);
    else throw new Error(`sweep: unknown or incomplete argument: ${args[i]}`);
  }
  return opts;
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === "pull") {
    const pulled = spawnSync("docker", ["pull", IMAGE], { stdio: "inherit" });
    return pulled.status ?? 1; // null status = docker did not start or died by signal
  }
  if (cmd === "sweep") {
    await sweep(parseSweepArgs(rest));
    return 0;
  }
  console.error("usage: node test/helpers/aws-target.js pull | sweep [--run-id <id>] [--delete]");
  return 2;
}

async function cli() {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
if (require.main === module) cli();
module.exports = {
  startTarget,
  startLocalStack,
  selectMode,
  skipReason,
  childEnv,
  sweep,
  parseSweepArgs,
  validRunId,
  matchesPrefix,
  IMAGE,
  SKIP_MESSAGE,
};
