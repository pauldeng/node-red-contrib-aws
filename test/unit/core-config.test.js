"use strict";
// Pure logic: parseNumber, aws3-config validation, and service-node startup latching with a fake RED.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { registerService, AwsNodeError, parseNumber } = require("@pauldeng/node-red-contrib-aws");
const { resolveSettings, resolveServiceSettings, substituteEnv } = require("../../packages/core/lib/validate");

const opts = { name: "timeout", min: 1, max: 900, def: 30 };
const invalidConfig = (fn) => assert.throws(fn, { code: "INVALID_CONFIG", name: "AwsNodeError" });

test("public API", () => {
  assert.equal(typeof registerService, "function");
  const err = new AwsNodeError("X", "m", { cause: "c" });
  assert.ok(err instanceof Error);
  assert.deepEqual([err.code, err.message, err.cause], ["X", "m", "c"]);
});

test("parseNumber: default, accepted, rejected", () => {
  for (const v of [undefined, null, ""]) assert.equal(parseNumber(v, opts), 30);
  assert.equal(parseNumber("30", opts), 30);
  assert.equal(parseNumber(" 45 ", opts), 45);
  assert.equal(parseNumber(1, opts), 1);
  assert.equal(parseNumber(900, opts), 900);
  assert.equal(parseNumber(1.5, opts), 1.5);
  for (const v of [0, "0", -1, 901, "901", " ", "abc", "1e", NaN, Infinity, true, false, [], {}, [5]]) {
    invalidConfig(() => parseNumber(v, opts));
  }
  invalidConfig(() => parseNumber(1.5, { ...opts, integer: true }));
  assert.equal(parseNumber("7", { ...opts, integer: true }), 7);
  assert.equal(parseNumber(undefined, { name: "n", min: 1, max: 2 }), undefined);
});

const retry = { maxAttempts: 3, retryMode: "standard" }; // the defaults

test("resolveSettings: valid configs", () => {
  assert.deepEqual(resolveSettings({ region: " eu-west-1 " }), { region: "eu-west-1", ...retry });
  assert.deepEqual(resolveSettings({ region: "r", credMode: "chain", endpoint: "  " }), { region: "r", ...retry });
  assert.equal(resolveSettings({ region: "r", endpoint: "http://localhost:4566" }).endpoint, "http://localhost:4566/");
  assert.equal(resolveSettings({ region: "r", endpoint: "https://x.example" }).endpoint, "https://x.example/");
  assert.deepEqual(resolveSettings({ region: "r", credMode: "keys" }, { accessKeyId: " a ", secretAccessKey: " s " }), {
    region: "r",
    ...retry,
    credentials: { accessKeyId: "a", secretAccessKey: "s" },
  });
  const withToken = resolveSettings(
    { region: "r", credMode: "keys" },
    { accessKeyId: "a", secretAccessKey: "s", sessionToken: "t" },
  );
  assert.equal(withToken.credentials.sessionToken, "t");
  const blankToken = resolveSettings(
    { region: "r", credMode: "keys" },
    { accessKeyId: "a", secretAccessKey: "s", sessionToken: " " },
  );
  assert.ok(!("sessionToken" in blankToken.credentials));
});

test("resolveSettings: retry, profile and role settings", () => {
  const arn = "arn:aws:iam::123456789012:role/path/name";
  const ok = [
    [
      { maxAttempts: "10", retryMode: "adaptive" },
      { maxAttempts: 10, retryMode: "adaptive" },
    ],
    [{ maxAttempts: 1 }, { maxAttempts: 1 }],
    [{ maxAttempts: "", retryMode: "" }, retry],
    [
      { credMode: "profile", profile: " dev " },
      { ...retry, profile: "dev" },
    ],
    [{ profile: "ignored unless mode is profile" }, retry],
    [{ roleArn: arn }, { ...retry, role: { RoleArn: arn } }],
    [
      { roleArn: ` ${arn} `, externalId: "ext-1", sessionName: "my.session", credMode: "profile", profile: "p" },
      { ...retry, profile: "p", role: { RoleArn: arn, ExternalId: "ext-1", RoleSessionName: "my.session" } },
    ],
    [{ roleArn: "  ", externalId: "", sessionName: null }, retry],
  ];
  for (const [props, expected] of ok)
    assert.deepEqual(resolveSettings({ region: "r", ...props }), {
      region: "r",
      ...retry,
      ...expected,
    });
  const bad = [
    { maxAttempts: 0 },
    { maxAttempts: "11" },
    { maxAttempts: "2.5" },
    { maxAttempts: "x" },
    { retryMode: "fast" },
    { retryMode: 5 },
    { credMode: "profile" },
    { credMode: "profile", profile: "  " },
    { roleArn: "role" },
    { roleArn: "arn:aws:iam::123:role/x" },
    { roleArn: 5 },
    { roleArn: "arn:aws:iam::123456789012:user/x" },
    { externalId: "x" },
    { externalId: "a b" },
    { sessionName: "x" },
    { sessionName: "a/b" },
    { sessionName: "x".repeat(65) },
  ];
  for (const props of bad) invalidConfig(() => resolveSettings({ region: "r", ...props }));
});

const util = require("@node-red/util").util;
test("resolveServiceSettings: defaults, accepted and rejected values; static messages", () => {
  const keys = { accessKeyId: "id", secretAccessKey: "secret", sessionToken: " tok " };
  const ok = (config, creds) => resolveServiceSettings(config, creds, util);
  assert.deepEqual(ok({}), {
    maxConcurrent: 10,
    queueLimit: 1000,
    inProp: "payload",
    outProp: "payload",
    allowOverride: false,
    own: undefined,
  });
  for (const unset of [undefined, null, ""]) {
    assert.deepEqual(
      ok({ maxConcurrent: unset, queueLimit: unset, inProp: unset, credSource: unset }).queueLimit,
      1000,
    );
  }
  assert.deepEqual(ok({ credSource: "profile", profile: " dev " }).own, { profile: "dev" });
  assert.deepEqual(ok({ credSource: "keys", profile: "${UNSET}" }, keys).own, {
    credentials: { accessKeyId: "id", secretAccessKey: "secret", sessionToken: "tok" },
  });
  assert.equal(ok({ credSource: "config", profile: "${UNSET}" }, keys).own, undefined, "a hidden profile is ignored");
  assert.equal(ok({ allowOverride: true }).allowOverride, true);
  const accepted = [
    { maxConcurrent: 1 },
    { maxConcurrent: " 1000 " },
    { queueLimit: "0" },
    { queueLimit: 100000 },
    { inProp: "a.b[0]", outProp: "msg.x" },
  ];
  for (const config of accepted) assert.doesNotThrow(() => ok(config), JSON.stringify(config));
  const rejected = [
    [{ maxConcurrent: 0 }, "maxConcurrent"],
    [{ maxConcurrent: 1001 }, "maxConcurrent"],
    [{ maxConcurrent: "2.5" }, "maxConcurrent"],
    [{ maxConcurrent: true }, "maxConcurrent"],
    [{ queueLimit: -1 }, "queueLimit"],
    [{ queueLimit: 100001 }, "queueLimit"],
    [{ inProp: "a b" }, "inProp"],
    [{ inProp: "payload." }, "inProp"],
    [{ outProp: 5 }, "outProp"],
    [{ outProp: ["x"] }, "outProp"],
    [{ allowOverride: "false" }, "allowOverride"],
    [{ allowOverride: 1 }, "allowOverride"],
    [{ credSource: "KEYS" }, "credSource"],
    [{ credSource: 5 }, "credSource"],
    [{ credSource: "profile" }, "profile is required"],
    [{ credSource: "profile", profile: "${DEV}" }, "profile refers to an environment variable"],
    [{ credSource: "profile", profile: " ${DEV}" }, "profile refers to an environment variable"],
    [{ credSource: "keys" }, "access key ID and secret access key are required"],
  ];
  for (const [config, text] of rejected) {
    assert.throws(
      () => ok(config, { accessKeyId: "", secretAccessKey: "s" }),
      (err) => {
        assert.equal(err.code, "INVALID_CONFIG", JSON.stringify(config));
        assert.ok(err.message.includes(text), err.message);
        assert.ok(!err.message.includes("DEV"), "no value in the message");
        return true;
      },
    );
  }
});

test("resolveSettings: a ${NAME} that Node-RED did not replace is an unset variable, named by field", () => {
  const fields = ["region", "endpoint", "profile", "roleArn", "externalId", "sessionName"];
  for (const field of fields) {
    for (const value of ["${MY_SECRET_NAME}", " ${MY_SECRET_NAME} "]) {
      assert.throws(
        () => resolveSettings({ region: "r", credMode: "profile", profile: "p", [field]: value }),
        (err) => {
          assert.equal(err.code, "INVALID_CONFIG");
          assert.ok(!err.message.includes("MY_SECRET_NAME"), err.message);
          assert.match(err.message, /environment variable that is not set/);
          return true;
        },
        field,
      );
    }
  }
  assert.equal(resolveSettings({ region: "a${X}b" }).region, "a${X}b"); // only a whole value is a reference
});

test("resolveSettings: a credential that is still a whole-value ${NAME} is not set; a blank token is optional", () => {
  for (const field of ["accessKeyId", "secretAccessKey", "sessionToken"]) {
    const creds = { accessKeyId: "a", secretAccessKey: "b", [field]: "${X}" };
    invalidConfig(() => resolveSettings({ region: "r", credMode: "keys" }, creds));
  }
  const ok = resolveSettings(
    { region: "r", credMode: "keys" },
    { accessKeyId: "a", secretAccessKey: "b", sessionToken: "" },
  );
  assert.equal(ok.credentials.sessionToken, undefined);
});

test("substituteEnv: the test request resolves a whole-value ${NAME}; empty and unset fail by field", () => {
  const lookup = (ref) => ({ "${A}": "eu-west-1", "${E}": "", "${P}": " ${A} " })[ref];
  const out = substituteEnv({ region: "${A}", endpoint: "x", other: "${A}" }, lookup);
  assert.deepEqual(out, { region: "eu-west-1", endpoint: "x", other: "${A}" });
  for (const field of ["region", "roleArn"]) {
    for (const ref of ["${E}", "${UNSET}"]) {
      assert.throws(
        () => substituteEnv({ [field]: ref }, lookup),
        /AWS config: .* environment variable that is empty or not set/,
      );
    }
  }
  assert.equal(substituteEnv({ region: " ${A}" }, lookup).region, " ${A}"); // padded: not a reference
});

test("a stale ${UNSET} profile is ignored unless the mode is profile (substituteEnv and resolveSettings)", () => {
  const lookup = () => "";
  for (const credMode of [undefined, "chain", "keys"]) {
    const config = { region: "r", credMode, profile: "${UNSET}" };
    assert.equal(substituteEnv(config, lookup).profile, "${UNSET}");
    resolveSettings(config, { accessKeyId: "a", secretAccessKey: "b" });
  }
  assert.throws(() => substituteEnv({ credMode: "profile", profile: "${UNSET}" }, lookup), /empty or not set/);
});

test("resolveSettings: invalid configs, static messages", () => {
  const keys = { accessKeyId: "AKIA-SECRET-ID", secretAccessKey: "" };
  const cases = [
    [{}, undefined],
    [{ region: "" }, undefined],
    [{ region: "  " }, undefined],
    [{ region: 5 }, undefined],
    [{ region: "r", credMode: "bogus" }, undefined],
    [{ region: "r", credMode: "KEYS" }, undefined],
    [{ region: "r", endpoint: "not a url" }, undefined],
    [{ region: "r", endpoint: "ftp://host" }, undefined],
    [{ region: "r", endpoint: 5 }, undefined],
    [{ region: "r", endpoint: "http://alice:hunter2@host.invalid" }, undefined],
    [{ region: "r", endpoint: "http://alice@host.invalid" }, undefined],
    [{ region: "r", endpoint: "http://host.invalid/?token=abc" }, undefined],
    [{ region: "r", endpoint: "http://host.invalid/#frag" }, undefined],
    [{ region: "r", endpoint: "http://host.invalid/?" }, undefined],
    [{ region: "r", endpoint: "http://host.invalid#" }, undefined],
    [{ region: "r", credMode: "keys" }, undefined],
    [{ region: "r", credMode: "keys" }, { accessKeyId: "a" }],
    [{ region: "r", credMode: "keys" }, keys],
  ];
  for (const [props, creds] of cases) {
    assert.throws(
      () => resolveSettings(props, creds),
      (err) => {
        assert.equal(err.code, "INVALID_CONFIG");
        for (const secret of ["alice", "hunter2", "host.invalid", "AKIA-SECRET-ID", "not a url"]) {
          assert.ok(!err.message.includes(secret), err.message);
        }
        return true;
      },
    );
  }
});

// Fake RED: records handlers and status calls of every constructed node.
function setup(spec, configs = {}) {
  let Ctor;
  const RED = {
    util: require("@node-red/util").util,
    nodes: {
      createNode(node) {
        node.handlers = {};
        node.statuses = [];
        node.debug = () => {};
        node.warn = () => {};
        node.on = (ev, fn) => (node.handlers[ev] = fn);
        node.status = (s) => node.statuses.push(s);
      },
      getNode: (id) => configs[id],
      registerType: (_t, ctor) => (Ctor = ctor),
    },
  };
  registerService(RED, spec);
  return (config) => new Ctor(config);
}
const okConfig = { client: () => ({ send: async () => ({ $metadata: {}, Item: 1 }) }) };
class Cmd {}
const spec = {
  type: "aws3-test",
  client: class {},
  operations: {
    ok: { command: Cmd },
    bad: {
      command: Cmd,
      validate: () => {
        throw new AwsNodeError("INVALID_CONFIG", "bad option");
      },
    },
    boom: {
      command: Cmd,
      validate: () => {
        throw new Error("secret detail");
      },
    },
  },
};
const send = async (node, msg = {}) => {
  const sent = [];
  const done = Promise.withResolvers();
  await node.handlers.input(
    msg,
    (m) => sent.push(m),
    (err) => done.resolve(err),
  );
  return { sent, err: await done.promise };
};

test("startup: each failure is latched, shown at once, and fails every message", async () => {
  const make = setup(spec, {
    good: okConfig,
    broken: { ...okConfig, configError: new AwsNodeError("INVALID_CONFIG", "AWS config: region is required") },
  });
  const cases = [
    [{ aws: "", operation: "ok" }, "NO_CONFIG"],
    [{ aws: "ghost", operation: "ok" }, "NO_CONFIG"],
    [{ aws: "broken", operation: "ok" }, "INVALID_CONFIG"],
    [{ aws: "good", operation: "nope" }, "INVALID_CONFIG"],
    [{ aws: "good", operation: "toString" }, "INVALID_CONFIG"],
    [{ aws: "good", operation: "ok", timeout: "0" }, "INVALID_CONFIG"],
    [{ aws: "good", operation: "ok", timeout: 901 }, "INVALID_CONFIG"],
    [{ aws: "good", operation: "ok", maxConcurrent: 0 }, "INVALID_CONFIG"],
    [{ aws: "good", operation: "ok", queueLimit: "-1" }, "INVALID_CONFIG"],
    [{ aws: "good", operation: "ok", inProp: "a b" }, "INVALID_CONFIG"],
    [{ aws: "good", operation: "ok", allowOverride: "true" }, "INVALID_CONFIG"],
    [{ aws: "good", operation: "ok", credSource: "keys" }, "INVALID_CONFIG"], // no keys
    [{ aws: "good", operation: "bad" }, "INVALID_CONFIG"],
    [{ aws: "good", operation: "boom" }, "INVALID_CONFIG"],
  ];
  for (const [config, code] of cases) {
    const node = make(config);
    assert.deepEqual(node.statuses, [{ fill: "red", shape: "ring", text: code }], JSON.stringify(config));
    for (let i = 0; i < 2; i++) {
      const { sent, err } = await send(node);
      assert.equal(sent.length, 0);
      assert.equal(err.code, code);
      assert.ok(err instanceof AwsNodeError);
      assert.ok(!err.message.includes("secret detail"));
    }
  }
});

test("startup: a non-string operation (an array that stringifies to a real name) is INVALID_CONFIG with zero client calls", async () => {
  let clientCalls = 0;
  const make = setup(spec, { good: { client: () => (clientCalls++, {}) } });
  for (const operation of [["ok"], { toString: () => "ok" }, 5, null, undefined]) {
    const node = make({ aws: "good", operation });
    assert.deepEqual(node.statuses, [{ fill: "red", shape: "ring", text: "INVALID_CONFIG" }]);
    const { sent, err } = await send(node, { payload: {} });
    assert.equal(sent.length, 0);
    assert.equal(err.code, "INVALID_CONFIG");
  }
  assert.equal(clientCalls, 0);
});

test("startup: valid configs show no status; timeout accepts undefined, '', '30'", async () => {
  const make = setup(spec, { good: okConfig });
  for (const timeout of [undefined, null, "", "30", 30, " 900 "]) {
    const node = make({ aws: "good", operation: "ok", timeout });
    assert.deepEqual(node.statuses, []);
    const { sent, err } = await send(node, { payload: {} });
    assert.equal(err, undefined);
    assert.deepEqual(sent[0].payload, { Item: 1 });
  }
});
