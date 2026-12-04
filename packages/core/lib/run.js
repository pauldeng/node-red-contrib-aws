"use strict";
// registerService: runtime for every aws3-* service node.
const { types } = require("node:util");
const { AwsNodeError, isAwsNodeError, toAwsNodeError } = require("./errors");
const { normalize } = require("./convert");
const { parseNumber, isPlainObject } = require("./validate");

// Timeout classification comes after an AwsNodeError (it keeps its own code) and before the generic rules.
const timedOut = (err, entry) =>
  entry.reason === "timeout" && !isAwsNodeError(err)
    ? new AwsNodeError("TIMEOUT", "Operation timed out", types.isNativeError(err) ? { cause: err } : undefined)
    : null;

function registerService(RED, spec) {
  function ServiceNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    let latched = null;
    let configNode, op;
    let deadlineMs = 30_000;
    let lastStatusCode = null; // null = status cleared; node.status() only when the code changes

    // Startup never throws: an error is latched, shown at once, and fails every message.
    try {
      configNode = RED.nodes.getNode(config.aws);
      if (!configNode || typeof configNode.client !== "function") {
        throw new AwsNodeError("NO_CONFIG", "No AWS config node (aws3-config) is selected");
      }
      if (configNode.configError) throw configNode.configError;
      if (typeof config.operation !== "string" || !Object.hasOwn(spec.operations, config.operation)) {
        throw new AwsNodeError("INVALID_CONFIG", "Unknown operation");
      }
      op = spec.operations[config.operation];
      // An operation is exactly one of { command } or { run }, and each is a function.
      if ((typeof op.command === "function") === (typeof op.run === "function")) {
        throw new AwsNodeError("INVALID_CONFIG", "Operation needs exactly one of command or run");
      }
      deadlineMs = parseNumber(config.timeout, { name: "timeout", min: 1, max: 900, def: 30 }) * 1000;
      op.validate?.(config);
    } catch (err) {
      latched = isAwsNodeError(err) ? err : new AwsNodeError("INVALID_CONFIG", "Invalid node configuration");
      node.status({ fill: "red", shape: "ring", text: latched.code });
      lastStatusCode = latched.code;
    }

    // One entry per in-flight message. abort() records why (first reason wins), cancels the SDK request through
    // the controller and rejects the race at once, so code that ignores the signal cannot hold the message.
    const inflight = new Set();
    let closing = false;

    node.on("input", async (msg, send, done) => {
      // Node-RED removes input listeners only after the async close ends, so an input can arrive during close.
      if (closing) return done();
      const controller = new AbortController();
      const aborted = Promise.withResolvers();
      const finished = Promise.withResolvers();
      const entry = {
        reason: null,
        finished: finished.promise,
        abort(reason) {
          if (this.reason) return;
          this.reason = reason;
          controller.abort(reason);
          aborted.reject(new Error(`aborted: ${reason}`));
        },
      };
      inflight.add(entry);
      const timer = setTimeout(() => entry.abort("timeout"), deadlineMs);
      const isClosed = () => closing || entry.reason === "close";
      try {
        // The work settles into a value so a losing run never rejects unhandled; the race bounds everything.
        const work = (async () => {
          try {
            if (latched) throw new AwsNodeError(latched.code, latched.message);
            const payload = msg.payload ?? {};
            if (!isPlainObject(payload)) throw new AwsNodeError("INVALID_INPUT", "msg.payload must be an object");
            const input = { ...payload };
            for (const [prop, key] of Object.entries(op.fields ?? {})) {
              const value = config[prop];
              if (input[key] === undefined && typeof value === "string" && value !== "") input[key] = value;
            }
            const client = configNode.client(spec);
            const signal = controller.signal;
            if (op.run) return { result: await op.run({ client, input, config, node, signal }) };
            return { result: normalize(await client.send(new op.command(input), { abortSignal: signal })) };
          } catch (error) {
            return { error };
          }
        })();
        const outcome = await Promise.race([work, aborted.promise]);
        if (isClosed()) return done();
        if ("error" in outcome) throw outcome.error;
        msg.payload = outcome.result; // a run result is passed as-is; command results are normalized above
        if (lastStatusCode !== null) {
          lastStatusCode = null;
          node.status({});
        }
        send(msg);
        done();
      } catch (err) {
        if (isClosed()) return done();
        const error = timedOut(err, entry) ?? toAwsNodeError(err);
        if (error.code !== lastStatusCode) {
          lastStatusCode = error.code;
          node.status({ fill: "red", shape: "ring", text: error.code });
        }
        done(error);
      } finally {
        clearTimeout(timer);
        inflight.delete(entry);
        finished.resolve();
      }
    });

    node.on("close", async (removed, done) => {
      closing = true;
      try {
        for (const entry of inflight) entry.abort("close");
        await Promise.all([...inflight].map((entry) => entry.finished)); // settles at once: the race is aborted
      } finally {
        done();
      }
    });
  }
  RED.nodes.registerType(spec.type, ServiceNode);
}

module.exports = { registerService };
