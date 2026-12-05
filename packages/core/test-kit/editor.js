"use strict";
// Editor checks for a service package: no browser, the editor script runs in a vm with a fake RED and $.
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");

// RED.utils.validatePropertyExpression of the editor: the rule of Node-RED, from the node-red of the caller.
let redUtil; // @node-red/util, resolved once through the node-red package of the caller
const validatePropertyExpression = (value) => {
  if (!redUtil) {
    const fromCaller = createRequire(path.join(process.cwd(), "package.json"));
    redUtil = createRequire(fromCaller.resolve("node-red/package.json"))("@node-red/util").util;
  }
  try {
    const parts = redUtil.normalisePropertyExpression(value);
    return !parts.some((p) => Array.isArray(p) || ["__proto__", "constructor", "prototype"].includes(p));
  } catch {
    return false;
  }
};

// Runs the <script type="text/javascript"> of an HTML file. `$` is the fake jQuery (default: a bare object per call).
function loadEditor(htmlFile, dollar = () => ({})) {
  htmlFile = path.resolve(htmlFile);
  const html = readFileSync(htmlFile, "utf8");
  const code = /<script type="text\/javascript">([\s\S]*?)<\/script>/.exec(html)?.[1];
  assert.ok(code, `${htmlFile}: no editor script`);
  let loaded;
  vm.runInNewContext(code, {
    URL,
    $: dollar,
    RED: {
      nodes: { registerType: (type, def) => (loaded = { type, def }) },
      utils: { validatePropertyExpression, normalisePropertyExpression: (v) => redUtil.normalisePropertyExpression(v) },
    },
  });
  assert.ok(loaded, `${htmlFile}: the editor script did not call RED.nodes.registerType`);
  return { ...loaded, html };
}

// The node definition that the editor script registers.
const loadEditorDef = (htmlFile, dollar) => loadEditor(htmlFile, dollar).def;

// Loads the runtime part with a fake RED and returns the spec that registerService received.
function loadSpec(nodeFile) {
  nodeFile = path.resolve(nodeFile);
  let registered;
  const RED = { nodes: { registerType: (type, ctor) => (registered = { type, ctor }), createNode() {}, getNode() {} } };
  require(nodeFile)(RED);
  assert.ok(registered, `${nodeFile}: no node type was registered`);
  assert.ok(registered.ctor.spec, `${nodeFile}: register the node with registerService from core`);
  return registered;
}

// The editor and the runtime part of a service package must agree. Throws an AssertionError on the first mismatch.
function checkService({ nodeFile, htmlFile }) {
  const { type, ctor } = loadSpec(nodeFile);
  const spec = ctor.spec;
  const editor = loadEditor(htmlFile);
  assert.equal(editor.type, type, "the editor registers the type of the runtime part");
  assert.ok(editor.html.includes(`data-template-name="${type}"`), `data-template-name="${type}" is in the HTML`);
  const { defaults } = editor.def;
  for (const name of ["name", "aws", "operation", "timeout"]) assert.ok(defaults[name], `defaults.${name}`);
  const { validate } = defaults.operation;
  assert.equal(typeof validate, "function", "defaults.operation.validate");
  for (const operation of Object.keys(spec.operations)) {
    assert.equal(validate.call({}, operation), true, `the editor accepts the operation "${operation}"`);
    for (const key of Object.keys(spec.operations[operation].fields ?? {})) {
      assert.ok(defaults[key], `"${operation}" fields "${key}": defaults.${key}`);
    }
  }
  assert.equal(validate.call({}, "no-such-operation"), false, "the editor rejects an unknown operation");
  // A saved operation can be a key of Object.prototype: no validator may take it for a known operation or throw.
  for (const operation of ["toString", "constructor", "__proto__", "hasOwnProperty"]) {
    assert.equal(validate.call({}, operation), false, `the editor rejects the operation "${operation}"`);
    for (const [name, def] of Object.entries(defaults)) {
      for (const value of [undefined, "yes", true]) {
        assert.doesNotThrow(() => def.validate?.call({ operation }, value), `defaults.${name}.validate, ${operation}`);
      }
    }
  }
  checkCoreProperties(editor, spec);
  return { type, spec };
}

// The properties that core adds to every service node, with their defaults. A package written before them has none and
// still works (core uses the defaults). A package that has one must have all, so that a half update does not pass.
const CORE_DEFAULTS = {
  maxConcurrent: 10,
  queueLimit: 1000,
  inProp: "payload",
  outProp: "payload",
  credSource: "config",
  profile: "",
  allowOverride: false, // only for a service that has operations with fields
};
const SECRETS = ["accessKeyId", "secretAccessKey", "sessionToken"];

function checkCoreProperties({ def, html }, spec) {
  const { defaults } = def;
  for (const name of SECRETS) assert.equal(defaults[name], undefined, `${name} is a credential: not in defaults`);
  const hasFields = Object.values(spec.operations).some((op) => op.fields);
  const names = Object.keys(CORE_DEFAULTS).filter((name) => hasFields || name !== "allowOverride");
  if (!names.some((name) => defaults[name])) return;
  for (const name of names) {
    assert.ok(defaults[name], `defaults.${name} (a package that has one core property has all of them)`);
    const numeric = name === "maxConcurrent" || name === "queueLimit"; // the editor stores a number as a string
    assert.strictEqual(
      numeric ? String(defaults[name].value) : defaults[name].value,
      numeric ? String(CORE_DEFAULTS[name]) : CORE_DEFAULTS[name],
      `defaults.${name}.value`,
    );
    assert.ok(html.includes(`id="node-input-${name}"`), `the template has id="node-input-${name}"`);
  }
  for (const name of SECRETS) {
    assert.ok(def.credentials?.[name], `credentials.${name}`);
    assert.ok(html.includes(`id="node-input-${name}"`), `the template has id="node-input-${name}"`);
  }
  assert.equal(def.credentials.secretAccessKey.type, "password");
  assert.equal(def.credentials.sessionToken.type, "password");
}

module.exports = { loadEditorDef, checkService };
