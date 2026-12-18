"use strict";
// T3b: config and startup contract through real Node-RED and the AWS test target.
// The validation cases (INVALID_CONFIG, NO_CONFIG) latch before any call and need no AWS, so they run in `none` too.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { gzipSync } = require("node:zlib");
const http = require("node:http");
const path = require("node:path");
const { once } = require("node:events");
const { pipeline } = require("node:stream/promises");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const os = require("node:os");
const { startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { startTarget, skipReason } = require("../helpers/aws-target");

const stack = new AsyncDisposableStack();
let t, nr, nrChain, table;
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
  // No AWS_* env: only the keys mode can sign requests here.
  nr = await startNodeRed({ settings: { nodesDir }, env: { CFGTEST_EMPTY: "" } });
  stack.defer(nr.stop);
  if (t.mode !== "none") {
    nrChain = await startNodeRed({
      env: { ...t.childEnv, CFGTEST_REGION: t.region, CFGTEST_ENDPOINT: endpoint() },
    }); // the chain tests are portable: none skips them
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

test("keys mode: put then get works", portable, async (tc) => {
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
});

test("chain mode (default) takes credentials from environment variables", portable, async () => {
  const cfg = { id: "chainCfg", type: "aws3-config", region: t.region, endpoint: endpoint() };
  await nrChain.deploy([tab, cfg, ...roundTrip("c1", "chainCfg")]);
  assert.deepEqual((await runRoundTrip(nrChain, "c1")).Item, item);
  // Same Node-RED with explicit credMode chain.
  await nrChain.deploy([tab, { ...cfg, id: "chainCfg2", credMode: "chain" }, ...roundTrip("c2", "chainCfg2")]);
  assert.deepEqual((await runRoundTrip(nrChain, "c2")).Item, item);
});

// Local only: LocalStack keeps the data of each region apart. The item is in the region of the target; a second
// config node with the same name in another region must not use the first one's client (a cache keyed by name would).
test(
  "two aws3-config nodes with the same name but different regions stay isolated",
  { skip: skipReason({ localOnly: "needs a second region, which LocalStack provides" }) },
  async () => {
    const cfg = (id, region) => ({
      id,
      type: "aws3-config",
      name: "Same",
      region,
      endpoint: endpoint(),
      credMode: "keys",
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
    });
    const elsewhere = t.region === "eu-west-1" ? "us-east-1" : "eu-west-1";
    await nr.deploy([
      tab,
      cfg("isoA", t.region),
      cfg("isoB", elsewhere),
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
      { id: "iBcatch", type: "catch", z: "tab1", scope: ["iBget"], wires: [["iBdbg"]] },
      { id: "iBdbg", type: "debug", z: "tab1", active: true, complete: "true", wires: [] },
    ]);
    assert.deepEqual((await runRoundTrip(nr, "iA")).Item, item); // stored in the region of the target
    const seen = nr.waitForDebug((d) => d.id === "iBdbg");
    await nr.inject("iBinj");
    assert.equal((await seen).msg.error.code, "ResourceNotFoundException"); // the table does not exist there
  },
);

const badKeys = { accessKeyId: "AKIALEAKCHECK", secretAccessKey: "" };
const cfgBase = () => ({ type: "aws3-config", region: t.region, endpoint: endpoint() });
// [label, config node props (null: no config node, `aws` is in the service props), service props, expected code, strings that must not appear]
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
  // Node-RED leaves the text of an unset variable in the property, and gives "" for an empty variable.
  [
    "unset variable in region",
    { region: "${CFGTEST_UNSET}" },
    {},
    "INVALID_CONFIG",
    ["CFGTEST_UNSET"],
    /region refers to an environment variable that is not set/,
  ],
  [
    "empty variable in region",
    { region: "${CFGTEST_EMPTY}" },
    {},
    "INVALID_CONFIG",
    ["CFGTEST_EMPTY"],
    /region is required/,
  ],
  ["profile mode without a profile", { credMode: "profile" }, {}, "INVALID_CONFIG", []],
  ["maxAttempts 11", { maxAttempts: "11" }, {}, "INVALID_CONFIG", []],
  ["role ARN not valid", { roleArn: "not-an-arn" }, {}, "INVALID_CONFIG", ["not-an-arn"]],
  ["timeout 0", {}, { timeout: "0" }, "INVALID_CONFIG", []],
  ["maxConcurrent 0", {}, { maxConcurrent: "0" }, "INVALID_CONFIG", []],
  ["queueLimit text", {}, { queueLimit: "many" }, "INVALID_CONFIG", []],
  ["inProp not a property path", {}, { inProp: "a b" }, "INVALID_CONFIG", []],
  ["inProp with a prototype key", {}, { inProp: "constructor.prototype" }, "INVALID_CONFIG", []],
  ["outProp with __proto__", {}, { outProp: "a.__proto__" }, "INVALID_CONFIG", []],
  ["inProp with a dynamic segment", {}, { inProp: "a[msg.k]" }, "INVALID_CONFIG", []],
  ["allowOverride as text", {}, { allowOverride: "true" }, "INVALID_CONFIG", []],
  ["credSource unknown", {}, { credSource: "role" }, "INVALID_CONFIG", []],
  [
    "credSource keys without a secret key",
    {},
    { credSource: "keys", credentials: { accessKeyId: "AKIASVCLEAK", secretAccessKey: "" } },
    "INVALID_CONFIG",
    ["AKIASVCLEAK"],
  ],
  [
    "credSource profile with an unset variable",
    {},
    { credSource: "profile", profile: "${CFGTEST_UNSET}" },
    "INVALID_CONFIG",
    ["CFGTEST_UNSET"],
    /profile refers to an environment variable that is not set/,
  ],
  ["table as a number", {}, { table: 5 }, "INVALID_CONFIG", []],
  ["table 0", {}, { table: 0 }, "INVALID_CONFIG", []],
  ["table false", {}, { table: false }, "INVALID_CONFIG", []],
  ["table as an object", {}, { table: {} }, "INVALID_CONFIG", []],
  ["table as an array", {}, { table: ["t"] }, "INVALID_CONFIG", []],
  ["timeout text", {}, { timeout: "soon" }, "INVALID_CONFIG", []],
  ["unknown operation", {}, { operation: "nope" }, "INVALID_CONFIG", []],
  ["operation named like an Object.prototype member", {}, { operation: "toString" }, "INVALID_CONFIG", []],
  ["operation as a number", {}, { operation: 5 }, "INVALID_CONFIG", []],
  ["operation as an array that stringifies to a real name", {}, { operation: ["get"] }, "INVALID_CONFIG", []],
  ["operation null", {}, { operation: null }, "INVALID_CONFIG", []],
  ["timeout above 900", {}, { timeout: "901" }, "INVALID_CONFIG", []],
  ["queueLimit negative", {}, { queueLimit: "-1" }, "INVALID_CONFIG", []],
  ["no config node selected (blank)", null, { aws: "" }, "NO_CONFIG", []],
  ["config node id that does not exist", null, { aws: "ghostCfg" }, "NO_CONFIG", []],
  ["config node of another type", { type: "tls-config", credentials: {} }, {}, "NO_CONFIG", []], // an imported flow
  ["validate hook throws AwsNodeError", {}, { type: "aws3-test-service", operation: "badHook" }, "INVALID_CONFIG", []],
  [
    "validate hook throws plain Error",
    {},
    { type: "aws3-test-service", operation: "plainThrow" },
    "INVALID_CONFIG",
    ["raw detail"],
  ],
];

// One tab for each case: a Catch with scope null sees only the nodes of its own tab.
const probeFlow = (p, svc) => [
  { id: `${p}tab`, type: "tab", label: p },
  { id: `${p}inj`, type: "inject", z: `${p}tab`, payload: "{}", payloadType: "json", wires: [[`${p}svc`]] },
  { id: `${p}svc`, type: "aws3-dynamodb", operation: "get", table: "none", z: `${p}tab`, wires: [[]], ...svc },
  { id: `${p}ctch`, type: "catch", z: `${p}tab`, scope: null, wires: [[`${p}dbg`]] },
  { id: `${p}dbg`, type: "debug", z: `${p}tab`, active: true, complete: "true", wires: [] },
];

// Every case is a service node in ONE deploy: the status is read once per node, the Catch after one inject each.
// Nothing leaves the machine, so this also runs in `none` mode.
test("startup latching: every invalid config shows a red ring status and fails each message with msg.error.code", async () => {
  const flows = [];
  const status = [];
  invalidCases.forEach(([, cfgProps, svcProps, code], i) => {
    const p = `inv${i}`;
    const cfg = cfgProps && {
      ...cfgBase(),
      id: `${p}cfg`,
      credMode: "keys",
      credentials: { accessKeyId: "test", secretAccessKey: "test" },
      ...cfgProps,
    };
    flows.push(...probeFlow(p, { aws: cfg?.id, ...svcProps }), ...(cfg ? [cfg] : []));
    status.push(nr.waitForStatus(`${p}svc`, (s) => s.text === code));
  });
  const [statuses] = await Promise.all([Promise.all(status), nr.deploy(flows)]);
  for (const [i, [label, , , code, forbidden, message]] of invalidCases.entries()) {
    const p = `inv${i}`;
    assert.deepEqual([statuses[i].fill, statuses[i].shape], ["red", "ring"], label);
    const seen = nr.waitForDebug((d) => d.id === `${p}dbg`);
    await nr.inject(`${p}inj`);
    const { msg } = await seen;
    assert.equal(msg.error.code, code, label);
    if (message) assert.match(msg.error.message, message, label);
    const text = JSON.stringify(msg.error) + JSON.stringify(statuses[i]);
    for (const secret of forbidden) assert.ok(!text.includes(secret), `${label}: ${secret} echoed`);
  }
});

// ---- retry, profile, role, ${VAR} -------------------------------------------------------------------------------
// A local HTTP server for one test. Closed with the other resources.
async function serve(handler) {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  stack.defer(async () => {
    server.closeAllConnections();
    server.close();
    await once(server, "close");
  });
  return `http://127.0.0.1:${server.address().port}`;
}
const scope = (req) => /Credential=([^/]+)\/\d+\/[^/]*\/([^/]+)\//.exec(req.headers.authorization ?? "")?.slice(1);
const ddbJson = { "content-type": "application/x-amz-json-1.0" };
const keysNode = { credMode: "keys", credentials: { accessKeyId: "test", secretAccessKey: "test" } };

// Fake: a stub that always fails counts the attempts. LocalStack cannot fail on demand.
test(
  "maxAttempts reaches every client: the default is 3 attempts, a set value is used",
  { skip: skipReason({ aws: false }) },
  async () => {
    let hits = 0;
    const url = await serve((req, res) => {
      hits++;
      req.resume();
      res.writeHead(500, ddbJson).end('{"__type":"InternalServerError","message":"stub"}');
    });
    for (const [maxAttempts, expected] of [
      [undefined, 3],
      ["2", 2],
    ]) {
      const p = `ret${expected}`;
      const cfg = { id: `${p}cfg`, type: "aws3-config", region: "us-east-1", endpoint: url, ...keysNode, maxAttempts };
      hits = 0;
      await nr.deploy([...probeFlow(p, { aws: cfg.id }), cfg]);
      const seen = nr.waitForDebug((d) => d.id === `${p}dbg`);
      await nr.inject(`${p}inj`);
      assert.equal((await seen).msg.error.code, "InternalServerError");
      assert.equal(hits, expected);
    }
  },
);

test(
  "profile mode reads the named profile; the profile name can be a ${VAR}",
  { skip: skipReason({ aws: false }) },
  async () => {
    const dir = await mkdtemp(`${os.tmpdir()}/aws3-profile-`);
    stack.defer(() => rm(dir, { recursive: true, force: true }));
    const file = `${dir}/credentials`;
    await writeFile(file, "[dev]\naws_access_key_id = AKIAPROFILEDEV\naws_secret_access_key = profile-secret\n");
    const rig = await startNodeRed({ env: { AWS_SHARED_CREDENTIALS_FILE: file, CFGTEST_PROFILE: "dev" } });
    stack.defer(rig.stop);
    const akids = [];
    const url = await serve((req, res) => {
      akids.push(scope(req)?.[0]);
      req.resume();
      res.writeHead(200, ddbJson).end("{}");
    });
    for (const profile of ["dev", "${CFGTEST_PROFILE}"]) {
      const cfg = {
        id: "profCfg",
        type: "aws3-config",
        region: "us-east-1",
        endpoint: url,
        credMode: "profile",
        profile,
      };
      akids.length = 0;
      await rig.deploy([...probeFlow("prof", { aws: "profCfg", wires: [["profdbg"]] }), cfg]);
      const seen = rig.waitForDebug((d) => d.id === "profdbg");
      await rig.inject("profinj");
      await seen;
      assert.deepEqual(akids, ["AKIAPROFILEDEV"], profile);
    }
  },
);

// The stub shows which access key signed each request: the node keys, the node profile, or the config keys. Local
// only: LocalStack accepts any key, so no AWS backend can show the signer. A debug log shows the client lifecycle.
test(
  "per-node credentials: the request is signed with the key of the node; its client is destroyed when the node closes",
  { skip: skipReason({ aws: false }) },
  async () => {
    const dir = await mkdtemp(`${os.tmpdir()}/aws3-own-`);
    stack.defer(() => rm(dir, { recursive: true, force: true }));
    const file = `${dir}/credentials`;
    await writeFile(file, "[nodeprof]\naws_access_key_id = AKIANODEPROFILE\naws_secret_access_key = profile-secret\n");
    const logging = { console: { level: "debug", metrics: false, audit: false } };
    const rig = await startNodeRed({ settings: { logging }, env: { AWS_SHARED_CREDENTIALS_FILE: file } });
    stack.defer(rig.stop);
    const akids = [];
    const url = await serve((req, res) => {
      akids.push(scope(req)?.[0]);
      req.resume();
      res.writeHead(200, ddbJson).end("{}");
    });
    const cfg = {
      id: "ownCfg",
      type: "aws3-config",
      region: "us-east-1",
      endpoint: url,
      credMode: "keys",
      credentials: { accessKeyId: "AKIACONFIGKEYS", secretAccessKey: "config-secret" },
    };
    const nodes = (keysTable, keyId, cfgNode = cfg) => [
      tab,
      cfgNode,
      ...["cfg", "keys", "prof"].flatMap((k) => [
        { id: `${k}inj`, type: "inject", z: "tab1", payload: "{}", payloadType: "json", wires: [[`${k}svc`]] },
        {
          id: `${k}svc`,
          type: "aws3-dynamodb",
          z: "tab1",
          aws: "ownCfg",
          operation: "get",
          table: k === "keys" ? keysTable : "t1",
          wires: [[`${k}dbg`]],
          ...(k === "keys" && {
            credSource: "keys",
            credentials: { accessKeyId: keyId, secretAccessKey: "node-secret" },
          }),
          ...(k === "prof" && { credSource: "profile", profile: "nodeprof" }),
        },
        { id: `${k}dbg`, type: "debug", z: "tab1", active: true, complete: "true", wires: [] },
      ]),
    ];
    const signer = async (k) => {
      akids.length = 0;
      const seen = rig.waitForDebug((d) => d.id === `${k}dbg`);
      await rig.inject(`${k}inj`);
      await seen;
      return akids.slice();
    };
    await rig.deploy(nodes("t1", "AKIANODEKEYS"));
    assert.deepEqual(await signer("cfg"), ["AKIACONFIGKEYS"], "credSource config: the keys of the config node");
    assert.deepEqual(await signer("keys"), ["AKIANODEKEYS"], "credSource keys: the keys of the node");
    assert.deepEqual(await signer("prof"), ["AKIANODEPROFILE"], "credSource profile: the profile of the node");
    // Only the node with keys changes: its key is new and the config credentials are not sent again (Node-RED restarts
    // a node whose new definition has credentials). The node must destroy its own client when it closes, and no other
    // client may be destroyed or created again.
    const { credentials, ...cfgWithoutCredentials } = cfg;
    assert.ok(credentials);
    const after = rig.lines.length;
    await rig.deploy(nodes("t2", "AKIANODEKEYS2", cfgWithoutCredentials), "nodes");
    await rig.waitForLog(/AWS client destroyed: DynamoDBClient/, { after });
    assert.deepEqual(await signer("keys"), ["AKIANODEKEYS2"], "a new client with the new key");
    assert.deepEqual(await signer("cfg"), ["AKIACONFIGKEYS"], "the shared client still works");
    assert.deepEqual(await signer("prof"), ["AKIANODEPROFILE"], "the client of the other node still works");
    const events = rig.lines.slice(after).flatMap((l) => l.match(/AWS client (created|destroyed)/)?.[1] ?? []);
    assert.deepEqual(events, ["destroyed", "created"], "one client destroyed and one created, none of the siblings");
  },
);

test("${VAR}: Node-RED replaces a whole-value variable in the config before the node reads it", portable, async () => {
  const cfg = { id: "varCfg", type: "aws3-config", region: "${CFGTEST_REGION}", endpoint: "${CFGTEST_ENDPOINT}" };
  await nrChain.deploy([tab, cfg, ...roundTrip("v1", "varCfg")]);
  assert.deepEqual((await runRoundTrip(nrChain, "v1")).Item, item);
});

// The proxy forwards to the target and records the access key ID and the service of each request.
test(
  "role: the config node assumes the role with the config endpoint, and the service client uses the new credentials",
  { skip: skipReason({ localOnly: "AssumeRole needs the LocalStack STS" }) },
  async () => {
    const seen = [];
    const url = await serve(async (req, res) => {
      seen.push(scope(req));
      const up = http.request(t.endpoint + req.url, { method: req.method, headers: req.headers });
      const [[r]] = await Promise.all([once(up, "response"), pipeline(req, up)]);
      res.writeHead(r.statusCode, r.headers);
      await pipeline(r, res);
    });
    const cfg = {
      id: "roleCfg",
      type: "aws3-config",
      region: t.region,
      endpoint: url,
      ...keysNode,
      roleArn: "arn:aws:iam::000000000000:role/nr-test-role",
      externalId: "ext-1234",
      sessionName: "nr-session",
    };
    await nr.deploy([tab, cfg, ...roundTrip("r1", "roleCfg")]);
    assert.deepEqual((await runRoundTrip(nr, "r1")).Item, item);
    assert.deepEqual(seen.find(([, service]) => service === "sts")?.[0], "test", "AssumeRole used the base keys");
    const ddb = seen.filter(([, service]) => service === "dynamodb").map(([akid]) => akid);
    assert.ok(ddb.length >= 2 && ddb.every((akid) => akid !== "test"), "DynamoDB calls used the assumed credentials");
  },
);

// ---- Test connection: POST aws3-config/test ---------------------------------------------------------------------
const post = async (rig, body, { headers, raw, stream } = {}) => {
  const res = await fetch(`${rig.base}/aws3-config/test`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: stream ? ReadableStream.from([Buffer.from(JSON.stringify(body))]) : (raw ?? JSON.stringify(body)),
    duplex: "half",
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
};
const stsXml = (inner) =>
  `<GetCallerIdentityResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/">${inner}</GetCallerIdentityResponse>`;
const stsOk = stsXml(
  "<GetCallerIdentityResult><Arn>arn:aws:iam::123456789012:user/stub</Arn><UserId>U</UserId><Account>123456789012</Account></GetCallerIdentityResult>",
);
const stsDenied =
  '<ErrorResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><Error><Type>Sender</Type><Code>InvalidClientTokenId</Code><Message>SDK-TEXT-MUST-NOT-APPEAR</Message></Error><RequestId>r</RequestId></ErrorResponse>';
const xml = { "content-type": "text/xml" };
const inputBody = (extra) => ({ id: "tcNew", region: t.region, endpoint: endpoint(), ...keysNode, ...extra });

test("test connection: success with the dialog values, answers no-store, and echoes nothing", portable, async (tc) => {
  const credentials = keysFor();
  if (!credentials.accessKeyId) return tc.skip("keys mode against real AWS needs AWS_ACCESS_KEY_ID in the env");
  const body = inputBody({ credentials });
  const res = await post(nr, body);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.deepEqual(Object.keys(res.body).sort(), ["account", "arn", "ok"]);
  assert.equal(res.body.ok, true);
  assert.match(res.body.account, /^\d{12}$/);
  assert.match(res.body.arn, /^arn:aws/);
});

test(
  "test connection: a role in the dialog is assumed (the ARN is an assumed role)",
  { skip: skipReason({ localOnly: "AssumeRole needs the LocalStack STS" }) },
  async () => {
    const roleArn = "arn:aws:iam::000000000000:role/nr-test-role";
    const res = await post(nr, inputBody({ roleArn, externalId: "ext-1234", sessionName: "nr-session" }));
    assert.equal(res.body.ok, true);
    assert.match(res.body.arn, /assumed-role\/nr-test-role\/nr-session$/);
  },
);

test(
  "test connection: a ${VAR} in the dialog is resolved on the server; an unset or empty one is INVALID_CONFIG",
  portable,
  async () => {
    // An id that is not a deployed aws3-config node: the server does not read the environment.
    const res = await post(
      nrChain,
      inputBody({ region: "${CFGTEST_REGION}", credMode: "chain", credentials: undefined }),
    );
    assert.equal(res.body.code, "INVALID_CONFIG");
    assert.match(res.body.message, /Deploy the configuration node first/);
    // The Test button of a deployed config node: the server resolves the variable through that node.
    await nrChain.deploy([tab, { id: "tcDeployed", type: "aws3-config", region: "us-east-1", endpoint: endpoint() }]);
    const deployed = await post(
      nrChain,
      inputBody({ id: "tcDeployed", region: "${CFGTEST_REGION}", credMode: "chain", credentials: undefined }),
    );
    assert.equal(deployed.body.ok, true, JSON.stringify(deployed.body));
    // Only the mode keys reads the credentials: a stale ${NAME} in an unused key field does not fail the test.
    const unused = { accessKeyId: "${CFGTEST_UNSET}", secretAccessKey: "b" };
    const stale = await post(nrChain, inputBody({ id: "tcDeployed", credMode: "chain", credentials: unused }));
    assert.equal(stale.body.ok, true, JSON.stringify(stale.body));
    await nr.deploy([tab, { id: "tcDeployedBad", type: "aws3-config", region: "us-east-1", endpoint: endpoint() }]);
    for (const ref of ["${CFGTEST_UNSET}", "${CFGTEST_EMPTY}"]) {
      const bad = await post(nr, inputBody({ id: "tcDeployedBad", region: ref }));
      assert.equal(bad.status, 200);
      assert.equal(bad.body.code, "INVALID_CONFIG");
      assert.match(bad.body.message, /region refers to an environment variable that is empty or not set/);
      assert.ok(!JSON.stringify(bad.body).includes(ref.slice(2, -1)), "the variable name is not echoed");
      for (const [field, label] of [
        ["accessKeyId", "access key ID"],
        ["secretAccessKey", "secret access key"],
        ["sessionToken", "session token"],
      ]) {
        const credentials = { accessKeyId: "a", secretAccessKey: "b", [field]: ref };
        const res = await post(nr, inputBody({ id: "tcDeployedBad", credentials }));
        assert.equal(res.body.code, "INVALID_CONFIG");
        assert.match(
          res.body.message,
          new RegExp(`${label} refers to an environment variable that is empty or not set`),
        );
        assert.ok(!JSON.stringify(res.body).includes(ref.slice(2, -1)), "the variable name is not echoed");
      }
    }
  },
);

test(
  "test connection: bad keys give an AWS code with our own message, and nothing from the request or the SDK",
  { skip: skipReason({ aws: false }) },
  async () => {
    const url = await serve((req, res) => {
      req.resume();
      res.writeHead(403, xml).end(stsDenied);
    });
    const secret = "SECRET-VALUE-9876";
    const res = await post(nr, {
      id: "tcBad",
      region: "us-east-1",
      endpoint: url,
      credMode: "keys",
      credentials: { accessKeyId: "AKIABADKEY", secretAccessKey: secret },
    });
    assert.deepEqual(res.body, {
      ok: false,
      code: "InvalidClientTokenId",
      message: "AWS does not know the access key ID.",
    });
    const text = JSON.stringify(res.body);
    for (const leak of [secret, "AKIABADKEY", url, "SDK-TEXT-MUST-NOT-APPEAR"]) assert.ok(!text.includes(leak));
  },
);

test(
  "test connection: an unchanged password comes from the stored credentials of this aws3-config node only",
  { skip: skipReason({ aws: false }) },
  async () => {
    const tokens = [];
    const url = await serve((req, res) => {
      tokens.push(req.headers["x-amz-security-token"]);
      req.resume();
      res.writeHead(200, xml).end(stsOk);
    });
    const stored = { accessKeyId: "AKIASTORED", secretAccessKey: "stored-secret", sessionToken: "stored-token" };
    const cfg = {
      id: "tcSaved",
      type: "aws3-config",
      region: "us-east-1",
      endpoint: url,
      credMode: "keys",
      credentials: stored,
    };
    const svc = {
      id: "tcSvc",
      type: "aws3-dynamodb",
      z: "tab1",
      aws: "tcSaved",
      operation: "get",
      table: "none",
      wires: [[]],
    };
    await nr.deploy([tab, cfg, svc]);
    const dialog = (id, credentials) => ({ id, region: "us-east-1", endpoint: url, credMode: "keys", credentials });
    const sent = { accessKeyId: "AKIASTORED", secretAccessKey: "__PWRD__", sessionToken: "__PWRD__" };
    assert.equal((await post(nr, dialog("tcSaved", sent))).body.ok, true);
    assert.equal(
      (
        await post(
          nr,
          dialog("tcSaved", {
            accessKeyId: "AKIASTORED",
            secretAccessKey: "",
            has_secretAccessKey: true,
            sessionToken: "",
            has_sessionToken: true,
          }),
        )
      ).body.ok,
      true,
    );
    assert.deepEqual(tokens, ["stored-token", "stored-token"], "the server used the stored session token");
    assert.equal((await post(nr, dialog("tcSaved", { ...sent, sessionToken: "new-token" }))).body.ok, true);
    assert.equal(tokens.at(-1), "new-token", "a changed password is used as sent");
    // Not stored for this id (new node, unknown id, or a node of another type): __PWRD__ is no secret.
    for (const id of ["tcNew", "tcMissing", "tcSvc"]) {
      const res = await post(nr, dialog(id, sent));
      assert.equal(res.body.code, "INVALID_CONFIG", id);
    }
    assert.equal(tokens.length, 3, "no request left the server for the three failures");
  },
);

test(
  "test connection: an error code and text from the endpoint never reach the response; an empty identity is not success",
  { skip: skipReason({ aws: false }) },
  async () => {
    let reply;
    const url = await serve((req, res) => {
      req.resume();
      res.writeHead(reply[0], xml).end(reply[1]);
    });
    const body = { id: "tcUp", region: "us-east-1", endpoint: url, ...keysNode };
    const errorXml = (code) =>
      `<ErrorResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><Error><Type>Sender</Type><Code>${code}</Code><Message>UPSTREAM-TEXT AWS config: region is required</Message></Error><RequestId>r</RequestId></ErrorResponse>`;
    const failed = { ok: false, code: "AWS_ERROR", message: "The request failed." };
    reply = [400, errorXml("INVALID_CONFIG")];
    assert.deepEqual((await post(nr, body)).body, failed);
    reply = [200, stsXml("<GetCallerIdentityResult></GetCallerIdentityResult>")];
    assert.deepEqual((await post(nr, body)).body, failed);
    for (const [account, arn] of [
      ["12345", "arn:aws:iam::123456789012:user/u"],
      ["123456789012", "not-an-arn"],
      ["123456789012", "arn:aws:s3::123456789012:user/u"],
      ["123456789012", "arn:aws:iam::123456789012:"],
      ["123456789012", "arn:aws:iam::999999999999:user/u"],
    ]) {
      reply = [
        200,
        stsXml(`<GetCallerIdentityResult><Arn>${arn}</Arn><Account>${account}</Account></GetCallerIdentityResult>`),
      ];
      assert.deepEqual((await post(nr, body)).body, failed, `${account} ${arn}`);
    }
  },
);

test(
  "test connection: the retry settings reach the AssumeRole call (maxAttempts 2 is 2 requests)",
  { skip: skipReason({ aws: false }) },
  async () => {
    let hits = 0;
    const url = await serve((req, res) => {
      hits++;
      req.resume();
      res.writeHead(500, xml).end(stsDenied.replace("InvalidClientTokenId", "InternalFailure"));
    });
    const roleArn = "arn:aws:iam::000000000000:role/nr-test-role";
    await post(nr, { id: "tcRetry", region: "us-east-1", endpoint: url, ...keysNode, roleArn, maxAttempts: "2" });
    assert.equal(hits, 2);
  },
);

// Fake: a stub STS that gives credentials which expire in 30 s, then fails. LocalStack cannot fail a refresh on demand.
test(
  "an SDK credential refresh failure is a warning of the config node in the Node-RED log, and the message still runs",
  { skip: skipReason({ aws: false }) },
  async () => {
    let assumed = 0;
    const url = await serve(async (req, res) => {
      let body = "";
      for await (const chunk of req) body += chunk;
      if (!body.includes("Action=AssumeRole")) return res.writeHead(200, ddbJson).end("{}");
      if (assumed++ > 0)
        return res
          .writeHead(500, xml)
          .end(
            stsDenied
              .replace("InvalidClientTokenId", "InternalFailure")
              .replace("SDK-TEXT-MUST-NOT-APPEAR", "stub refresh down"),
          );
      const expiration = new Date(Date.now() + 30_000).toISOString(); // inside the SDK 60 s mandatory refresh window
      res
        .writeHead(200, xml)
        .end(
          '<AssumeRoleResponse xmlns="https://sts.amazonaws.com/doc/2011-06-15/"><AssumeRoleResult><Credentials>' +
            `<AccessKeyId>ASIASTUBKEY</AccessKeyId><SecretAccessKey>s</SecretAccessKey><SessionToken>t</SessionToken><Expiration>${expiration}</Expiration>` +
            "</Credentials><AssumedRoleUser><Arn>arn:aws:sts::000000000000:assumed-role/r/s</Arn><AssumedRoleId>AROA:s</AssumedRoleId></AssumedRoleUser>" +
            "</AssumeRoleResult></AssumeRoleResponse>",
        );
    });
    const p = "refr";
    const roleArn = "arn:aws:iam::000000000000:role/nr-test-role";
    const cfg = {
      id: `${p}cfg`,
      type: "aws3-config",
      name: "refresh",
      region: "us-east-1",
      endpoint: url,
      ...keysNode,
      roleArn,
      maxAttempts: "1",
    };
    const flows = [...probeFlow(p, { aws: cfg.id }), cfg];
    flows.push({ id: `${p}ok`, type: "debug", z: `${p}tab`, active: true, complete: "true", wires: [] });
    flows.find((n) => n.id === `${p}svc`).wires = [[`${p}ok`]];
    await nr.deploy(flows);
    for (const n of [1, 2]) {
      const seen = nr.waitForDebug((d) => d.id === `${p}ok`);
      await nr.inject(`${p}inj`);
      await seen; // the second message runs with the cached credentials
      // The SDK text as is (owner decision 2026-12-15), under the name of the config node.
      if (n === 2) {
        await nr.waitForLog(
          /\[warn\] \[aws3-config:refresh\] Credential refresh failed: stub refresh down\. The SDK will continue using cached credentials\./,
        );
      }
    }
    assert.equal(assumed, 2);
  },
);

test(
  "test connection: one test for each config id runs at a time (BUSY), and the id is free afterwards",
  { skip: skipReason({ aws: false }) },
  async () => {
    const held = [];
    const server = http.createServer((req, res) => {
      req.resume();
      held.push(res);
    });
    const arrived = once(server, "request");
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    stack.defer(async () => {
      held.forEach((r) => r.destroy());
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    });
    const body = {
      id: "tcBusy",
      region: "us-east-1",
      endpoint: `http://127.0.0.1:${server.address().port}`,
      ...keysNode,
    };
    const first = post(nr, body);
    // Race with the POST: a route that answers before it contacts the stub fails here at once, not by a timeout.
    const answered = (async () => (await first).body)();
    const early = await Promise.race([arrived, answered]);
    assert.ok(Array.isArray(early), `no request reached the stub: ${early?.code}`);
    const second = await post(nr, body);
    assert.equal(second.status, 429);
    assert.deepEqual(second.body, {
      ok: false,
      code: "BUSY",
      message: "A test of this configuration is already running.",
    });
    assert.equal(
      (await post(nr, { ...body, id: "tcOther", region: "" })).body.code,
      "INVALID_CONFIG",
      "another id is not blocked",
    );
    // At most 4 tests in flight in total: three more ids fill the limit, the fifth id is BUSY.
    const more = ["tcB2", "tcB3", "tcB4"].map((id) => post(nr, { ...body, id }));
    while (held.length < 4) await once(server, "request", { signal: AbortSignal.timeout(10_000) });
    assert.equal(held.length, 4, "four tests reached the stub");
    const fifth = await post(nr, { ...body, id: "tcB5" });
    assert.deepEqual(
      [fifth.status, fifth.body],
      [429, { ok: false, code: "BUSY", message: "Too many tests are running. Wait for one to finish." }],
      "the total limit",
    );
    for (const r of held.splice(1)) r.writeHead(200, xml).end(stsOk);
    for (const r of await Promise.all(more)) assert.equal(r.body.ok, true);
    held[0].writeHead(200, xml).end(stsOk);
    assert.equal((await first).body.ok, true);
    held.length = 0;
    const again = post(nr, body);
    const answeredAgain = (async () => (await again).body)();
    const reached = await Promise.race([once(server, "request"), answeredAgain]);
    assert.ok(Array.isArray(reached), `no request reached the stub: ${reached?.code}`);
    held[0].writeHead(200, xml).end(stsOk);
    assert.equal((await again).body.ok, true, "the id is free after the first test");
  },
);

test("test connection: rejects other content types, a foreign Origin, a big or unsized body, and wrong field types", async () => {
  const body = { id: "tcRej", region: "us-east-1", ...keysNode };
  const cases = [
    [
      "text/plain",
      post(nr, body, { headers: { "content-type": "text/plain" }, raw: JSON.stringify(body) }),
      415,
      "BAD_CONTENT_TYPE",
    ],
    [
      "form post",
      post(nr, body, { headers: { "content-type": "application/x-www-form-urlencoded" }, raw: "id=tcRej&region=x" }),
      415,
      "BAD_CONTENT_TYPE",
    ],
    ["foreign Origin", post(nr, body, { headers: { origin: "http://evil.example" } }), 403, "BAD_ORIGIN"],
    ["Origin null", post(nr, body, { headers: { origin: "null" } }), 403, "BAD_ORIGIN"],
    ["over 16 kB", post(nr, { ...body, region: "x".repeat(17_000) }), 413, "TOO_LARGE"],
    [
      "gzip body",
      post(nr, body, {
        headers: { "content-encoding": "gzip" },
        raw: gzipSync(JSON.stringify({ ...body, region: "" })),
      }),
      415,
      "BAD_CONTENT_TYPE",
    ],
    ["no Content-Length", post(nr, body, { stream: true }), 400, "BAD_REQUEST"],
    ["region is a number", post(nr, { ...body, region: 5 }), 400, "BAD_REQUEST"],
    ["unknown field", post(nr, { ...body, extra: "x" }), 400, "BAD_REQUEST"],
    ["credentials is an array", post(nr, { ...body, credentials: [] }), 400, "BAD_REQUEST"],
    ["no id", post(nr, { region: "x" }), 400, "BAD_REQUEST"],
    ["JSON array", post(nr, [body]), 400, "BAD_REQUEST"],
  ];
  for (const [label, pending, status, code] of cases) {
    const res = await pending;
    // Node-RED 5.0.12 and later reject a foreign Origin before the route, with an empty 403. Earlier versions do not:
    // then the route rejects it.
    if (code === "BAD_ORIGIN" && res.body === null) {
      assert.equal(res.status, 403, label);
      continue;
    }
    assert.deepEqual(
      [res.status, res.body.code, res.body.ok, res.headers.get("cache-control")],
      [status, code, false, "no-store"],
      label,
    );
  }
  // The same origin passes the check.
  const same = await post(nr, { ...body, region: "" }, { headers: { origin: nr.base } });
  assert.equal(same.body.code, "INVALID_CONFIG");
});

// ---- Test connection: security and credential sources (one extra Node-RED boot) -----------------------------------
// adminAuth: the default (anonymous) user has "*", so the harness works without a token; a token of a user shows the
// permission check. The process has AWS_* keys and two variables, one of them excluded by envVarExcludes.
test(
  "test connection: needs flows.write, ${VAR} follows envVarExcludes and also works in credentials, a profile ignores host keys",
  { skip: skipReason({ aws: false }) },
  async () => {
    const bcrypt = require("bcryptjs");
    const user = (username, permissions) => ({ username, password: bcrypt.hashSync("pw-" + username, 8), permissions });
    const rig = await startNodeRed({
      settings: {
        adminAuth: {
          type: "credentials",
          users: [user("reader", "read"), user("writer", "*")],
          default: { permissions: "*" },
        },
        envVarExcludes: ["CFGTEST_EXCLUDED"],
      },
      env: {
        AWS_ACCESS_KEY_ID: "AKIAHOSTENV",
        AWS_SECRET_ACCESS_KEY: "host-env-secret",
        CFGTEST_EXCLUDED: "us-east-1",
        CFGTEST_VISIBLE: "us-east-1",
        CFGTEST_AKID: "AKIAFROMENV",
      },
    });
    stack.defer(rig.stop);
    const bearer = async (username) => {
      const res = await fetch(`${rig.base}/auth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: "node-red-admin",
          grant_type: "password",
          scope: "",
          username,
          password: "pw-" + username,
        }),
      });
      assert.equal(res.status, 200);
      return { authorization: `Bearer ${(await res.json()).access_token}` };
    };
    const akids = [];
    const url = await serve((req, res) => {
      akids.push(scope(req)?.[0]);
      req.resume();
      res.writeHead(200, xml).end(stsOk);
    });
    const body = { id: "secCfg", region: "us-east-1", endpoint: url, credMode: "chain" };

    // (a) permission: read is refused, * passes the check (and then runs the test).
    const denied = await fetch(`${rig.base}/aws3-config/test`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(await bearer("reader")) },
      body: JSON.stringify(body),
    });
    assert.ok([401, 403].includes(denied.status), `read user got ${denied.status}`);
    assert.equal(akids.length, 0);
    const allowed = await post(rig, body, { headers: await bearer("writer") });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.body.ok, true, JSON.stringify(allowed.body));
    assert.deepEqual(akids, ["AKIAHOSTENV"], "chain mode uses the host keys");

    // (b) envVarExcludes: the deployed node resolves the visible variable, not the excluded one.
    await rig.deploy([tab, { id: "secCfg", type: "aws3-config", region: "us-east-1", endpoint: url }]);
    assert.equal((await post(rig, { ...body, region: "${CFGTEST_VISIBLE}" })).body.ok, true);
    const excluded = await post(rig, { ...body, region: "${CFGTEST_EXCLUDED}" });
    assert.equal(excluded.body.code, "INVALID_CONFIG");
    assert.match(excluded.body.message, /empty or not set/);

    // A whole-value ${VAR} in a credential is resolved through the deployed node; without one it fails closed.
    akids.length = 0;
    const keys = { credMode: "keys", credentials: { accessKeyId: "${CFGTEST_AKID}", secretAccessKey: "s" } };
    assert.equal((await post(rig, { ...body, ...keys })).body.ok, true);
    assert.deepEqual(akids, ["AKIAFROMENV"]);
    const undeployed = await post(rig, { ...body, ...keys, id: "secNone" });
    assert.equal(undeployed.body.code, "INVALID_CONFIG");
    assert.match(undeployed.body.message, /Deploy the configuration node first/);
    assert.equal(akids.length, 1, "no request for the undeployed id");

    // A named profile that does not exist fails, although the process has keys in its environment.
    const missing = await post(rig, { ...body, credMode: "profile", profile: "no-such-profile" });
    assert.equal(missing.body.code, "CredentialsProviderError");
    assert.equal(akids.length, 1, "no request with the host keys");
  },
);
