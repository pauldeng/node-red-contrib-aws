"use strict";
// Test-only service node: proves validate() hooks and { run } operations through real Node-RED.
const { registerService, AwsNodeError } = require("@pauldeng/node-red-aws-core");
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { ListTablesCommand } = require("@aws-sdk/client-dynamodb");

const fail = (error) => () => {
  throw error;
};

module.exports = function (RED) {
  registerService(RED, {
    type: "aws3-test-service",
    client: DynamoDBClient,
    operations: {
      ok: { command: ListTablesCommand },
      badHook: { command: ListTablesCommand, validate: fail(new AwsNodeError("INVALID_CONFIG", "option is wrong")) },
      // run operation: a real command through client.send with the per-message signal
      runTables: {
        run: async ({ client, input, signal }) => {
          const res = await client.send(new ListTablesCommand(input), { abortSignal: signal });
          return { tables: res.TableNames, $metadata: res.$metadata }; // returned as-is: normalize would remove $metadata
        },
      },
      plainThrow: { command: ListTablesCommand, validate: fail(new Error("raw detail")) },
    },
  });
};
