"use strict";
// T3b: config and startup contract through real Node-RED and moto.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { DynamoDBClient, CreateTableCommand } = require("@aws-sdk/client-dynamodb");
const { startNodeRed } = require("../helpers/node-red");
const { startMoto } = require("../helpers/moto");

const stack = new AsyncDisposableStack();
let nr, nrChain, motoA, motoB;
const nodesDir = [path.join(__dirname, "fixtures")];

async function createTable(endpoint) {
  const admin = new DynamoDBClient({
    region: "us-east-1",
    endpoint,
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  });
  try {
    await admin.send(
      new CreateTableCommand({
        TableName: "t1",
        KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
        AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
        BillingMode: "PAY_PER_REQUEST",
      }),
    );
  } finally {
    admin.destroy();
  }
}

before(async () => {
  // Register each container as soon as it starts, so one failed start does not leak the other.
  const startTracked = async () => {
    const m = await startMoto();
    stack.defer(m.stop);
    return m;
  };
  [motoA, motoB] = await Promise.all([startTracked(), startTracked()]);
  await Promise.all([createTable(motoA.endpoint), createTable(motoB.endpoint)]);
  // No AWS_* env: only the keys mode can sign requests here.
  nr = await startNodeRed({ settings: { nodesDir } });
  stack.defer(nr.stop);
  nrChain = await startNodeRed({ env: { AWS_ACCESS_KEY_ID: "envid", AWS_SECRET_ACCESS_KEY: "envsecret" } });
  stack.defer(nrChain.stop);
});
after(() => stack.disposeAsync());

const tab = { id: "tab1", type: "tab", label: "t" };
const item = { id: "a", n: 7 };

// inject(put Item) -> put -> change(Key) -> get -> debug
function roundTrip(p, cfgId, service = {}) {
  return [
    {
      id: `${p}inj`,
      type: "inject",
      z: "tab1",
      payload: JSON.stringify({ Item: item }),
      payloadType: "json",
      wires: [[`${p}put`]],
    },
    {
      id: `${p}put`,
      type: "aws3-dynamodb",
      z: "tab1",
      aws: cfgId,
      operation: "put",
      table: "t1",
      ...service,
      wires: [[`${p}chg`]],
    },
    {
      id: `${p}chg`,
      type: "change",
      z: "tab1",
      rules: [{ t: "set", p: "payload", pt: "msg", to: '{"Key":{"id":"a"}}', tot: "json" }],
      wires: [[`${p}get`]],
    },
    {
      id: `${p}get`,
      type: "aws3-dynamodb",
      z: "tab1",
      aws: cfgId,
      operation: "get",
      table: "t1",
      ...service,
      wires: [[`${p}dbg`]],
    },
    { id: `${p}dbg`, type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
  ];
}
async function runRoundTrip(rig, p) {
  const seen = rig.waitForDebug((d) => d.id === `${p}dbg`);
  await rig.inject(`${p}inj`);
  return (await seen).msg;
}

test("keys mode: put then get works, and credentials are absent from GET /flows", async () => {
  const cfg = {
    id: "keysCfg",
    type: "aws3-config",
    region: "us-east-1",
    endpoint: motoA.endpoint,
    credMode: "keys",
    credentials: {
      accessKeyId: "AKIAKEYSMODEID",
      secretAccessKey: "keysmode-secret-value",
      sessionToken: "keysmode-token-value",
    },
  };
  await nr.deploy([tab, cfg, ...roundTrip("k1", "keysCfg")]);
  assert.deepEqual((await runRoundTrip(nr, "k1")).Item, item);
  const flows = JSON.stringify(await nr.api("GET", "/flows"));
  assert.ok(flows.includes("keysCfg"));
  for (const secret of ["AKIAKEYSMODEID", "keysmode-secret-value", "keysmode-token-value"]) {
    assert.ok(!flows.includes(secret), `${secret} leaked into /flows`);
  }
});

test("chain mode (default) takes credentials from environment variables", async () => {
  const cfg = { id: "chainCfg", type: "aws3-config", region: "us-east-1", endpoint: motoA.endpoint };
  await nrChain.deploy([tab, cfg, ...roundTrip("c1", "chainCfg")]);
  assert.deepEqual((await runRoundTrip(nrChain, "c1")).Item, item);
  // Same Node-RED with explicit credMode chain.
  await nrChain.deploy([tab, { ...cfg, id: "chainCfg2", credMode: "chain" }, ...roundTrip("c2", "chainCfg2")]);
  assert.deepEqual((await runRoundTrip(nrChain, "c2")).Item, item);
});

test("two aws3-config nodes with the same name but different endpoints stay isolated", async () => {
  const cfg = (id, endpoint) => ({
    id,
    type: "aws3-config",
    name: "Local",
    region: "us-east-1",
    endpoint,
    credMode: "keys",
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  });
  await nr.deploy([
    tab,
    cfg("isoA", motoA.endpoint),
    cfg("isoB", motoB.endpoint),
    ...roundTrip("iA", "isoA"),
    { id: "iBinj", type: "inject", z: "tab1", payload: '{"Key":{"id":"a"}}', payloadType: "json", wires: [["iBget"]] },
    { id: "iBget", type: "aws3-dynamodb", z: "tab1", aws: "isoB", operation: "get", table: "t1", wires: [["iBdbg"]] },
    { id: "iBdbg", type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
  ]);
  assert.deepEqual((await runRoundTrip(nr, "iA")).Item, item); // stored in moto A only
  const seen = nr.waitForDebug((d) => d.id === "iBdbg");
  await nr.inject("iBinj");
  assert.equal((await seen).msg.Item, undefined); // moto B has no such item
});

const badKeys = { accessKeyId: "AKIALEAKCHECK", secretAccessKey: "" };
const cfgBase = { type: "aws3-config", region: "us-east-1", endpoint: motoA?.endpoint };
// [label, config node props (or null), service props, expected code, strings that must not appear]
const invalidCases = [
  ["empty region", { region: "" }, {}, "INVALID_CONFIG", []],
  ["unknown credMode", { credMode: "bogus" }, {}, "INVALID_CONFIG", []],
  [
    "endpoint with user and password",
    { endpoint: "http://alice:hunter2@endpoint-host.invalid:4566" },
    {},
    "INVALID_CONFIG",
    ["alice", "hunter2", "endpoint-host.invalid"],
  ],
  [
    "endpoint not http(s)",
    { endpoint: "ftp://endpoint-host.invalid" },
    {},
    "INVALID_CONFIG",
    ["endpoint-host.invalid"],
  ],
  ["keys without secret", { credMode: "keys", credentials: badKeys }, {}, "INVALID_CONFIG", ["AKIALEAKCHECK"]],
  ["timeout 0", {}, { timeout: "0" }, "INVALID_CONFIG", []],
  ["timeout text", {}, { timeout: "soon" }, "INVALID_CONFIG", []],
  ["unknown operation", {}, { operation: "nope" }, "INVALID_CONFIG", []],
  ["validate hook throws AwsNodeError", {}, { type: "aws3-test-service", operation: "badHook" }, "INVALID_CONFIG", []],
  [
    "validate hook throws plain Error",
    {},
    { type: "aws3-test-service", operation: "plainThrow" },
    "INVALID_CONFIG",
    ["raw detail"],
  ],
];

async function expectLatched(p, flows, code, forbidden) {
  const status = nr.waitForStatus(`${p}svc`, (s) => s.text === code);
  await nr.deploy(flows);
  const s = await status;
  assert.equal(s.fill, "red");
  assert.equal(s.shape, "ring");
  const seen = nr.waitForDebug((d) => d.id === `${p}dbg`);
  await nr.inject(`${p}inj`);
  const { msg } = await seen;
  assert.equal(msg.error.code, code);
  const text = JSON.stringify(msg.error) + JSON.stringify(s);
  for (const secret of forbidden) assert.ok(!text.includes(secret), `${secret} echoed`);
}
const probeFlow = (p, svc) => [
  tab,
  { id: `${p}inj`, type: "inject", z: "tab1", payload: "{}", payloadType: "json", wires: [[`${p}svc`]] },
  { id: `${p}svc`, type: "aws3-dynamodb", operation: "get", table: "t1", z: "tab1", wires: [[]], ...svc },
  { id: `${p}ctch`, type: "catch", z: "tab1", scope: null, wires: [[`${p}dbg`]] },
  { id: `${p}dbg`, type: "debug", z: "tab1", active: true, complete: "true", wires: [] },
];

invalidCases.forEach(([label, cfgProps, svcProps, code, forbidden], i) => {
  test(`INVALID_CONFIG: ${label} -> red ring status and Catch msg.error.code`, async () => {
    const p = `inv${i}`;
    const cfg = {
      ...cfgBase,
      endpoint: motoA.endpoint,
      id: `${p}cfg`,
      credMode: "keys",
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
      ...cfgProps,
    };
    await expectLatched(p, [...probeFlow(p, { aws: cfg.id, ...svcProps }), cfg], code, forbidden);
  });
});

test("timeout '30' and '' are accepted, and a valid config shows no error", async () => {
  const cfg = {
    ...cfgBase,
    endpoint: motoA.endpoint,
    id: "tmoCfg",
    credMode: "keys",
    credentials: { accessKeyId: "test", secretAccessKey: "test" },
  };
  await nr.deploy([tab, cfg, ...roundTrip("t30", "tmoCfg", { timeout: "30" })]);
  assert.deepEqual((await runRoundTrip(nr, "t30")).Item, item);
  await nr.deploy([tab, cfg, ...roundTrip("tdef", "tmoCfg", { timeout: "" })]);
  assert.deepEqual((await runRoundTrip(nr, "tdef")).Item, item);
});

for (const [label, aws] of [
  ["blank", ""],
  ["unknown id", "ghostCfg"],
]) {
  test(`missing config (${label}) -> NO_CONFIG`, async () => {
    const p = `noc${label.length}`;
    await expectLatched(p, probeFlow(p, { aws }), "NO_CONFIG", []);
  });
}
