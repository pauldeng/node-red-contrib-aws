"use strict";
// The runtime of aws3-example. Core (registerService) does the rest: the config node, the client, the queue, the
// timeout, the close, the input and output properties, and the error codes.
const { registerService, AwsNodeError, normalize, parseNumber } = require("@pauldeng/node-red-contrib-aws");
// With a real service: require("@aws-sdk/client-<service>") here.
const { ExampleClient, EchoCommand, GetItemCommand, ListItemsCommand } = require("../lib/example-client");

// The editor saves a number as a string, and an imported flow can hold anything: parseNumber checks both.
// The editor validator of maxPages has the same rule (1 to 100, an integer).
const maxPagesOf = (config) =>
  parseNumber(config.maxPages, { name: "maxPages", min: 1, max: 100, integer: true, def: 10 });

module.exports = function (RED) {
  registerService(RED, {
    type: "aws3-example",
    apiVersion: 1,
    client: ExampleClient,
    operations: {
      // One command, one call: core sends it and removes $metadata from the result.
      echo: { command: EchoCommand },
      // fields: the node property itemId fills the input key ItemId. A message with another ItemId fails with
      // INVALID_INPUT unless Override is on (the resource lock).
      getItem: { command: GetItemCommand, fields: { itemId: "ItemId" } },
      listItems: {
        // Runs once at start: a bad maxPages latches INVALID_CONFIG and every message fails with it.
        validate: (config) => {
          maxPagesOf(config);
        },
        // run: work that one command cannot do. Pass signal to every call, so that timeout and close stop it.
        run: async ({ client, input, config, signal }) => {
          const maxPages = maxPagesOf(config);
          const items = [];
          let token = input.NextToken;
          for (let page = 0; page < maxPages; page++) {
            // core does not normalize a run result: do it here (it removes $metadata and turns each Set into an array).
            const out = normalize(
              await client.send(new ListItemsCommand({ ...input, NextToken: token }), { abortSignal: signal }),
            );
            items.push(...out.Items);
            token = out.NextToken;
            if (!token) return { Items: items, Count: items.length };
          }
          // A static message: never put input values in it.
          throw new AwsNodeError("PAGE_LIMIT", "There are more pages than Max pages. Increase Max pages.");
        },
      },
    },
  });
};
