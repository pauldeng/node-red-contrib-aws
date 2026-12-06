"use strict";
// A stand-in for an AWS SDK v3 client, so that this template runs without AWS and without credentials.
// Replace this file with `@aws-sdk/client-<service>`: put the client in "dependencies" and require its client class and
// command classes in nodes/aws3-example.js instead of this file.
//
// It has the shape that core relies on:
//   - new ExampleClient(config): config is what aws3-config gives (region, endpoint, credentials, maxAttempts, retryMode)
//   - await client.send(command, { abortSignal }): the result has $metadata, an error has name, message and $metadata
//   - client.destroy(): aws3-config calls it when it closes
const timers = require("node:timers/promises");
const { randomUUID } = require("node:crypto");

const PAGE_SIZE = 10;
// 25 items: a full listing needs 3 pages of 10.
const ITEMS = Array.from({ length: 25 }, (_, i) => {
  const n = String(i + 1).padStart(2, "0");
  // Tags is a Set, as some SDK results have: normalize turns it into an array that JSON and the debug sidebar can show.
  return { ItemId: `item-${n}`, Name: `Item ${n}`, Tags: new Set(i % 2 ? ["odd"] : ["even"]) };
});

const metadata = (httpStatusCode) => ({ httpStatusCode, requestId: randomUUID() });

// An SDK error has no `code`: core turns its name into msg.error.code (for example "ItemNotFoundException").
function serviceError(name, message, httpStatusCode) {
  const err = new Error(message);
  err.name = name;
  err.$fault = "client";
  err.$metadata = metadata(httpStatusCode);
  return err;
}
const invalid = (message) => serviceError("ValidationException", message, 400);

// A command only carries its input, like an SDK command.
class EchoCommand {
  constructor(input) {
    this.input = input;
  }
}
class GetItemCommand {
  constructor(input) {
    this.input = input;
  }
}
class ListItemsCommand {
  constructor(input) {
    this.input = input;
  }
}
// Writes an item to the store that StoreId names (a destination key: the request goes to that store).
class PutItemCommand {
  constructor(input) {
    this.input = input;
  }
}

class ExampleClient {
  constructor(config = {}) {
    this.config = config; // an SDK client keeps its resolved config here too
    this.destroyed = false;
    this.stores = new Map(); // StoreId -> Map of ItemId -> item
  }

  async send(command, { abortSignal } = {}) {
    if (this.destroyed) throw new Error("The client is destroyed");
    abortSignal?.throwIfAborted(); // the SDK does not start a request whose signal has already aborted
    const input = command.input ?? {};
    if (command instanceof EchoCommand) return this.echo(input, abortSignal);
    if (command instanceof GetItemCommand) return this.getItem(input);
    if (command instanceof ListItemsCommand) return this.listItems(input);
    if (command instanceof PutItemCommand) return this.putItem(input);
    throw new TypeError("Unknown command");
  }

  // Echo returns Message. DelayMs waits first, and the wait stops when the signal aborts (timeout or close).
  async echo({ Message, DelayMs }, abortSignal) {
    if (DelayMs !== undefined) {
      if (!Number.isInteger(DelayMs) || DelayMs < 0 || DelayMs > 60_000)
        throw invalid("DelayMs must be an integer from 0 to 60000");
      await timers.setTimeout(DelayMs, undefined, { signal: abortSignal });
    }
    return { Message, $metadata: metadata(200) };
  }

  getItem({ ItemId }) {
    if (typeof ItemId !== "string" || ItemId === "") throw invalid("ItemId is required");
    const item = ITEMS.find((i) => i.ItemId === ItemId);
    if (!item) throw serviceError("ItemNotFoundException", "The item does not exist", 404);
    return { Item: { ...item, Tags: new Set(item.Tags) }, $metadata: metadata(200) };
  }

  // One page of PAGE_SIZE items. NextToken is the index of the next item, absent on the last page.
  listItems({ NextToken }) {
    const valid =
      NextToken === undefined ||
      (typeof NextToken === "string" && /^[1-9]\d*$/.test(NextToken) && Number(NextToken) < ITEMS.length);
    if (!valid) throw invalid("NextToken is not valid");
    const start = Number(NextToken ?? 0);
    const end = start + PAGE_SIZE;
    return {
      Items: ITEMS.slice(start, end).map((i) => ({ ...i, Tags: new Set(i.Tags) })),
      ...(end < ITEMS.length && { NextToken: String(end) }),
      $metadata: metadata(200),
    };
  }

  // Count is the number of items in the store after the write.
  putItem({ StoreId, Item }) {
    if (typeof StoreId !== "string" || StoreId === "") throw invalid("StoreId is required");
    if (typeof Item?.ItemId !== "string" || Item.ItemId === "") throw invalid("Item.ItemId is required");
    if (!this.stores.has(StoreId)) this.stores.set(StoreId, new Map());
    const store = this.stores.get(StoreId);
    store.set(Item.ItemId, Item);
    return { StoreId, ItemId: Item.ItemId, Count: store.size, $metadata: metadata(200) };
  }

  destroy() {
    this.destroyed = true;
  }
}

module.exports = { ExampleClient, EchoCommand, GetItemCommand, ListItemsCommand, PutItemCommand, PAGE_SIZE, ITEMS };
