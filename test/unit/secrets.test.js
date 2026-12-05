"use strict";
// Pure logic of aws3-secrets-manager: the value extractor and the editor validators (against the runtime rule).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadEditorDef } = require("@pauldeng/node-red-contrib-aws/test-kit");
const { extractValue, validateConfig } = require("../../packages/secrets-manager/nodes/aws3-secrets-manager");
const { parseNumber } = require("../../packages/core/lib/validate");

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

// Editor validators run from the HTML with a fake RED and $; the open dialog is a select that holds the operation.
const loadDef = (dollar) =>
  loadEditorDef(path.join(__dirname, "../../packages/secrets-manager/nodes/aws3-secrets-manager.html"), dollar);
const runtimeAccepts = (fn) => {
  try {
    fn();
    return true;
  } catch (err) {
    assert.equal(err.code, "INVALID_CONFIG");
    return false;
  }
};

test("editor output validator accepts what validateConfig accepts (saved state and open dialog)", () => {
  const values = [undefined, null, "", "value", "response", "VALUE", "bogus", 5, true, {}];
  const saved = loadDef(() => ({ length: 0 }));
  for (const value of values) {
    const runtime = runtimeAccepts(() => validateConfig({ output: value }));
    assert.equal(
      saved.defaults.output.validate.call({ operation: "getSecretValue" }, value),
      runtime,
      `saved ${value}`,
    );
  }
  // The open dialog: the select holds only value or response. null (a saved value that is not valid) is an error.
  const open = loadDef(() => ({ length: 1, val: () => "getSecretValue" }));
  for (const value of [undefined, null, "", "VALUE", "bogus", 5, true, {}]) {
    assert.equal(open.defaults.output.validate.call({ operation: "listSecrets" }, value), false, `open ${value}`);
  }
  for (const value of ["value", "response"]) {
    assert.equal(open.defaults.output.validate.call({ operation: "listSecrets" }, value), true, `open ${value}`);
  }
  // The runtime validates output only for getSecretValue, so the editor ignores it for the other operations.
  assert.equal(saved.defaults.output.validate.call({ operation: "describeSecret" }, "bogus"), true);
  const other = loadDef(() => ({ length: 1, val: () => "listSecrets" }));
  assert.equal(other.defaults.output.validate.call({ operation: "getSecretValue" }, "bogus"), true);
});

test("editor timeout validator follows parseNumber; operation is a known operation", () => {
  const { defaults } = loadDef(() => ({ length: 0 }));
  for (const value of [undefined, null, "", "30", 30, " 30 ", "  ", "0", 0, 901, 900, "abc", true, [30], {}, 1.5]) {
    const runtime = runtimeAccepts(() => parseNumber(value, { name: "timeout", min: 1, max: 900, def: 30 }));
    assert.equal(defaults.timeout.validate(value), runtime, `timeout=${JSON.stringify(value)}`);
  }
  for (const [value, ok] of [
    ["getSecretValue", true],
    ["createSecret", true],
    ["putSecretValue", true],
    ["describeSecret", true],
    ["listSecrets", true],
    ["deleteSecret", true],
    ["get", false],
    ["", false],
    [undefined, false],
    ["toString", false],
    ["constructor", false],
    ["__proto__", false],
  ]) {
    assert.equal(defaults.operation.validate(value), ok, `operation=${JSON.stringify(value)}`);
  }
});

test("the validators do not throw for a saved operation that is a key of Object.prototype", () => {
  const { defaults } = loadDef(() => ({ length: 0 }));
  for (const operation of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
    assert.equal(defaults.output.validate.call({ operation }, "bogus"), true, operation);
    assert.equal(defaults.parseJson.validate.call({ operation, output: "value" }, "true"), true, operation);
  }
});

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
});

test("editor parseJson validator accepts what validateConfig accepts (saved state and open dialog)", () => {
  // The open dialog: operation select and output select. The saved state: this.operation and this.output.
  const dialog = (operation, output) => (sel) => ({
    length: 1,
    val: () => (sel === "#node-input-operation" ? operation : output),
  });
  for (const output of [undefined, "", "value", "response"]) {
    for (const value of parseValues) {
      const runtime = runtimeAccepts(() => validateConfig({ output, parseJson: value }));
      const saved = loadDef(() => ({ length: 0 }));
      assert.equal(
        saved.defaults.parseJson.validate.call({ operation: "getSecretValue", output }, value),
        runtime,
        `saved output=${output} parseJson=${JSON.stringify(value)}`,
      );
      const open = loadDef(dialog("getSecretValue", output));
      assert.equal(
        open.defaults.parseJson.validate.call({ operation: "listSecrets", output: "response" }, value),
        runtime,
        `open output=${output} parseJson=${JSON.stringify(value)}`,
      );
    }
  }
  // The runtime does not use the option for the other operations.
  const other = loadDef(dialog("listSecrets", "value"));
  assert.equal(other.defaults.parseJson.validate.call({}, "true"), true);
});

// oneditprepare with a fake jQuery that knows the three elements and the parse row.
function prepare(saved, { operation = "getSecretValue", output }) {
  const state = { operation, output, options: [], parseShown: undefined, parseChecked: undefined, handlers: [] };
  const element = (key) => ({
    length: 1,
    val: (v) => (v === undefined ? state[key] : void (state[key] = v)),
    on: (_event, fn) => state.handlers.push(fn),
    append: (option) => state.options.push(option),
  });
  const $ = (sel) => {
    if (sel === "#node-input-operation") return element("operation");
    if (sel === "#node-input-output") return element("output");
    if (sel === "#node-input-parseJson") return { prop: (_name, v) => (state.parseChecked = v) };
    if (sel === ".aws3-sm-parse") return { toggle: (show) => (state.parseShown = show) };
    return { toggle() {}, prop() {}, typedInput() {}, val() {}, on() {} }; // the other controls and rows
  };
  loadDef($).oneditprepare.call({ operation: "getSecretValue", ...saved });
  return state;
}

test("editor: a saved empty output shows value, and Parse JSON shows only for the output value", () => {
  // A select that has no option for "" reads null in jQuery.
  for (const saved of [undefined, null, ""]) {
    const state = prepare({ output: saved }, { output: null });
    assert.equal(state.output, "value", `saved ${saved}`);
    assert.equal(state.parseShown, true);
  }
  const response = prepare({ output: "response" }, { output: "response" });
  assert.equal(response.output, "response");
  assert.equal(response.parseShown, false);
  for (const saved of [undefined, null, 5, ["getSecretValue"]]) {
    assert.equal(prepare({ operation: saved }, { output: "value" }).operation, "", `saved ${saved}: no option`);
  }
  // A saved value that is not valid is not hidden by a backfill.
  assert.equal(prepare({ output: "bogus" }, { output: null }).output, null);
  // The handlers follow the selects.
  const state = prepare({ output: "value" }, { output: "value" });
  state.output = "response";
  state.handlers.forEach((fn) => fn());
  assert.equal(state.parseShown, false);
  state.output = "value";
  state.operation = "listSecrets";
  state.handlers.forEach((fn) => fn());
  assert.equal(state.parseShown, false);
  state.operation = "getSecretValue";
  state.handlers.forEach((fn) => fn());
  assert.equal(state.parseShown, true);
});

test("editor: Parse JSON opens checked only for a saved boolean true", () => {
  // Node-RED checks the box for any truthy saved value, so the string "false" must not stay checked.
  for (const [saved, checked] of [
    ["false", false],
    ["true", false],
    [null, false],
    [true, true],
    [false, false],
    [undefined, false],
  ]) {
    assert.equal(prepare({ output: "value", parseJson: saved }, { output: "value" }).parseChecked, checked, `${saved}`);
  }
});
