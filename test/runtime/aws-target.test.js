"use strict";
// Smoke test of the aws-target helper itself: local mode only (needs the LocalStack endpoint).
// Through `npm run test:runtime` the target reuses the shared container; run directly, it starts and removes its own.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { DynamoDBClient, GetItemCommand } = require("@aws-sdk/client-dynamodb");
const { GetSecretValueCommand } = require("@aws-sdk/client-secrets-manager");
const { startTarget, skipReason } = require("../helpers/aws-target");

const run = promisify(execFile);
const localOnly = skipReason({ localOnly: "tests the LocalStack target itself" });

test(
  "local target creates, tracks and deletes resources; an own container is removed",
  { skip: localOnly },
  async () => {
    const t = await startTarget();
    let stopped = false;
    try {
      assert.equal(t.mode, "local");
      assert.match(t.name("x"), /^nrtest-[0-9a-f]{8}-x$/);
      assert.ok(!("LOCALSTACK_AUTH_TOKEN" in t.childEnv));
      const table = await t.createTable({
        TableName: t.name("t"),
        KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
        AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
      });
      const secret = await t.createSecret({ Name: t.name("s"), SecretString: "v" });
      await t.ddb.send(new GetItemCommand({ TableName: table, Key: { id: { S: "none" } } }));
      assert.equal((await t.sm.send(new GetSecretValueCommand({ SecretId: secret }))).SecretString, "v");
      t.track("table", t.name("failed-create")); // a failed test still gets cleaned up

      const { stdout } = await run("docker", ["ps", "-a", "--format", "{{.Ports}}"]);
      const port = t.endpoint.replace("http://", "");
      assert.ok(stdout.includes(port), "the container of the endpoint is running");

      await t.stop();
      stopped = true;
      await t.stop(); // idempotent
      if (process.env.AWS_ENDPOINT_URL) {
        // Shared container (npm run test:runtime): the target leaves it running and deletes its tables.
        const admin = new DynamoDBClient({
          region: t.region,
          endpoint: t.endpoint,
          credentials: { accessKeyId: "test", secretAccessKey: "test" },
        });
        try {
          await assert.rejects(admin.send(new GetItemCommand({ TableName: table, Key: { id: { S: "x" } } })), {
            name: "ResourceNotFoundException",
          });
        } finally {
          admin.destroy();
        }
      } else {
        // Own container (a single file run directly): stop removes it.
        const after = await run("docker", ["ps", "-a", "--format", "{{.Ports}}"]);
        assert.ok(!after.stdout.includes(port), "container removed");
      }
    } finally {
      if (!stopped) await t.stop();
    }
  },
);
