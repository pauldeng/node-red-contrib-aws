"use strict";
// A fake RED for the unit tests of registerService: it records the handlers, status calls, debug lines, warnings and errors of
// every node that the constructor makes. Only for what a real Node-RED cannot produce on demand (race order, a client
// that never settles).
const { registerService } = require("@pauldeng/node-red-contrib-aws");

function setup(spec, configs = {}) {
  let Ctor;
  const RED = {
    util: require("@node-red/util").util,
    nodes: {
      createNode(node) {
        node.handlers = {};
        node.statuses = [];
        node.logs = [];
        node.warnings = [];
        node.debug = (m) => node.logs.push(m);
        node.warn = (m) => node.warnings.push(m);
        node.errors = [];
        node.error = (m) => node.errors.push(m);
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

module.exports = { setup };
