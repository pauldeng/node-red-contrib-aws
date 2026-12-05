"use strict";
// Editor checks for a service package: no browser, the editor script runs in a vm with a fake RED and $.
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { readFileSync } = require("node:fs");
const path = require("node:path");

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
    RED: { nodes: { registerType: (type, def) => (loaded = { type, def }) } },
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
  return { type, spec };
}

module.exports = { loadEditorDef, checkService };
