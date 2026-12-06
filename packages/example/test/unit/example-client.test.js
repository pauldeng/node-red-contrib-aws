"use strict";
// The stand-in client alone: the error paths that a flow does not reach cheaply. The runtime tests cover the rest
// through Node-RED. A real service package has no such file: it does not test the AWS SDK.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  ExampleClient,
  EchoCommand,
  GetItemCommand,
  ListItemsCommand,
  PutItemCommand,
  PAGE_SIZE,
  ITEMS,
} = require("../../lib/example-client");

// An SDK-shaped error: a name and $metadata, and no code (core makes msg.error.code from the name).
const sdkError = (name, httpStatusCode) => (err) => {
  assert.equal(err.name, name);
  assert.equal(err.code, undefined);
  assert.equal(err.$metadata.httpStatusCode, httpStatusCode);
  assert.equal(typeof err.$metadata.requestId, "string");
  return true;
};

test("keeps the config that aws3-config gives", () => {
  const config = { region: "us-east-1", maxAttempts: 3, retryMode: "standard" };
  assert.equal(new ExampleClient(config).config, config);
});

test("a result has $metadata (DelayMs 0 waits for nothing)", async () => {
  const out = await new ExampleClient().send(new EchoCommand({ Message: 1, DelayMs: 0 }));
  assert.equal(out.Message, 1);
  assert.equal(out.$metadata.httpStatusCode, 200);
});

test("input errors are ValidationException", async () => {
  const client = new ExampleClient();
  const invalid = sdkError("ValidationException", 400);
  await assert.rejects(client.send(new EchoCommand({ DelayMs: -1 })), invalid);
  await assert.rejects(client.send(new EchoCommand({ DelayMs: 1.5 })), invalid);
  await assert.rejects(client.send(new GetItemCommand({})), invalid);
  await assert.rejects(client.send(new PutItemCommand({ Item: { ItemId: "a" } })), invalid);
  await assert.rejects(client.send(new PutItemCommand({ StoreId: "s" })), invalid);
  await assert.rejects(client.send(new PutItemCommand({ StoreId: "s", Item: { ItemId: "" } })), invalid);
  for (const NextToken of ["abc", "-10", "25", "05", 10]) {
    await assert.rejects(client.send(new ListItemsCommand({ NextToken })), invalid, `NextToken ${NextToken}`);
  }
});

test("an unknown item is ItemNotFoundException", async () => {
  await assert.rejects(
    new ExampleClient().send(new GetItemCommand({ ItemId: "nope" })),
    sdkError("ItemNotFoundException", 404),
  );
});

test("putItem keeps an item in the store that StoreId names", async () => {
  const client = new ExampleClient();
  const put = (StoreId, ItemId) => client.send(new PutItemCommand({ StoreId, Item: { ItemId } }));
  assert.equal((await put("a", "x")).Count, 1);
  assert.equal((await put("a", "x")).Count, 1); // the same ItemId replaces the item
  assert.equal((await put("a", "y")).Count, 2);
  const other = await put("b", "x"); // each store has its own items
  assert.deepEqual([other.StoreId, other.ItemId, other.Count], ["b", "x", 1]);
});

test("pages of PAGE_SIZE items, linked by NextToken", async () => {
  const client = new ExampleClient();
  const first = await client.send(new ListItemsCommand({}));
  assert.equal(first.Items.length, PAGE_SIZE);
  assert.equal(first.NextToken, String(PAGE_SIZE));
  const last = await client.send(new ListItemsCommand({ NextToken: "20" }));
  assert.equal(last.Items.length, ITEMS.length - 20);
  assert.equal(last.NextToken, undefined);
});

test("DelayMs stops when the signal aborts", async () => {
  const controller = new AbortController();
  const sent = new ExampleClient().send(new EchoCommand({ DelayMs: 60_000 }), { abortSignal: controller.signal });
  controller.abort();
  await assert.rejects(sent, { name: "AbortError" });
});

test("an aborted signal, an unknown command, and a destroyed client fail at once", async () => {
  const client = new ExampleClient();
  await assert.rejects(client.send(new EchoCommand({}), { abortSignal: AbortSignal.abort() }), { name: "AbortError" });
  await assert.rejects(client.send({ input: {} }), TypeError);
  client.destroy();
  await assert.rejects(client.send(new EchoCommand({})), /destroyed/);
});
