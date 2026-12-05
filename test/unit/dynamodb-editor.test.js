"use strict";
// aws3-dynamodb editor validators (HTML) against the runtime startup rules: one case table, both implementations.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadEditorDef } = require("@pauldeng/node-red-contrib-aws/test-kit");

const file = path.join(__dirname, "../../packages/dynamodb/nodes");
const loadDef = ($) => loadEditorDef(path.join(file, "aws3-dynamodb.html"), $);
// No dialog is open: the fake `$` finds no control, so the validators use the saved node properties (`this`).
const def = loadDef(() => ({ length: 0 }));

// Starts the real service node with a fake RED and returns the status code core latched, or null.
function startupCode(config) {
  let ctor;
  const RED = {
    nodes: {
      createNode() {},
      getNode: () => ({ client() {} }),
      registerType: (_t, c) => (ctor = c),
    },
  };
  require(path.join(file, "aws3-dynamodb.js"))(RED);
  let status = null;
  ctor.call({ on() {}, status: (s) => (status = s.text) }, { aws: "cfg", ...config });
  return status;
}

const OPERATIONS = [
  "get",
  "put",
  "update",
  "delete",
  "query",
  "scan",
  "batchGet",
  "batchWrite",
  "transactGet",
  "transactWrite",
];

test("operation validator accepts exactly the registered operations", () => {
  for (const op of OPERATIONS) {
    assert.equal(def.defaults.operation.validate(op), true, op);
    assert.equal(startupCode({ operation: op }), null, op);
  }
  for (const op of ["", undefined, 5, "GET", "scanAll", "toString", "constructor", "__proto__"]) {
    assert.equal(def.defaults.operation.validate(op), false, String(op));
    assert.equal(startupCode({ operation: op }), "INVALID_CONFIG", String(op));
  }
});

test("the validators do not throw for a saved operation that is a key of Object.prototype", () => {
  for (const operation of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
    assert.equal(def.defaults.allPages.validate.call({ operation }, true), true, operation);
    assert.equal(def.defaults.maxPages.validate.call({ operation, allPages: true }, "0"), true, operation);
  }
});

test("timeout validator follows parseNumber", () => {
  const values = [
    undefined,
    null,
    "",
    "30",
    30,
    " 30 ",
    "  ",
    "0",
    0,
    901,
    900,
    "1",
    "abc",
    true,
    [30],
    {},
    1.5,
    "1e2",
  ];
  for (const value of values) {
    const runtime = startupCode({ operation: "get", timeout: value }) === null;
    assert.equal(def.defaults.timeout.validate(value), runtime, `timeout=${JSON.stringify(value)}`);
  }
});

test("maxPages validator follows the startup rule: checked only for query/scan with allPages", () => {
  const values = [
    undefined,
    null,
    "",
    "10",
    10,
    " 10 ",
    "  ",
    "0",
    0,
    1,
    "1000",
    1000,
    1001,
    "1.5",
    2.5,
    "abc",
    true,
    [3],
    {},
  ];
  for (const operation of OPERATIONS) {
    for (const allPages of [true, false]) {
      for (const value of values) {
        const runtime = startupCode({ operation, allPages, maxPages: value }) === null;
        const editor = def.defaults.maxPages.validate.call({ operation, allPages }, value);
        assert.equal(editor, runtime, `${operation} allPages=${allPages} maxPages=${JSON.stringify(value)}`);
      }
    }
  }
});

test("allPages validator follows the startup rule: absent, true or false; checked only for query/scan", () => {
  const values = [undefined, true, false, "true", "false", "", null, 0, 1, ["true"], {}];
  for (const operation of OPERATIONS) {
    for (const value of values) {
      const paged = operation === "query" || operation === "scan";
      const valid = value === undefined || typeof value === "boolean";
      const runtime = startupCode({ operation, allPages: value }) === null;
      const editor = def.defaults.allPages.validate.call({ operation }, value);
      assert.equal(runtime, !paged || valid, `runtime ${operation} allPages=${JSON.stringify(value)}`);
      assert.equal(editor, runtime, `${operation} allPages=${JSON.stringify(value)}`);
    }
  }
});

// The open dialog: the operation select and the All pages checkbox win over the saved properties.
const dialog = (operation, allPages) => (sel) => {
  if (sel === "#node-input-operation") return { length: 1, val: () => operation };
  if (sel === "#node-input-allPages") return { length: 1, prop: () => allPages };
  return { length: 0 };
};

test("allPages validator: the operation select of the open dialog wins over the saved operation", () => {
  const query = loadDef(dialog("query", false)).defaults.allPages;
  assert.equal(query.validate.call({ operation: "get" }, "true"), false);
  assert.equal(query.validate.call({ operation: "get" }, true), true);
  const get = loadDef(dialog("get", false)).defaults.allPages;
  assert.equal(get.validate.call({ operation: "query" }, "true"), true);
});

test("maxPages validator: the open dialog operation and All pages checkbox win over the saved properties", () => {
  const bad = "0";
  assert.equal(loadDef(dialog("scan", true)).defaults.maxPages.validate.call({ operation: "get" }, bad), false);
  assert.equal(loadDef(dialog("scan", true)).defaults.maxPages.validate.call({ operation: "get" }, "5"), true);
  // Hidden row: the checkbox is off, or the operation is not query or scan.
  assert.equal(loadDef(dialog("scan", false)).defaults.maxPages.validate.call({ allPages: true }, bad), true);
  assert.equal(loadDef(dialog("get", true)).defaults.maxPages.validate.call({ operation: "scan" }, bad), true);
});

// oneditprepare with a fake jQuery that records the checkbox and the row visibility.
function prepare(saved, operation) {
  const state = { operation, options: [], checked: undefined, maxShown: undefined, handlers: [], rows: {} };
  const $ = (sel) => {
    if (sel === "#node-input-operation") {
      return {
        val: (v) => (v === undefined ? state.operation : void (state.operation = v)),
        append: (option) => state.options.push(option),
        on: (_e, fn) => state.handlers.push(fn),
      };
    }
    if (sel === "#node-input-allPages") {
      return {
        prop: (_name, v) => (v === undefined ? state.checked : void (state.checked = v)),
        on: (_e, fn) => state.handlers.push(fn),
      };
    }
    if (sel === ".aws3-dynamodb-maxpages") return { toggle: (show) => (state.maxShown = show) };
    if (sel === "#node-input-credSource") {
      return {
        val: (v) => (v === undefined ? state.source : void (state.source = v)),
        on: (_e, fn) => state.handlers.push(fn),
      };
    }
    if (sel.startsWith(".aws3-dynamodb-")) return { toggle: (show) => (state.rows[sel] = show) };
    return { toggle() {}, prop() {}, typedInput() {}, val() {}, on() {} };
  };
  loadDef($).oneditprepare.call({ operation, ...saved });
  return state;
}

test("editor: All pages opens checked only for a saved boolean true", () => {
  // Node-RED checks the box for any truthy saved value, so the string "false" must not stay checked.
  for (const [saved, checked] of [
    ["false", false],
    ["true", false],
    [null, false],
    [true, true],
    [false, false],
    [undefined, false],
  ]) {
    assert.equal(prepare({ allPages: saved }, "scan").checked, checked, `${saved}`);
  }
});

test("editor: Max pages shows only for query or scan with All pages on", () => {
  assert.equal(prepare({ allPages: true }, "scan").maxShown, true);
  assert.equal(prepare({ allPages: "false" }, "scan").maxShown, false);
  assert.equal(prepare({ allPages: true }, "get").maxShown, false);
});

test("editor: the Operation select gets one option per operation and the saved value", () => {
  const state = prepare({ operation: "query", allPages: true }, "get");
  assert.equal(state.options.length, OPERATIONS.length);
  assert.equal(state.operation, "query");
  for (const saved of [undefined, null, 5, ["get"]]) {
    assert.equal(prepare({ operation: saved }, "get").operation, "", `saved ${saved}: no option is selected`);
  }
});
