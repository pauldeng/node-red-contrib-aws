"use strict";
const { registerService, AwsNodeError, normalize, parseNumber } = require("@pauldeng/node-red-contrib-aws");
const { DynamoDBClient } = require("@aws-sdk/client-dynamodb");
const lib = require("@aws-sdk/lib-dynamodb");

const maxPagesOf = (config) =>
  parseNumber(config.maxPages, { name: "maxPages", min: 1, max: 1000, integer: true, def: 10 });

// allPages is a boolean option. Absent means false. A string such as "true" is not accepted: an imported flow
// can carry one, and Node-RED shows any non-empty string as checked.
const allPagesOf = (config) => {
  if (config.allPages === undefined) return false;
  if (typeof config.allPages !== "boolean") throw new AwsNodeError("INVALID_CONFIG", "allPages must be true or false");
  return config.allPages;
};

// Batch: the result keeps its Sets, so that UnprocessedItems and UnprocessedKeys can be sent again with the same
// DynamoDB types. normalize would turn a Set into an array, and a retry would write a list (L) instead of a set.
function batch(Command) {
  return {
    run: async ({ client, input, signal }) => {
      const out = await client.send(new Command(input), { abortSignal: signal });
      delete out.$metadata;
      return out;
    },
  };
}

// query/scan: one page, or every page when allPages is set. Own loop instead of the SDK paginators,
// which can overwrite the caller's ExclusiveStartKey and Limit.
function paged(Command) {
  return {
    fields: { table: "TableName" },
    validate: (config) => {
      if (allPagesOf(config)) maxPagesOf(config);
    },
    run: async ({ client, input, config, signal }) => {
      if (!allPagesOf(config)) return normalize(await client.send(new Command(input), { abortSignal: signal }));
      const maxPages = maxPagesOf(config);
      const items = [];
      let hasItems = false;
      let count = 0;
      let scanned = 0;
      let key = input.ExclusiveStartKey;
      for (let page = 0; page < maxPages; page++) {
        // Convert each page when it arrives: no raw page and no second copy of all items at the end.
        const out = normalize(
          await client.send(new Command({ ...input, ExclusiveStartKey: key }), { abortSignal: signal }),
        );
        if (out.Items) {
          hasItems = true;
          for (const item of out.Items) items.push(item);
        }
        count += out.Count ?? 0;
        scanned += out.ScannedCount ?? 0;
        key = out.LastEvaluatedKey;
        if (!key || Object.keys(key).length === 0) {
          return hasItems
            ? { Items: items, Count: count, ScannedCount: scanned }
            : { Count: count, ScannedCount: scanned };
        }
      }
      throw new AwsNodeError(
        "PAGE_LIMIT",
        `More than ${maxPages} pages. Increase Max pages or page with ExclusiveStartKey.`,
      );
    },
  };
}

module.exports = function (RED) {
  registerService(RED, {
    type: "aws3-dynamodb",
    apiVersion: 1,
    client: DynamoDBClient,
    wrapClient: (raw) => lib.DynamoDBDocumentClient.from(raw, { marshallOptions: { removeUndefinedValues: true } }),
    operations: {
      get: { command: lib.GetCommand, fields: { table: "TableName" } },
      put: { command: lib.PutCommand, fields: { table: "TableName" } },
      update: { command: lib.UpdateCommand, fields: { table: "TableName" } },
      delete: { command: lib.DeleteCommand, fields: { table: "TableName" } },
      query: paged(lib.QueryCommand),
      scan: paged(lib.ScanCommand),
      batchGet: batch(lib.BatchGetCommand),
      batchWrite: batch(lib.BatchWriteCommand),
      transactGet: { command: lib.TransactGetCommand },
      transactWrite: { command: lib.TransactWriteCommand },
    },
  });
};
