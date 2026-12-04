"use strict";
const { registerService } = require("@pdeng/node-red-aws-core");
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, GetCommand, PutCommand } = require("@aws-sdk/lib-dynamodb");

module.exports = function (RED) {
  registerService(RED, {
    type: "aws3-dynamodb",
    client: DynamoDBClient,
    wrapClient: (raw) => DynamoDBDocumentClient.from(raw, { marshallOptions: { removeUndefinedValues: true } }),
    operations: {
      get: { command: GetCommand, fields: { table: "TableName" } },
      put: { command: PutCommand, fields: { table: "TableName" } },
    },
  });
};
