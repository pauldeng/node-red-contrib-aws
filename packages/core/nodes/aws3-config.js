"use strict";
// aws3-config: region, endpoint and credentials; owns the SDK clients until close.
const { fromNodeProviderChain } = require("@aws-sdk/credential-providers");
const { AwsNodeError } = require("../lib/errors");
const { resolveSettings } = require("../lib/validate");

module.exports = function (RED) {
  function Aws3ConfigNode(config) {
    RED.nodes.createNode(this, config);
    const raw = new Map(); // client class -> client
    const wrapped = new Map(); // node type -> wrapped client
    let settings;
    let closing = false;
    try {
      settings = resolveSettings(config, this.credentials);
      settings.credentials ??= fromNodeProviderChain();
    } catch (err) {
      this.configError = err; // latched: service nodes read it at startup, client() throws it
    }

    this.client = (spec) => {
      if (closing) throw new AwsNodeError("NO_CONFIG", "AWS config node is closed");
      if (this.configError) throw this.configError;
      if (!raw.has(spec.client)) raw.set(spec.client, new spec.client(settings));
      const client = raw.get(spec.client);
      if (!spec.wrapClient) return client;
      if (!wrapped.has(spec.type)) wrapped.set(spec.type, spec.wrapClient(client));
      return wrapped.get(spec.type);
    };

    this.on("close", () => {
      closing = true;
      const clients = [...raw.values()];
      raw.clear();
      wrapped.clear();
      for (const client of clients) {
        try {
          client.destroy();
        } catch (err) {
          this.warn(`AWS client destroy failed: ${err?.name ?? "Error"}`); // one failure must not leak the others
        }
      }
    });
  }
  RED.nodes.registerType("aws3-config", Aws3ConfigNode, {
    credentials: {
      accessKeyId: { type: "text" },
      secretAccessKey: { type: "password" },
      sessionToken: { type: "password" },
    },
  });
};
