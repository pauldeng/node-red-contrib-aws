"use strict";
// The runtime of aws3-example. Core (registerService) does the rest: the config node, the client, the queue, the
// timeout, the close, the input and output properties, and the error codes.
const { registerService, AwsNodeError, normalize, parseNumber } = require("@pauldeng/node-red-contrib-aws");
// With a real service: require("@aws-sdk/client-<service>") here.
const {
  ExampleClient,
  EchoCommand,
  GetItemCommand,
  ListItemsCommand,
  PutItemCommand,
} = require("../lib/example-client");

// The editor saves a number as a string, and an imported flow can hold anything: parseNumber checks both.
// The editor validator of maxPages has the same rule (1 to 100, an integer).
const maxPagesOf = (config) =>
  parseNumber(config.maxPages, { name: "maxPages", min: 1, max: 100, integer: true, def: 10 });

// A boolean option is true, false or absent at runtime. Absent means false. A string such as "true" is not accepted:
// an imported flow can carry one, and Node-RED shows any non-empty string as checked.
const allPagesOf = (config) => {
  if (config.allPages === undefined) return false;
  if (typeof config.allPages !== "boolean") throw new AwsNodeError("INVALID_CONFIG", "allPages must be true or false");
  return config.allPages;
};

// A destination key: the node property is required, and Override is never allowed for it. Runs once at start.
const requireStore = (config) => {
  if (typeof config.storeId !== "string" || config.storeId === "")
    throw new AwsNodeError("INVALID_CONFIG", "Store is required");
  if (config.allowOverride === true) throw new AwsNodeError("INVALID_CONFIG", "Override is not allowed for the store");
};

// run: work that one command cannot do. Pass signal to every call, so that timeout and close stop it.
// It is a named function, so that a unit test can call it with a fake client (the module exports it below).
async function listItems({ client, input, config, signal }) {
  // All pages off (or absent): one page, with its NextToken.
  if (!allPagesOf(config)) return normalize(await client.send(new ListItemsCommand(input), { abortSignal: signal }));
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
}

module.exports = function (RED) {
  registerService(RED, {
    type: "aws3-example",
    apiVersion: 1,
    client: ExampleClient,
    operations: {
      // One command, one call: core sends it and removes $metadata from the result.
      echo: { command: EchoCommand },
      // fields: the node property itemId fills the input key ItemId. A message with another ItemId fails with
      // INVALID_INPUT unless Override is on (the resource lock). Override is allowed: the item is not a destination.
      getItem: { command: GetItemCommand, fields: { itemId: "ItemId" } },
      // A destination key: StoreId chooses where the request goes. Locked: the property is required, and a message
      // can never give another StoreId than the property.
      putItem: { command: PutItemCommand, fields: { storeId: "StoreId" }, validate: requireStore },
      listItems: {
        // Runs once at start: a bad maxPages (with All pages on) latches INVALID_CONFIG, and every message fails with it.
        validate: (config) => {
          if (allPagesOf(config)) maxPagesOf(config);
        },
        run: listItems,
      },
    },
  });
};
// The pure helpers, for unit tests. A test calls these exports. It does not reach into the spec.
module.exports.allPagesOf = allPagesOf;
module.exports.maxPagesOf = maxPagesOf;
module.exports.requireStore = requireStore;
module.exports.listItems = listItems;
