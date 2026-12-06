"use strict";
// Pure logic of aws3-secrets-manager: the value extractor and the config rule. The editor validators are compared with
// the runtime in test/e2e/aws3-secrets-manager.spec.js.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { extractValue, validateConfig, sanitize } = require("../../packages/secrets-manager/nodes/aws3-secrets-manager");

// AWS rejects an empty secret, so "" can only be proven here.
test("an empty SecretString is a value, not an absent secret", () => {
  assert.equal(extractValue({ SecretString: "" }, false), "");
  assert.throws(() => extractValue({ SecretString: "" }, true), { code: "PARSE_ERROR" });
});

test("parseJson keeps falsy JSON values; without parseJson the text stays text", () => {
  assert.equal(extractValue({ SecretString: "0" }, true), 0);
  assert.equal(extractValue({ SecretString: "false" }, true), false);
  assert.equal(extractValue({ SecretString: "null" }, true), null);
  assert.deepEqual(extractValue({ SecretString: '{"a":[1]}' }, true), { a: [1] });
  assert.equal(extractValue({ SecretString: '{"a":1}' }, false), '{"a":1}');
});

test("binary becomes a Buffer; parseJson on binary is PARSE_ERROR without a cause", () => {
  const out = extractValue({ SecretBinary: new Uint8Array([1, 2]) }, false);
  assert.ok(Buffer.isBuffer(out));
  assert.deepEqual([...out], [1, 2]);
  assert.throws(
    () => extractValue({ SecretBinary: new Uint8Array([1]) }, true),
    (e) => e.code === "PARSE_ERROR" && e.cause === undefined,
  );
});

test("PARSE_ERROR carries no secret text in message, cause or own properties", () => {
  assert.throws(
    () => extractValue({ SecretString: "{hunter2" }, true),
    (e) =>
      e.code === "PARSE_ERROR" &&
      e.cause === undefined &&
      !JSON.stringify({ ...e, message: e.message, stack: e.stack.split("\n")[0] }).includes("hunter2"),
  );
});

const runtimeAccepts = (fn) => {
  try {
    fn();
    return true;
  } catch (err) {
    assert.equal(err.code, "INVALID_CONFIG");
    return false;
  }
};

// parseJson: absent -> false; only the booleans true and false are accepted. It matters only for output value.
const parseValues = [undefined, true, false, "true", "false", "", null, 0, 1, [], {}];

test("validateConfig: parseJson is absent, true or false; output response ignores it", () => {
  for (const value of parseValues) {
    const ok = value === undefined || typeof value === "boolean";
    assert.equal(
      runtimeAccepts(() => validateConfig({ parseJson: value })),
      ok,
      `parseJson=${JSON.stringify(value)}`,
    );
    assert.equal(
      runtimeAccepts(() => validateConfig({ output: "response", parseJson: value })),
      true,
    );
  }
  assert.throws(() => validateConfig({ parseJson: "true" }), { code: "INVALID_CONFIG", message: /parseJson/ });
  for (const output of [undefined, null, "", "value", "response"])
    assert.ok(runtimeAccepts(() => validateConfig({ output })));
  for (const output of ["VALUE", "bogus", 5, true, {}])
    assert.ok(!runtimeAccepts(() => validateConfig({ output })), String(output));
});

test("sanitize: the first code wins; a throwing candidate is skipped and later ones are not read", () => {
  let reads = 0;
  const later = Object.defineProperty(new Error("c"), "code", { get: () => (reads++, "LATER") });
  const throwing = Object.defineProperty(new Error("t"), "code", {
    get() {
      throw new Error("getter");
    },
  });
  const first = Object.assign(new Error("b"), { code: "FIRST" });
  assert.equal(sanitize(new AggregateError([throwing, first, later], "all"), "op").code, "FIRST");
  assert.equal(reads, 0);
  // A getter on a later slot of the inner array is not read either.
  const agg = new AggregateError([first], "all");
  Object.defineProperty(agg.errors, 1, {
    get() {
      throw new Error("slot getter");
    },
  });
  assert.equal(sanitize(agg, "op").code, "FIRST");
});

test("sanitize: a name, a code, or a request ID that is not a short identifier is dropped", () => {
  const text = 'bad {"secret": "s3cr3t"}';
  const err = Object.assign(new Error(text), { code: text, $metadata: { httpStatusCode: "500 x", requestId: text } });
  err.name = text;
  const safe = sanitize(err, "op");
  assert.equal(safe.name, "Error");
  assert.equal(safe.code, undefined);
  assert.deepEqual(safe.$metadata, { httpStatusCode: undefined, requestId: undefined });
  assert.ok(!JSON.stringify({ ...safe, message: safe.message }).includes("s3cr3t"));
  const ok = Object.assign(new Error(text), { name: "InvalidRequestException", code: "InvalidRequestException" });
  ok.$metadata = { httpStatusCode: 400, requestId: "req-1" };
  assert.deepEqual(
    { name: sanitize(ok, "op").name, code: sanitize(ok, "op").code, meta: sanitize(ok, "op").$metadata },
    {
      name: "InvalidRequestException",
      code: "InvalidRequestException",
      meta: { httpStatusCode: 400, requestId: "req-1" },
    },
  );
});
