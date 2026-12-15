"use strict";
// T4: the aws3-dynamodb operations through real Node-RED and the AWS test target. One Node-RED for the file.
// Portable tests run against LocalStack and real AWS. The tests that need a scripted answer use a small HTTP stub
// (local only, no AWS, so they also run in `none` mode): no AWS backend returns unprocessed items or keys on demand,
// and none lets a test choose the page contents.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { once } = require("node:events");
const { GetItemCommand } = require("@aws-sdk/client-dynamodb");
const { DynamoDBDocumentClient, PutCommand } = require("@aws-sdk/lib-dynamodb");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { startTarget, skipReason } = require("../helpers/aws-target");

const stack = new AsyncDisposableStack();
let t, nr, stub;
let tbl = "t"; // placeholders in `none` mode: the stub ignores table names
let qtbl = "q";
const portable = { skip: skipReason() };
const stubOnly = { skip: skipReason({ aws: false, localOnly: "scripted answers from a fake endpoint" }) };
// Every request that reaches the stub, in order, and the scripted answers of one test (empty: STUB decides).
const log = [];
let script = [];
const requestsFor = (target) => log.filter((r) => r.target === target);

// DynamoDB JSON 1.0 stub that answers BatchGetItem with unprocessed work.
const STUB = {
  BatchGetItem: { Responses: { t: [] }, UnprocessedKeys: { t: { Keys: [{ id: { S: "a" } }] } } },
};

before(async () => {
  t = await startTarget();
  stack.defer(t.stop);
  if (t.mode !== "none") {
    tbl = await t.createTable({
      TableName: t.name("t"),
      KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
      AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
    });
    qtbl = await t.createTable({
      TableName: t.name("q"),
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
      AttributeDefinitions: [
        { AttributeName: "pk", AttributeType: "S" },
        { AttributeName: "sk", AttributeType: "S" },
      ],
    });
    const doc = DynamoDBDocumentClient.from(t.ddb);
    for (const n of [1, 2, 3, 4, 5])
      await doc.send(
        new PutCommand({
          TableName: qtbl,
          Item: { pk: "p", sk: `s${n}`, n, tags: new Set(["a"]), bin: new Uint8Array([n]) },
        }),
      );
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
  nr = await startNodeRed({ env: t.childEnv });
  stack.defer(nr.stop);
});
after(() => stack.disposeAsync());

// Deploys Inject (or Function, if `func` is set) -> aws3-dynamodb -> Debug, with Catch -> the same Debug.
// Returns the whole message that reaches Debug: msg.payload on success, msg.error on failure.
let seq = 0;
async function call(operation, payload, { node = {}, func, endpoint } = {}) {
  const k = ++seq; // unique ids per deploy: statusLog keeps the last status of an id across deploys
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
    { id: id("cfg"), type: "aws3-config", region: t.region, endpoint: endpoint ?? t.endpoint ?? "" },
    source,
    {
      id: id("svc"),
      type: "aws3-dynamodb",
      z: id("tab"),
      aws: id("cfg"),
      operation,
      table: tbl,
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

test(
  "update changes an item, delete removes it; a failed condition reaches Catch with the AWS error name",
  portable,
  async () => {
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
    assert.equal((await call("get", { Key: { id: "u1" }, ConsistentRead: true })).payload.Item, undefined);
  },
);

test(
  "lock: a message cannot name another table unless Allow override is on; the same table is accepted",
  portable,
  async () => {
    const scan = { ConsistentRead: true, Limit: 1 };
    const same = await call("scan", { ...scan, TableName: tbl });
    assert.equal(same.error, undefined);
    const other = await call("scan", { ...scan, TableName: qtbl });
    assert.equal(other.error.code, "INVALID_INPUT");
    assert.ok(!other.error.message.includes(qtbl), "the message names the key, not the value");
    assert.ok(!other.error.message.includes(tbl), "nor the value of the node");
    assert.match(other.error.message, /TableName/);
    const over = await call("scan", { ...scan, TableName: qtbl }, { node: { allowOverride: true } });
    assert.equal(over.payload.Items.length, 1, "the table of the message wins");
  },
);

test(
  "Read from and Write to: the input and the result use other msg properties; payload stays as it is",
  portable,
  async () => {
    const put = 'msg.req = { Item: { id: "io1", n: 7 } };\nmsg.payload = "keep";\nreturn msg;';
    const node = { inProp: "req", outProp: "out.res" };
    const stored = await call("put", undefined, { func: put, node });
    assert.deepEqual([stored.payload, stored.out.res], ["keep", {}]);
    const get = 'msg.req = { Key: { id: "io1" }, ConsistentRead: true };\nreturn msg;';
    assert.deepEqual((await call("get", undefined, { func: get, node })).out.res.Item, { id: "io1", n: 7 });
    const bad = await call("get", undefined, { func: get, node: { inProp: "req..x" } });
    assert.equal(bad.error.code, "INVALID_CONFIG");
    // The write to outProp fails because msg.out is not an object: INVALID_INPUT, not a silent success.
    const scalar = await call("get", undefined, { func: `msg.out = "text";\n${get}`, node });
    assert.equal(scalar.error.code, "INVALID_INPUT");
    assert.ok(scalar.error.message.includes("out.res"));
  },
);

const query = { KeyConditionExpression: "pk = :p", ExpressionAttributeValues: { ":p": "p" }, ConsistentRead: true };
const sks = (payload) => payload.Items.map((i) => i.sk);

test(
  "query and scan read one page by default; the response has no $metadata and keeps LastEvaluatedKey",
  portable,
  async () => {
    for (const [operation, input] of [
      ["query", { ...query, Limit: 2 }],
      ["scan", { Limit: 2, ConsistentRead: true }],
    ]) {
      const { payload } = await call(operation, { ...input, TableName: qtbl }, { node: { table: qtbl } });
      assert.deepEqual(sks(payload), ["s1", "s2"], operation);
      assert.equal(payload.Count, 2);
      assert.deepEqual(payload.LastEvaluatedKey, { pk: "p", sk: "s2" });
      assert.equal("$metadata" in payload, false);
    }
  },
);

test(
  "allPages reads every page for query and scan, starts at ExclusiveStartKey, and keeps Limit as page size",
  portable,
  async () => {
    for (const operation of ["query", "scan"]) {
      const input = operation === "query" ? query : { ConsistentRead: true };
      const all = (await call(operation, { ...input, Limit: 2 }, { node: { table: qtbl, allPages: true } })).payload;
      assert.deepEqual(sks(all), ["s1", "s2", "s3", "s4", "s5"], operation);
      assert.equal(all.Count, 5);
      assert.equal(all.ScannedCount, 5);
      assert.equal("LastEvaluatedKey" in all, false);
      assert.equal("$metadata" in all, false);
      for (const item of all.Items) {
        assert.deepEqual(item.tags, ["a"], "a Set of every page is an array");
        assert.deepEqual(
          [item.bin.type, item.bin.data],
          ["Buffer", [item.n]],
          "a Uint8Array of every page is a Buffer",
        );
      }

      const from = { ...input, Limit: 2, ExclusiveStartKey: { pk: "p", sk: "s2" } };
      const rest = (await call(operation, from, { node: { table: qtbl, allPages: true } })).payload;
      assert.deepEqual(sks(rest), ["s3", "s4", "s5"], operation);
    }
  },
);

test("allPages with Select COUNT omits Items, like a single page", portable, async () => {
  const { payload } = await call(
    "query",
    { ...query, Limit: 2, Select: "COUNT" },
    { node: { table: qtbl, allPages: true } },
  );
  assert.deepEqual(payload, { Count: 5, ScannedCount: 5 });
});

test(
  "PAGE_LIMIT only when a LastEvaluatedKey remains after maxPages pages (5 items, Limit 2 = exactly 3 pages)",
  portable,
  async () => {
    for (const operation of ["query", "scan"]) {
      const input = { ...(operation === "query" ? query : { ConsistentRead: true }), Limit: 2 };
      const at = await call(operation, input, { node: { table: qtbl, allPages: true, maxPages: "3" } });
      assert.equal(at.payload.Count, 5, `${operation}: maxPages equal to the page count succeeds`);
      const below = await call(operation, input, { node: { table: qtbl, allPages: true, maxPages: "2" } });
      assert.equal(below.error.code, "PAGE_LIMIT", `${operation}: one page less fails`);
      assert.equal(below.payload.Limit, 2, "Catch gets the original message");
    }
  },
);

// DynamoDB (real AWS and LocalStack, probe 9) returns LastEvaluatedKey when a page ends exactly at Limit, even
// if no item follows. 5 items with Limit 5: one full page, then one empty page. This is the exact boundary.
test(
  "PAGE_LIMIT at the exact boundary: Limit equal to the item count still returns a key, so it needs one page more",
  portable,
  async () => {
    for (const operation of ["query", "scan"]) {
      const input = { ...(operation === "query" ? query : { ConsistentRead: true }), Limit: 5 };
      const single = await call(operation, { ...input, TableName: qtbl }, { node: { table: qtbl } });
      assert.equal(single.payload.Count, 5, operation);
      assert.deepEqual(single.payload.LastEvaluatedKey, { pk: "p", sk: "s5" }, `${operation}: key at exactly Limit`);
      const one = await call(operation, input, { node: { table: qtbl, allPages: true, maxPages: "1" } });
      assert.equal(one.error.code, "PAGE_LIMIT", `${operation}: the key remains after the one permitted page`);
      const two = await call(operation, input, { node: { table: qtbl, allPages: true, maxPages: "2" } });
      assert.equal(two.payload.Count, 5, operation);
      assert.equal("LastEvaluatedKey" in two.payload, false, operation);
    }
  },
);

const page = (ids, key) => ({
  Items: ids.map((i) => ({ id: { S: i } })),
  Count: ids.length,
  ScannedCount: ids.length,
  ...(key && { LastEvaluatedKey: key }),
});

test("allPages ends at an empty LastEvaluatedKey, like an absent one (no PAGE_LIMIT)", stubOnly, async () => {
  for (const operation of ["query", "scan"]) {
    log.length = 0;
    script = [page(["a"], {})];
    const node = { table: qtbl, allPages: true, maxPages: "1" };
    const out = await call(operation, { ...query }, { endpoint: stubEndpoint(), node });
    assert.deepEqual(out.payload, { Items: [{ id: "a" }], Count: 1, ScannedCount: 1 }, operation);
    assert.equal(log.length, 1, operation);
  }
});

test(
  "allPages adds up Count and ScannedCount over pages; a filter can remove a whole intermediate page",
  portable,
  async () => {
    // Limit 2 over s1..s5 gives the pages (s1 s2) (s3 s4) (s5). The filter keeps s1 and s5: 1 + 0 + 1 items, 2 + 2 + 1 scanned.
    // The filter uses the non-key attribute n: DynamoDB rejects a filter on a key attribute.
    const filter = { FilterExpression: "n = :a OR n = :b" };
    const values = { ":a": 1, ":b": 5 };
    for (const operation of ["query", "scan"]) {
      const input =
        operation === "query"
          ? { ...query, ...filter, ExpressionAttributeValues: { ":p": "p", ...values }, Limit: 2 }
          : { ...filter, ExpressionAttributeValues: values, Limit: 2, ConsistentRead: true };
      const out = await call(operation, input, { node: { table: qtbl, allPages: true } });
      assert.equal(out.error, undefined, `${operation}: ${out.error?.message}`);
      const { payload } = out;
      assert.deepEqual(sks(payload), ["s1", "s5"], operation);
      assert.equal(payload.Count, 2, operation);
      assert.equal(payload.ScannedCount, 5, operation);
    }
  },
);

test(
  "allPages accepts only the booleans true and false, or no value; any other value is INVALID_CONFIG at startup",
  portable,
  async () => {
    const input = { ...query, Limit: 2, TableName: qtbl };
    const cases = [
      [true, 5],
      [false, 2],
      ["absent", 2],
    ];
    for (const [value, count] of cases) {
      const node = value === "absent" ? { table: qtbl } : { table: qtbl, allPages: value };
      const out = await call("query", input, { node });
      assert.equal(out.payload.Count, count, `allPages=${value}`);
    }
    for (const value of ["true", "false", "", null, 1, 0, ["true"]]) {
      const out = await call("query", input, { node: { table: qtbl, allPages: value } });
      assert.equal(out.error.code, "INVALID_CONFIG", `allPages=${JSON.stringify(value)}`);
    }
  },
);

test("maxPages is validated at startup, only for allPages", portable, async () => {
  const send = (node) => call("query", { ...query, TableName: qtbl }, { node: { table: qtbl, ...node } });
  for (const maxPages of ["0", "1001", "1.5", "abc"]) {
    const out = await send({ allPages: true, maxPages });
    assert.equal(out.error.code, "INVALID_CONFIG", `maxPages=${maxPages}`);
  }
  assert.equal((await send({ allPages: true, maxPages: "" })).payload.Count, 5, "blank = default 10");
  assert.equal((await send({ allPages: false, maxPages: "0" })).payload.Count, 5, "not used without allPages");
});

test(
  "batchWrite and batchGet round-trip; transactWrite and transactGet round-trip; a failed transaction reaches Catch",
  portable,
  async () => {
    const written = await call("batchWrite", {
      RequestItems: {
        [tbl]: [{ PutRequest: { Item: { id: "b1", n: 1 } } }, { PutRequest: { Item: { id: "b2", n: 2 } } }],
      },
    });
    assert.deepEqual(written.payload.UnprocessedItems, {});
    assert.equal("$metadata" in written.payload, false);
    const got = await call("batchGet", {
      RequestItems: { [tbl]: { Keys: [{ id: "b1" }, { id: "b2" }], ConsistentRead: true } },
    });
    assert.equal("$metadata" in got.payload, false);
    assert.deepEqual(
      got.payload.Responses[tbl].sort((a, b) => a.id.localeCompare(b.id)),
      [
        { id: "b1", n: 1 },
        { id: "b2", n: 2 },
      ],
    );

    await call("transactWrite", {
      TransactItems: [
        { Put: { TableName: tbl, Item: { id: "x1", n: 1 } } },
        { Put: { TableName: tbl, Item: { id: "x2", n: 2 } } },
      ],
    });
    const tx = await call("transactGet", {
      TransactItems: [{ Get: { TableName: tbl, Key: { id: "x1" } } }, { Get: { TableName: tbl, Key: { id: "x2" } } }],
    });
    assert.deepEqual(tx.payload.Responses, [{ Item: { id: "x1", n: 1 } }, { Item: { id: "x2", n: 2 } }]);

    const failed = await call("transactWrite", {
      TransactItems: [
        { Put: { TableName: tbl, Item: { id: "x3" } } },
        {
          ConditionCheck: {
            TableName: tbl,
            Key: { id: "x1" },
            ConditionExpression: "n = :v",
            ExpressionAttributeValues: { ":v": 99 },
          },
        },
      ],
    });
    assert.equal(failed.error.code, "TransactionCanceledException");
    assert.equal(
      (await call("get", { Key: { id: "x3" }, ConsistentRead: true })).payload.Item,
      undefined,
      "the transaction wrote nothing",
    );
  },
);

const stubEndpoint = () => `http://127.0.0.1:${stub.address().port}`;

test("batchGet returns UnprocessedKeys unchanged, with one request and no retry", stubOnly, async () => {
  const endpoint = stubEndpoint();
  log.length = 0;
  script = [];
  const get = await call("batchGet", { RequestItems: { t: { Keys: [{ id: "a" }] } } }, { endpoint });
  assert.deepEqual(get.payload.UnprocessedKeys, { t: { Keys: [{ id: "a" }] } });
  assert.equal(requestsFor("BatchGetItem").length, 1);
  assert.equal(requestsFor("BatchWriteItem").length, 0, "no other operation ran");
});

test(
  "a retry of UnprocessedItems writes the same attribute types: a string set stays SS, not L",
  stubOnly,
  async () => {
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
      { id: id("cfg"), type: "aws3-config", region: t.region, endpoint: stubEndpoint() },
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
  },
);

test(
  "values made in a Function node (another vm realm) are stored as DynamoDB types and read back",
  portable,
  async () => {
    await call("put", null, {
      func: 'msg.payload = { Item: { id: "set1", tags: new Set(["a", "b"]), arr: ["x"], b: Buffer.from("hi") } }; return msg;',
    });
    const { Item } = await t.ddb.send(
      new GetItemCommand({ TableName: tbl, Key: { id: { S: "set1" } }, ConsistentRead: true }),
    );
    assert.deepEqual(Item.tags.SS?.sort(), ["a", "b"], "stored as SS, not as a list");
    assert.deepEqual(Item.arr.L, [{ S: "x" }]);
    assert.equal(Buffer.from(Item.b.B).toString(), "hi", "stored as B");
    const { payload } = await call("get", { Key: { id: "set1" }, ConsistentRead: true });
    assert.equal(payload.$metadata, undefined);
    assert.deepEqual(payload.Item.tags.sort(), ["a", "b"]);
    assert.ok(Array.isArray(payload.Item.tags));
    assert.deepEqual(payload.Item.arr, ["x"]);
    // The Debug sidebar encodes a Buffer as { type: "Buffer", data }; a plain Uint8Array would be an object with numeric keys.
    assert.deepEqual([payload.Item.b.type, payload.Item.b.data], ["Buffer", [...Buffer.from("hi")]]);
  },
);

// The input, output, error and status contract of core (was core-io.test.js): the same Node-RED, a full deploy each.
const ioTab = { id: "tab1", type: "tab", label: "t" };
const ioCfg = () => ({ id: "cfg1", type: "aws3-config", region: t.region, endpoint: t.endpoint ?? "" });
const ioSvc = (id, operation, wires, extra = {}) => ({
  id,
  type: "aws3-dynamodb",
  z: "tab1",
  aws: "cfg1",
  operation,
  table: tbl,
  ...extra,
  wires: [wires],
});
const ioFn = (id, func, wires) => ({ id, type: "function", z: "tab1", func, outputs: 1, wires: [wires] });
const ioDbg = (id) => ({ id, type: "debug", z: "tab1", active: true, complete: "true", wires: [] });
const ioInj = (id, wires) => ({ id, type: "inject", z: "tab1", payload: "", payloadType: "date", wires: [wires] });

test("INVALID_INPUT reaches Catch with the original msg", portable, async () => {
  await nr.deploy([
    ioTab,
    ioCfg(),
    ioInj("i2", ["f3"]),
    ioFn("f3", 'msg.payload = [1, 2];\nmsg.keep = "me";\nreturn msg;', ["get2"]),
    ioSvc("get2", "get", []),
    { id: "c1", type: "catch", z: "tab1", scope: null, wires: [["d2"]] },
    ioDbg("d2"),
    ioInj("i2b", ["st"]),
    ioFn("st", 'node.status({ fill: "blue", shape: "dot", text: "same" });\nreturn msg;', ["d2b"]),
    // falsy payloads are not an empty input: 0 and "" are INVALID_INPUT too
    ioInj("i2c", ["f2c"]),
    ioFn("f2c", "msg.payload = 0;\nreturn msg;", ["get2"]),
    ioInj("i2d", ["f2d"]),
    ioFn("f2d", 'msg.payload = "";\nreturn msg;', ["get2"]),
    ioDbg("d2b"),
  ]);
  const seen = nr.waitForDebug((d) => d.id === "d2");
  await nr.inject("i2");
  const { msg } = await seen;
  assert.equal(msg.error.code, "INVALID_INPUT");
  assert.equal(msg.error.source.id, "get2");
  assert.deepEqual(msg.payload, [1, 2]);
  assert.equal(msg.keep, "me");
  for (const [inj, payload] of [
    ["i2c", 0],
    ["i2d", ""],
  ]) {
    const caught = nr.waitForDebug((d) => d.id === "d2");
    await nr.inject(inj);
    const got = (await caught).msg;
    assert.equal(got.error.code, "INVALID_INPUT");
    assert.equal(got.payload, payload);
  }

  // Test kit regression: the same status of the same node twice. Node-RED retains the first and replays it to a new
  // subscription; the first waiter on "st" must wait for the second, not resolve on that replay. The status comes
  // before the debug message of the same input, and a later debug message (d2) after any replay on the same websocket.
  const first = nr.waitForDebug((d) => d.id === "d2b");
  await nr.inject("i2b");
  await first;
  assert.equal(nr.statusLog.get("st")?.text, "same");
  let secondSent = false;
  let early = false;
  const again = (async () => {
    const s = await nr.waitForStatus("st", (s) => s.text === "same");
    early = !secondSent;
    return s;
  })();
  const marker = nr.waitForDebug((d) => d.id === "d2");
  await nr.inject("i2");
  await marker;
  secondSent = true;
  await nr.inject("i2b");
  assert.equal((await again).text, "same");
  assert.equal(early, false, "waitForStatus resolved on the retained status");
});

test(
  "Catch gets msg.error.code and msg.error.cause.$metadata (missing table); status set, then cleared",
  portable,
  async () => {
    const missing = t.name("missing"); // never created
    const key = (id, name) =>
      `msg.payload = { Key: { id: "a" }, TableName: "${name}", ConsistentRead: true };\nreturn msg;`;
    await nr.deploy([
      ioTab,
      ioCfg(),
      ioInj("i3", ["f4"]),
      ioInj("i4", ["f5"]),
      ioFn("f4", key("a", missing), ["get3"]),
      ioFn("f5", key("a", tbl), ["get3"]),
      ioSvc("get3", "get", ["d3"], { table: "" }),
      { id: "c2", type: "catch", z: "tab1", scope: null, wires: [["chg1"]] },
      {
        id: "chg1",
        type: "change",
        z: "tab1",
        rules: [
          { t: "set", p: "code", pt: "msg", to: "error.code", tot: "msg" },
          { t: "set", p: "http", pt: "msg", to: "error.cause.$metadata.httpStatusCode", tot: "msg" },
          { t: "set", p: "causeName", pt: "msg", to: "error.cause.name", tot: "msg" },
        ],
        wires: [["d3e"]],
      },
      ioDbg("d3e"),
      ioDbg("d3"),
    ]);
    const failed = nr.waitForStatus("get3", (s) => s.text === "ResourceNotFoundException");
    const caught = nr.waitForDebug((d) => d.id === "d3e");
    await nr.inject("i3");
    const { msg } = await caught;
    assert.deepEqual(
      [msg.code, msg.http, msg.causeName],
      ["ResourceNotFoundException", 400, "ResourceNotFoundException"],
    );
    assert.equal(msg.payload.TableName, missing);
    assert.deepEqual(await failed, { fill: "red", shape: "ring", text: "ResourceNotFoundException" });

    const cleared = nr.waitForStatus("get3", (s) => !s.text);
    const ok = nr.waitForDebug((d) => d.id === "d3");
    await nr.inject("i4");
    await ok;
    await cleared;
  },
);
