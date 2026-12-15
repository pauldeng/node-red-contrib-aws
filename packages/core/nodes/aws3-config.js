"use strict";
// aws3-config: region, endpoint and credentials; owns the SDK clients until close.
const { AwsNodeError, ignoreRejection } = require("../lib/errors");
const { resolveSettings } = require("../lib/validate");
const { clientConfig } = require("../lib/client-config");
const registerTestRoute = require("../lib/test-connection");

module.exports = function (RED) {
  function Aws3ConfigNode(config) {
    RED.nodes.createNode(this, config);
    const slot = () => ({ raw: new Map(), wrapped: new Map() }); // client class or wrapping node type -> client, node type -> wrapped client
    const shared = slot();
    const own = new Map(); // service node id -> slot, for a node with its own credentials
    let resolved, settings;
    let closing = false;
    const warn = (text) => this.warn(text);
    try {
      resolved = resolveSettings(config, this.credentials);
      settings = clientConfig(resolved, warn);
    } catch (err) {
      this.configError = err; // latched: service nodes read it at startup, client() throws it
    }

    // client(spec) is the shared client. client(spec, { nodeId, profile | credentials }) is the client of one service
    // node with its own credentials: the region, endpoint, retry settings and role still come from this node.
    this.client = (spec, mine) => {
      if (closing) throw new AwsNodeError("NO_CONFIG", "AWS config node is closed");
      if (this.configError) throw this.configError;
      if (mine && (typeof mine.nodeId !== "string" || mine.nodeId === "")) {
        throw new TypeError("client: nodeId must be a non-empty string");
      }
      const { raw, wrapped } = mine ? (own.get(mine.nodeId) ?? own.set(mine.nodeId, slot()).get(mine.nodeId)) : shared;
      // A wrapper can change its raw client (DynamoDBDocumentClient.from writes raw.config): one raw client per wrapping type.
      const key = spec.wrapClient ? spec.type : spec.client;
      if (!raw.has(key)) {
        const clientSettings = mine
          ? clientConfig({ ...resolved, profile: mine.profile, credentials: mine.credentials }, warn)
          : settings;
        raw.set(key, new spec.client(clientSettings));
        this.debug(`AWS client created: ${spec.client.name}`);
      }
      const client = raw.get(key);
      if (!spec.wrapClient) return client;
      if (!wrapped.has(spec.type)) {
        const w = spec.wrapClient(client);
        if (typeof w?.then === "function") {
          ignoreRejection(w);
          throw new AwsNodeError("INVALID_CONFIG", "wrapClient must be synchronous");
        }
        wrapped.set(spec.type, w);
      }
      return wrapped.get(spec.type);
    };

    const destroy = ({ raw, wrapped }) => {
      const clients = [...raw.values()];
      raw.clear();
      wrapped.clear();
      for (const client of clients) {
        try {
          client.destroy();
          this.debug(`AWS client destroyed: ${client.constructor.name}`);
        } catch {
          this.warn("AWS client destroy failed"); // one failure must not leak the others
        }
      }
    };
    // A service node calls this when it closes. It is safe after this node closed (own is empty then).
    this.release = (nodeId) => {
      const mine = own.get(nodeId);
      own.delete(nodeId);
      if (mine) destroy(mine);
    };

    this.on("close", () => {
      closing = true;
      for (const mine of [shared, ...own.values()]) destroy(mine);
      own.clear();
    });
  }
  registerTestRoute(RED);
  RED.nodes.registerType("aws3-config", Aws3ConfigNode, {
    credentials: {
      accessKeyId: { type: "text" },
      secretAccessKey: { type: "password" },
      sessionToken: { type: "password" },
    },
  });
};
