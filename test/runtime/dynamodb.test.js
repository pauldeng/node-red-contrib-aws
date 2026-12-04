"use strict";
// T4: the aws3-dynamodb operations through real Node-RED and moto. One moto, one Node-RED for the file.
// The unprocessed pass-through uses a small HTTP stub, because moto never returns unprocessed items or keys.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { DynamoDBClient, CreateTableCommand, GetItemCommand } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");
const { startNodeRed } = require("../helpers/node-red");
const { startMoto } = require("../helpers/moto");

const stack = new AsyncDisposableStack();
let nr, moto, stub;
// Every request that reaches the stub, in order, and the scripted answers of one test (empty: STUB decides).
const log = [];
let script = [];
const requestsFor = (target) => log.filter((r) => r.target === target);
const aws = (endpoint) => ({
  region: "us-east-1",
  endpoint,
  credentials: { accessKeyId: "test", secretAccessKey: "test" },
});

// DynamoDB JSON 1.0 stub that answers BatchGetItem and BatchWriteItem with unprocessed work.
const STUB = {
  BatchGetItem: { Responses: { t: [] }, UnprocessedKeys: { t: { Keys: [{ id: { S: "a" } }] } } },
  BatchWriteItem: { UnprocessedItems: { t: [{ PutRequest: { Item: { id: { S: "a" }, n: { N: "1" } } } }] } },
};

before(async () => {
  moto = await startMoto();
  stack.defer(moto.stop);
  const raw = new DynamoDBClient(aws(moto.endpoint));
  const doc = DynamoDBDocumentClient.from(raw);
  try {
    await raw.send(
      new CreateTableCommand({
        TableName: "t",
        KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
        AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
        BillingMode: "PAY_PER_REQUEST",
      }),
    );
    await raw.send(
      new CreateTableCommand({
        TableName: "q",
        KeySchema: [
          { AttributeName: "pk", KeyType: "HASH" },
          { AttributeName: "sk", KeyType: "RANGE" },
        ],
        AttributeDefinitions: [
          { AttributeName: "pk", AttributeType: "S" },
          { AttributeName: "sk", AttributeType: "S" },
        ],
        BillingMode: "PAY_PER_REQUEST",
      }),
    );
    for (const n of [1, 2, 3, 4, 5])
      await doc.send(new PutCommand({ TableName: "q", Item: { pk: "p", sk: `s${n}`, n } }));
  } finally {
    raw.destroy();
  }
  stub = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const target = String(req.headers["x-amz-target"]).split(".")[1];
      log.push({ target, body: JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") });
      res.setHeader("content-type", "application/x-amz-json-1.0");
      res.end(JSON.stringify(script.shift() ?? STUB[target] ?? {}));
    });
  });
  stub.listen(0, "127.0.0.1");
  await once(stub, "listening");
  stack.defer(async () => {
    stub.closeAllConnections();
    stub.close();
    await once(stub, "close");
  });
  nr = await startNodeRed({ env: { AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test" } });
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

// Deploys Inject (or Function, if `func` is set) -> aws3-dynamodb -> Debug, with Catch -> the same Debug.
// Returns the whole message that reaches Debug: msg.payload on success, msg.error on failure.
let seq = 0;
async function call(operation, payload, { node = {}, func, endpoint } = {}) {
  const k = ++seq; // unique ids per deploy: reused ids replay old comms status
  const id = (n) => `${n}${k}`;
  const source = func
    ? { id: id("src"), type: "function", z: id("tab"), func, outputs: 1, wires: [[id("svc")]] }
    : {
        id: id("src"),
        type: "inject",
        z: id("tab"),
        payload: JSON.stringify(payload),
        payloadType: "json",
        wires: [[id("svc")]],
      };
  await nr.deploy([
    { id: id("tab"), type: "tab", label: "t" },
    { id: id("cfg"), type: "aws3-config", region: "us-east-1", endpoint: endpoint ?? moto.endpoint },
    source,
    {
      id: id("svc"),
      type: "aws3-dynamodb",
      z: id("tab"),
      aws: id("cfg"),
      operation,
      table: "t",
      ...node,
      wires: [[id("dbg")]],
    },
    { id: id("c"), type: "catch", z: id("tab"), scope: null, wires: [[id("dbg")]] },
    { id: id("dbg"), type: "debug", z: id("tab"), active: true, complete: "true", wires: [] },
  ]);
  const seen = nr.waitForDebug((d) => d.id === id("dbg"));
  await nr.inject(id("src"));
  return (await seen).msg;
}

test("update changes an item, delete removes it; a failed condition reaches Catch with the AWS error name", async () => {
  await call("put", { Item: { id: "u1", n: 1 } });
  const updated = await call("update", {
    Key: { id: "u1" },
    UpdateExpression: "SET n = n + :d",
    ExpressionAttributeValues: { ":d": 2 },
    ReturnValues: "ALL_NEW",
  });
  assert.deepEqual(updated.payload.Attributes, { id: "u1", n: 3 });

  const failed = await call("update", {
    Key: { id: "u1" },
    UpdateExpression: "SET n = :d",
    ConditionExpression: "n = :bad",
    ExpressionAttributeValues: { ":d": 9, ":bad": 100 },
  });
  assert.equal(failed.error.code, "ConditionalCheckFailedException");

  const deleted = await call("delete", { Key: { id: "u1" }, ReturnValues: "ALL_OLD" });
  assert.deepEqual(deleted.payload.Attributes, { id: "u1", n: 3 });
  assert.equal((await call("get", { Key: { id: "u1" } })).payload.Item, undefined);
});

const query = { KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": "p" } };
const sks = (payload) => payload.Items.map((i) => i.sk);

test("query and scan read one page by default; the response has no $metadata and keeps LastEvaluatedKey", async () => {
  for (const [operation, input] of [
    ["query", { ...query, Limit: 2 }],
    ["scan", { Limit: 2 }],
  ]) {
    const { payload } = await call(operation, { ...input, TableName: "q" });
    assert.deepEqual(sks(payload), ["s1", "s2"], operation);
    assert.equal(payload.Count, 2);
    assert.deepEqual(payload.LastEvaluatedKey, { pk: "p", sk: "s2" });
    assert.equal("$metadata" in payload, false);
  }
});

test("allPages reads every page for query and scan, starts at ExclusiveStartKey, and keeps Limit as page size", async () => {
  for (const operation of ["query", "scan"]) {
    const input = operation === "query" ? query : {};
    const all = (await call(operation, { ...input, Limit: 2 }, { node: { table: "q", allPages: true } })).payload;
    assert.deepEqual(sks(all), ["s1", "s2", "s3", "s4", "s5"], operation);
    assert.equal(all.Count, 5);
    assert.equal(all.ScannedCount, 5);
    assert.equal("LastEvaluatedKey" in all, false);
    assert.equal("$metadata" in all, false);

    const from = { ...input, Limit: 2, ExclusiveStartKey: { pk: "p", sk: "s2" } };
    const rest = (await call(operation, from, { node: { table: "q", allPages: true } })).payload;
    assert.deepEqual(sks(rest), ["s3", "s4", "s5"], operation);
  }
});

test("allPages with Select COUNT omits Items, like a single page", async () => {
  const { payload } = await call(
    "query",
    { ...query, Limit: 2, Select: "COUNT" },
    { node: { table: "q", allPages: true } },
  );
  assert.deepEqual(payload, { Count: 5, ScannedCount: 5 });
});

test("PAGE_LIMIT only when a LastEvaluatedKey remains after maxPages pages (5 items, Limit 2 = exactly 3 pages)", async () => {
  for (const operation of ["query", "scan"]) {
    const input = { ...(operation === "query" ? query : {}), Limit: 2 };
    const at = await call(operation, input, { node: { table: "q", allPages: true, maxPages: "3" } });
    assert.equal(at.payload.Count, 5, `${operation}: maxPages equal to the page count succeeds`);
    const below = await call(operation, input, { node: { table: "q", allPages: true, maxPages: "2" } });
    assert.equal(below.error.code, "PAGE_LIMIT", `${operation}: one page less fails`);
    assert.equal(below.payload.Limit, 2, "Catch gets the original message");
  }
});

const page = (ids, key) => ({
  Items: ids.map((i) => ({ id: { S: i } })),
  Count: ids.length,
  ScannedCount: ids.length,
  ...(key && { LastEvaluatedKey: key }),
});

test("allPages ends at an empty LastEvaluatedKey, like an absent one (no PAGE_LIMIT)", async () => {
  for (const operation of ["query", "scan"]) {
    log.length = 0;
    script = [page(["a"], {})];
    const node = { table: "q", allPages: true, maxPages: "1" };
    const out = await call(operation, { ...query }, { endpoint: stubEndpoint(), node });
    assert.deepEqual(out.payload, { Items: [{ id: "a" }], Count: 1, ScannedCount: 1 }, operation);
    assert.equal(log.length, 1, operation);
  }
});

test("allPages sends one more request when a non-empty LastEvaluatedKey comes back exactly at Limit; the request can return no items", async () => {
  for (const operation of ["query", "scan"]) {
    const target = operation === "query" ? "Query" : "Scan";
    const emptyPage = { Items: [], Count: 0, ScannedCount: 0 };
    const input = { ...(operation === "query" ? query : {}), Limit: 2 };
    log.length = 0;
    script = [page(["a", "b"], { id: { S: "b" } }), emptyPage];
    const node = { table: "q", allPages: true };
    const out = await call(operation, input, { endpoint: stubEndpoint(), node });
    assert.deepEqual(out.payload, { Items: [{ id: "a" }, { id: "b" }], Count: 2, ScannedCount: 2 }, operation);
    const sent = requestsFor(target);
    assert.equal(sent.length, 2, operation);
    assert.equal(sent[0].body.ExclusiveStartKey, undefined);
    assert.deepEqual(sent[1].body.ExclusiveStartKey, { id: { S: "b" } });
    assert.deepEqual([sent[0].body.Limit, sent[1].body.Limit], [2, 2]);

    log.length = 0;
    script = [page(["a", "b"], { id: { S: "b" } }), emptyPage];
    const capped = await call(operation, input, { endpoint: stubEndpoint(), node: { ...node, maxPages: "1" } });
    assert.equal(capped.error.code, "PAGE_LIMIT", `${operation}: a non-empty key after the last permitted page`);
    assert.equal(log.length, 1, operation);
  }
});

test("allPages adds up Count and ScannedCount over pages; a filter can remove a whole intermediate page", async () => {
  // Limit 2 over s1..s5 gives the pages (s1 s2) (s3 s4) (s5). The filter keeps s1 and s5: 1 + 0 + 1 items, 2 + 2 + 1 scanned.
  const filter = { FilterExpression: "sk = :a OR sk = :b" };
  const values = { ":a": "s1", ":b": "s5" };
  for (const operation of ["query", "scan"]) {
    const input =
      operation === "query"
        ? { ...query, ...filter, ExpressionAttributeValues: { ":p": "p", ...values }, Limit: 2 }
        : { ...filter, ExpressionAttributeValues: values, Limit: 2 };
    const { payload } = await call(operation, input, { node: { table: "q", allPages: true } });
    assert.deepEqual(sks(payload), ["s1", "s5"], operation);
    assert.equal(payload.Count, 2, operation);
    assert.equal(payload.ScannedCount, 5, operation);
  }
});

test("allPages accepts only the booleans true and false, or no value; any other value is INVALID_CONFIG at startup", async () => {
  const input = { ...query, Limit: 2, TableName: "q" };
  const cases = [
    [true, 5],
    [false, 2],
    ["absent", 2],
  ];
  for (const [value, count] of cases) {
    const node = value === "absent" ? { table: "q" } : { table: "q", allPages: value };
    const out = await call("query", input, { node });
    assert.equal(out.payload.Count, count, `allPages=${value}`);
  }
  for (const value of ["true", "false", "", null, 1, 0, ["true"]]) {
    const out = await call("query", input, { node: { table: "q", allPages: value } });
    assert.equal(out.error.code, "INVALID_CONFIG", `allPages=${JSON.stringify(value)}`);
  }
});

test("maxPages is validated at startup, only for allPages", async () => {
  const send = (node) => call("query", { ...query, TableName: "q" }, { node });
  for (const maxPages of ["0", "1001", "1.5", "abc"]) {
    const out = await send({ allPages: true, maxPages });
    assert.equal(out.error.code, "INVALID_CONFIG", `maxPages=${maxPages}`);
  }
  assert.equal((await send({ allPages: true, maxPages: "" })).payload.Count, 5, "blank = default 10");
  assert.equal((await send({ allPages: false, maxPages: "0" })).payload.Count, 5, "not used without allPages");
});

test("batchWrite and batchGet round-trip; transactWrite and transactGet round-trip; a failed transaction reaches Catch", async () => {
  const written = await call("batchWrite", {
    RequestItems: { t: [{ PutRequest: { Item: { id: "b1", n: 1 } } }, { PutRequest: { Item: { id: "b2", n: 2 } } }] },
  });
  assert.deepEqual(written.payload.UnprocessedItems, {});
  assert.equal("$metadata" in written.payload, false);
  const got = await call("batchGet", { RequestItems: { t: { Keys: [{ id: "b1" }, { id: "b2" }] } } });
  assert.equal("$metadata" in got.payload, false);
  assert.deepEqual(
    got.payload.Responses.t.sort((a, b) => a.id.localeCompare(b.id)),
    [
      { id: "b1", n: 1 },
      { id: "b2", n: 2 },
    ],
  );

  await call("transactWrite", {
    TransactItems: [
      { Put: { TableName: "t", Item: { id: "x1", n: 1 } } },
      { Put: { TableName: "t", Item: { id: "x2", n: 2 } } },
    ],
  });
  const tx = await call("transactGet", {
    TransactItems: [{ Get: { TableName: "t", Key: { id: "x1" } } }, { Get: { TableName: "t", Key: { id: "x2" } } }],
  });
  assert.deepEqual(tx.payload.Responses, [{ Item: { id: "x1", n: 1 } }, { Item: { id: "x2", n: 2 } }]);

  const failed = await call("transactWrite", {
    TransactItems: [
      { Put: { TableName: "t", Item: { id: "x3" } } },
      {
        ConditionCheck: {
          TableName: "t",
          Key: { id: "x1" },
          ConditionExpression: "n = :v",
          ExpressionAttributeValues: { ":v": 99 },
        },
      },
    ],
  });
  assert.equal(failed.error.code, "TransactionCanceledException");
  assert.equal((await call("get", { Key: { id: "x3" } })).payload.Item, undefined, "the transaction wrote nothing");
});

const stubEndpoint = () => `http://127.0.0.1:${stub.address().port}`;

test("batchGet and batchWrite return UnprocessedKeys and UnprocessedItems unchanged, with one request each and no retry", async () => {
  const endpoint = stubEndpoint();
  log.length = 0;
  script = [];
  const get = await call("batchGet", { RequestItems: { t: { Keys: [{ id: "a" }] } } }, { endpoint });
  assert.deepEqual(get.payload.UnprocessedKeys, { t: { Keys: [{ id: "a" }] } });
  assert.equal(requestsFor("BatchGetItem").length, 1);
  assert.equal(requestsFor("BatchWriteItem").length, 0, "no other operation ran");
  const write = await call(
    "batchWrite",
    { RequestItems: { t: [{ PutRequest: { Item: { id: "a", n: 1 } } }] } },
    { endpoint },
  );
  assert.deepEqual(write.payload.UnprocessedItems, { t: [{ PutRequest: { Item: { id: "a", n: 1 } } }] });
  assert.equal(requestsFor("BatchWriteItem").length, 1);
  assert.equal(requestsFor("BatchGetItem").length, 1);
});

test("a retry of UnprocessedItems writes the same attribute types: a string set stays SS, not L", async () => {
  log.length = 0;
  const unprocessed = {
    UnprocessedItems: { t: [{ PutRequest: { Item: { id: { S: "a" }, tags: { SS: ["a", "b"] } } } }] },
  };
  script = [unprocessed, unprocessed];
  const k = ++seq;
  const id = (n) => `${n}${k}`;
  const service = (n, wires) => ({
    id: id(n),
    type: "aws3-dynamodb",
    z: id("tab"),
    aws: id("cfg"),
    operation: "batchWrite",
    wires: [[wires]],
  });
  await nr.deploy([
    { id: id("tab"), type: "tab", label: "t" },
    { id: id("cfg"), type: "aws3-config", region: "us-east-1", endpoint: stubEndpoint() },
    {
      id: id("src"),
      type: "inject",
      z: id("tab"),
      payload: '{"RequestItems":{"t":[{"PutRequest":{"Item":{"id":"a"}}}]}}',
      payloadType: "json",
      wires: [[id("first")]],
    },
    service("first", id("retry")),
    {
      id: id("retry"),
      type: "function",
      z: id("tab"),
      func: "msg.payload = { RequestItems: msg.payload.UnprocessedItems }; return msg;",
      outputs: 1,
      wires: [[id("second")]],
    },
    service("second", id("dbg")),
    { id: id("c"), type: "catch", z: id("tab"), scope: null, wires: [[id("dbg")]] },
    { id: id("dbg"), type: "debug", z: id("tab"), active: true, complete: "true", wires: [] },
  ]);
  const seen = nr.waitForDebug((d) => d.id === id("dbg"));
  await nr.inject(id("src"));
  const out = (await seen).msg;
  assert.equal(out.error, undefined, JSON.stringify(out.error));
  const writes = requestsFor("BatchWriteItem");
  assert.equal(writes.length, 2, "one request for each node, no automatic retry");
  assert.deepEqual(writes[0].body.RequestItems.t[0].PutRequest.Item, { id: { S: "a" } });
  assert.deepEqual(writes[1].body.RequestItems.t[0].PutRequest.Item, { id: { S: "a" }, tags: { SS: ["a", "b"] } });
});

test("a Set made in a Function node is stored as a DynamoDB set and reads back as an array", async () => {
  await call("put", null, { func: 'msg.payload = { Item: { id: "set1", tags: new Set(["a", "b"]) } }; return msg;' });
  const raw = new DynamoDBClient(aws(moto.endpoint));
  try {
    const { Item } = await raw.send(new GetItemCommand({ TableName: "t", Key: { id: { S: "set1" } } }));
    assert.deepEqual(Item.tags.SS?.sort(), ["a", "b"], "stored as SS, not as a list");
  } finally {
    raw.destroy();
  }
  const { payload } = await call("get", { Key: { id: "set1" } });
  assert.deepEqual(payload.Item.tags.sort(), ["a", "b"]);
  assert.ok(Array.isArray(payload.Item.tags));
});
