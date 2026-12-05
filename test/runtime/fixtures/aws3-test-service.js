"use strict";
// Test-only service node: proves validate() hooks through real Node-RED.
const { registerService, AwsNodeError } = require("@pauldeng/node-red-contrib-aws");
const { DynamoDBClient, ListTablesCommand } = require("@aws-sdk/client-dynamodb");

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
      plainThrow: { command: ListTablesCommand, validate: fail(new Error("raw detail")) },
    },
  });
};
