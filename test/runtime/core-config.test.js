"use strict";
// T3b: config and startup contract through real Node-RED and the AWS test target.
// The validation cases (INVALID_CONFIG, NO_CONFIG) latch before any call and need no AWS, so they run in `none` too.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { startTarget, skipReason } = require("../helpers/aws-target");

const stack = new AsyncDisposableStack();
let t, nr, nrChain, table, other;
const nodesDir = [path.join(__dirname, "fixtures")];
const endpoint = () => t.endpoint ?? "";
const portable = { skip: skipReason() };
// keys mode against real AWS needs the real keys (from the env); LocalStack accepts any key.
const keysFor = () =>
  t.mode === "real"
    ? {
        accessKeyId: t.childEnv.AWS_ACCESS_KEY_ID,
        secretAccessKey: t.childEnv.AWS_SECRET_ACCESS_KEY,
        ...(t.childEnv.AWS_SESSION_TOKEN && { sessionToken: t.childEnv.AWS_SESSION_TOKEN }),
      }
    : { accessKeyId: "AKIAKEYSMODEID", secretAccessKey: "keysmode-secret-value", sessionToken: "keysmode-token-value" };

before(async () => {
  t = await startTarget();
  stack.defer(t.stop);
  if (t.mode !== "none") {
    table = await t.createTable({
      TableName: t.name("config"),
      KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
      AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
    });
  }
  // Endpoint that has no table at all: it answers every request with an empty DynamoDB response.
  // Only the isolation test (local mode) uses it.
  if (t.mode === "local") {
    other = http.createServer((req, res) => {
      req.resume();
      res.writeHead(200, { "content-type": "application/x-amz-json-1.0" }).end("{}");
    });
    other.listen(0, "127.0.0.1");
    await once(other, "listening");
    stack.defer(async () => {
      other.closeAllConnections();
      other.close();
      await once(other, "close");
    });
  }
  // No AWS_* env: only the keys mode can sign requests here.
  nr = await startNodeRed({ settings: { nodesDir } });
  stack.defer(nr.stop);
  if (t.mode !== "none") {
    nrChain = await startNodeRed({ env: t.childEnv }); // the chain tests are portable: none skips them
    stack.defer(nrChain.stop);
  }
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
      table,
      ...service,
      wires: [[`${p}chg`]],
    },
    {
      id: `${p}chg`,
      type: "change",
      z: "tab1",
      rules: [{ t: "set", p: "payload", pt: "msg", to: '{"Key":{"id":"a"},"ConsistentRead":true}', tot: "json" }],
      wires: [[`${p}get`]],
    },
    {
      id: `${p}get`,
      type: "aws3-dynamodb",
      z: "tab1",
      aws: cfgId,
      operation: "get",
      table,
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

test("keys mode: put then get works, and credentials are absent from GET /flows", portable, async (tc) => {
  const credentials = keysFor();
  if (!credentials.accessKeyId) return tc.skip("keys mode against real AWS needs AWS_ACCESS_KEY_ID in the env");
  const cfg = {
    id: "keysCfg",
    type: "aws3-config",
    region: t.region,
    endpoint: endpoint(),
    credMode: "keys",
    credentials,
  };
  await nr.deploy([tab, cfg, ...roundTrip("k1", "keysCfg")]);
  assert.deepEqual((await runRoundTrip(nr, "k1")).Item, item);
  const flows = JSON.stringify(await nr.api("GET", "/flows"));
  assert.ok(flows.includes("keysCfg"));
  for (const [field, secret] of Object.entries(credentials)) {
    assert.ok(!flows.includes(secret), `credential field ${field} leaked into /flows`); // never print the value
  }
});

test("chain mode (default) takes credentials from environment variables", portable, async () => {
  const cfg = { id: "chainCfg", type: "aws3-config", region: t.region, endpoint: endpoint() };
  await nrChain.deploy([tab, cfg, ...roundTrip("c1", "chainCfg")]);
  assert.deepEqual((await runRoundTrip(nrChain, "c1")).Item, item);
  // Same Node-RED with explicit credMode chain.
  await nrChain.deploy([tab, { ...cfg, id: "chainCfg2", credMode: "chain" }, ...roundTrip("c2", "chainCfg2")]);
  assert.deepEqual((await runRoundTrip(nrChain, "c2")).Item, item);
});

// Local only: a second endpoint needs a fake. A holds the item (target); B is the stub with no data. If the
// config nodes were keyed by name, B would use A's client and find the item.
test(
  "two aws3-config nodes with the same name but different endpoints stay isolated",
  { skip: skipReason({ localOnly: "needs a second, fake endpoint" }) },
  async () => {
    const cfg = (id, ep) => ({
      id,
      type: "aws3-config",
      name: "Local",
      region: t.region,
      endpoint: ep,
      credMode: "keys",
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    });
    await nr.deploy([
      tab,
      cfg("isoA", endpoint()),
      cfg("isoB", `http://127.0.0.1:${other.address().port}`),
      ...roundTrip("iA", "isoA"),
      {
        id: "iBinj",
        type: "inject",
        z: "tab1",
        payload: '{"Key":{"id":"a"},"ConsistentRead":true}',
        payloadType: "json",
        wires: [["iBget"]],
      },
      { id: "iBget", type: "aws3-dynamodb", z: "tab1", aws: "isoB", operation: "get", table, wires: [["iBdbg"]] },
      { id: "iBdbg", type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
    ]);
    assert.deepEqual((await runRoundTrip(nr, "iA")).Item, item); // stored in the target only
    const seen = nr.waitForDebug((d) => d.id === "iBdbg");
    await nr.inject("iBinj");
    assert.equal((await seen).msg.Item, undefined); // the other endpoint has no such item
  },
);

const badKeys = { accessKeyId: "AKIALEAKCHECK", secretAccessKey: "" };
const cfgBase = () => ({ type: "aws3-config", region: t.region, endpoint: endpoint() });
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
  { id: `${p}svc`, type: "aws3-dynamodb", operation: "get", table: "none", z: "tab1", wires: [[]], ...svc },
  { id: `${p}ctch`, type: "catch", z: "tab1", scope: null, wires: [[`${p}dbg`]] },
  { id: `${p}dbg`, type: "debug", z: "tab1", active: true, complete: "true", wires: [] },
];

invalidCases.forEach(([label, cfgProps, svcProps, code, forbidden], i) => {
  test(`INVALID_CONFIG: ${label} -> red ring status and Catch msg.error.code`, async () => {
    const p = `inv${i}`;
    const cfg = {
      ...cfgBase(),
      id: `${p}cfg`,
      credMode: "keys",
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
      ...cfgProps,
    };
    await expectLatched(p, [...probeFlow(p, { aws: cfg.id, ...svcProps }), cfg], code, forbidden);
  });
});

test("timeout '30' and '' are accepted, and a valid config shows no error", portable, async () => {
  // Chain mode on the child with the target's credentials: fixed dummy keys work on LocalStack only.
  const cfg = { ...cfgBase(), id: "tmoCfg", credMode: "chain" };
  await nrChain.deploy([tab, cfg, ...roundTrip("t30", "tmoCfg", { timeout: "30" })]);
  assert.deepEqual((await runRoundTrip(nrChain, "t30")).Item, item);
  await nrChain.deploy([tab, cfg, ...roundTrip("tdef", "tmoCfg", { timeout: "" })]);
  assert.deepEqual((await runRoundTrip(nrChain, "tdef")).Item, item);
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
