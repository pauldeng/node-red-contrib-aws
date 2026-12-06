"use strict";
// Where runtime tests send AWS calls (docs/TESTING.md): `real` AWS, a `local` LocalStack container, or `none`.
// Tests never start a container or read AWS env vars; they call startTarget() and pass t.childEnv to startNodeRed.
// CLI: `node test/helpers/aws-target.js pull` | `sweep [--run-id <id>] [--delete]`.
const { spawnSync } = require("node:child_process");
const { randomBytes } = require("node:crypto");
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
const {
  S3Client,
  CreateBucketCommand,
  DeleteBucketCommand,
  DeleteObjectsCommand,
  ListBucketsCommand,
  ListObjectsV2Command,
} = require("@aws-sdk/client-s3");

const {
  startLocalStack: kitStartLocalStack,
  LOCALSTACK_IMAGE: IMAGE,
  selectMode,
  childEnv,
  skipReason,
  SKIP_MESSAGE,
} = require("@pauldeng/node-red-contrib-aws/test-kit");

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

// Admin SDK clients of the test process. Local: dummy keys + endpoint. Real: default chain (env keys or profile).
function adminClients({ endpoint, region }) {
  const cfg = endpoint
    ? { region, endpoint, credentials: { accessKeyId: "test", secretAccessKey: "test" } }
    : { region };
  return { ddb: new DynamoDBClient(cfg), sm: new SecretsManagerClient(cfg), s3: new S3Client(cfg) };
}

// Deletes every object of a bucket, then the bucket. A bucket that does not exist is not an error.
async function deleteBucket(s3, Bucket) {
  try {
    for (;;) {
      const page = await s3.send(new ListObjectsV2Command({ Bucket }));
      const Objects = (page.Contents ?? []).map(({ Key }) => ({ Key }));
      if (Objects.length) await s3.send(new DeleteObjectsCommand({ Bucket, Delete: { Objects, Quiet: true } }));
      if (!page.IsTruncated) break;
    }
    await s3.send(new DeleteBucketCommand({ Bucket }));
  } catch (err) {
    if (err?.name !== "NoSuchBucket") throw err;
  }
}

// Every service the repo's runtime and e2e tests use. The kit waits until each one is available.
const SERVICES = ["dynamodb", "secretsmanager", "sts", "s3"];
const startLocalStack = (token, opts) => kitStartLocalStack(token, { services: SERVICES, ...opts });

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
  const { ddb, sm, s3 } = adminClients({ endpoint, region });
  const tracked = [];
  const checkName = (kind, resource) => {
    if (!["table", "secret", "bucket"].includes(kind)) throw new Error(`unknown resource kind: ${kind}`);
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
        else if (kind === "bucket") await deleteBucket(s3, resource);
        else await sm.send(new DeleteSecretCommand({ SecretId: resource, ForceDeleteWithoutRecovery: true }));
      } catch (err) {
        if (err.name !== "ResourceNotFoundException") errors.push(err); // never created: nothing to delete
      }
    }
    ddb.destroy();
    sm.destroy();
    s3.destroy();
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
    s3,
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
    // Outside us-east-1, S3 needs the region as the LocationConstraint.
    async createBucket(Bucket) {
      checkName("bucket", Bucket);
      const conf = region === "us-east-1" ? {} : { CreateBucketConfiguration: { LocationConstraint: region } };
      await s3.send(new CreateBucketCommand({ Bucket, ...conf }));
      track("bucket", Bucket);
      return Bucket;
    },
    stop: () => (stopping ??= stop()),
  };
}

// Sweep: list (or with dryRun false delete) nrtest-* tables, secrets and buckets older than 1 hour. With `runId`: only
// nrtest-<runId>-* resources, of any age (that run is over, so none of them is in use).
// Needs a running endpoint (AWS_ENDPOINT_URL) or real mode; never starts a container.
async function sweep({ env = process.env, dryRun = true, log = console.log, maxAgeMs = 3_600_000, runId } = {}) {
  if (runId !== undefined) validRunId(runId);
  let region, endpoint;
  if (env.AWS_TEST_REAL === "1") {
    region = selectMode(env).region;
  } else if (env.AWS_ENDPOINT_URL) {
    endpoint = env.AWS_ENDPOINT_URL;
    region = env.AWS_REGION ?? "us-east-1";
  } else {
    throw new Error("sweep needs AWS_ENDPOINT_URL (running LocalStack) or AWS_TEST_REAL=1 with credentials and region");
  }
  const { ddb, sm, s3 } = adminClients({ endpoint, region });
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
    for (let token; ;) {
      const page = await s3.send(
        new ListBucketsCommand({ ContinuationToken: token, Prefix: "nrtest-", BucketRegion: region }),
      );
      for (const { Name, CreationDate } of page.Buckets ?? []) {
        if (!matchesPrefix(Name, runId) || !oldEnough(CreationDate)) continue;
        found++;
        log(`${dryRun ? "would delete" : "delete"} bucket ${Name}`);
        if (!dryRun) await deleteBucket(s3, Name);
      }
      token = page.ContinuationToken;
      if (!token) break;
    }
  } finally {
    ddb.destroy();
    sm.destroy();
    s3.destroy();
  }
  log(
    `${dryRun ? "found" : "deleted"} ${found} resource(s) ${runId === undefined ? "older than 1 hour" : `of run ${runId}`}`,
  );
  return found;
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
  SKIP_MESSAGE,
};
