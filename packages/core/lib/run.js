"use strict";
// registerService: runtime for every aws3-* service node.
const { types } = require("node:util");
const { AwsNodeError, isAwsNodeError, toAwsNodeError } = require("./errors");
const { normalize } = require("./convert");
const { parseNumber, isPlainObject, resolveServiceSettings } = require("./validate");

// Timeout classification comes after an AwsNodeError (it keeps its own code) and before the generic rules.
const timedOut = (err, entry) =>
  entry.reason === "timeout" && !isAwsNodeError(err)
    ? new AwsNodeError("TIMEOUT", "Operation timed out", types.isNativeError(err) ? { cause: err } : undefined)
    : null;

const API_VERSION = 1;
const isFn = (v) => typeof v === "function";

// Author errors: thrown at registration (a TypeError that names the bad key), never latched on a node.
function checkSpec(spec) {
  const bad = (key, rule) => {
    throw new TypeError(`registerService: ${key} ${rule}`);
  };
  if (!isPlainObject(spec)) bad("spec", "must be an object");
  const { apiVersion, type, operations } = spec;
  if (apiVersion !== undefined) {
    if (!Number.isInteger(apiVersion) || apiVersion < 1) bad("apiVersion", "must be an integer of 1 or more");
    if (apiVersion > API_VERSION) {
      bad(
        "apiVersion",
        `is ${apiVersion}, but this core package supports up to ${API_VERSION}: update the core package`,
      );
    }
  }
  if (typeof type !== "string" || type === "") bad("type", "must be a non-empty string");
  if (!isFn(spec.client)) bad("client", "must be a function (an AWS SDK client class)");
  if (spec.wrapClient !== undefined && !isFn(spec.wrapClient)) bad("wrapClient", "must be a function");
  if (!isPlainObject(operations) || Object.keys(operations).length === 0) {
    bad("operations", "must be an object with at least one operation");
  }
  for (const [name, op] of Object.entries(operations)) {
    const at = `operations.${name}`;
    if (!isPlainObject(op)) bad(at, "must be an object");
    if ((op.command === undefined) === (op.run === undefined) || !isFn(op.command ?? op.run))
      bad(at, "needs exactly one of command or run, and it must be a function");
    const { fields } = op;
    if (fields !== undefined) {
      if (!isPlainObject(fields) || Object.values(fields).some((v) => typeof v !== "string" || v === "")) {
        bad(`${at}.fields`, "must be an object of non-empty strings");
      }
    }
    if (op.validate !== undefined && !isFn(op.validate)) bad(`${at}.validate`, "must be a function");
  }
}

function registerService(RED, spec) {
  checkSpec(spec);
  function ServiceNode(config) {
    RED.nodes.createNode(this, config);
    const node = this;
    let latched = null;
    let configNode, op;
    let svc = { maxConcurrent: 10, queueLimit: 1000, inProp: "payload", outProp: "payload", allowOverride: false };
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
      deadlineMs = parseNumber(config.timeout, { name: "timeout", min: 1, max: 900, def: 30 }) * 1000;
      svc = resolveServiceSettings(config, node.credentials, RED.util);
      op.validate?.(config);
    } catch (err) {
      latched = isAwsNodeError(err) ? err : new AwsNodeError("INVALID_CONFIG", "Invalid node configuration");
      node.status({ fill: "red", shape: "ring", text: latched.code });
      lastStatusCode = latched.code;
    }
    // Node-RED keeps the last status of a restarted node on the canvas until the node sets a new one.
    if (!latched) node.status({});

    // The status shows the code of the last failure. node.status() runs only when the code changes.
    const showError = (error) => {
      if (error.code === lastStatusCode) return;
      lastStatusCode = error.code;
      node.status({ fill: "red", shape: "ring", text: error.code });
    };

    // One entry per in-flight message. abort() records why (first reason wins), cancels the SDK request through
    // the controller and rejects the race at once, so code that ignores the signal cannot hold the message.
    const inflight = new Set();
    // FIFO of the messages that wait for a free slot. A dequeue moves the head index (O(1)). The array is cleared when
    // it is empty. If the queue stays busy, the consumed front is cut off when it is half of the array (amortized
    // O(1)). So memory is O(queueLimit) and a consumed job is not kept.
    const queue = [];
    let head = 0;
    const queued = () => queue.length - head;
    let active = 0;
    let closing = false;
    let full = false; // true from the first full queue until the queue is empty again: warn on the change only

    const markFull = () => {
      if (full) return;
      full = true;
      node.warn("The queue is full. New messages fail with QUEUE_FULL.");
    };
    const pump = () => {
      while (!closing && active < svc.maxConcurrent && queued() > 0) {
        const job = queue[head];
        queue[head++] = undefined;
        if (head === queue.length) queue.length = head = 0;
        else if (head >= 1024 && head * 2 >= queue.length) {
          queue.splice(0, head);
          head = 0;
        }
        start(job);
      }
      if (full && !closing && queued() === 0) {
        full = false;
        node.warn("The queue is empty again.");
      }
    };

    async function start({ msg, send, done, queuedAt, settled }) {
      active++;
      const startedAt = Date.now();
      let outcomeCode = "CLOSED"; // the message ended by a close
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
      const timer = setTimeout(() => entry.abort("timeout"), deadlineMs); // starts when the message leaves the queue
      const isClosed = () => closing || entry.reason === "close";
      try {
        // The work settles into a value so a losing run never rejects unhandled; the race bounds everything.
        const work = (async () => {
          try {
            let payload;
            try {
              payload = RED.util.getMessageProperty(msg, svc.inProp); // throws if a parent property is missing
            } catch {
              payload = undefined; // an absent property
            }
            payload ??= {};
            if (!isPlainObject(payload))
              throw new AwsNodeError(
                "INVALID_INPUT",
                `${svc.inProp.startsWith("msg.") ? svc.inProp : `msg.${svc.inProp}`} must be an object`,
              );
            const input = { ...payload };
            for (const [prop, key] of Object.entries(op.fields ?? {})) {
              const value = config[prop];
              if (typeof value !== "string" || value === "") continue;
              const given = Object.hasOwn(input, key) ? input[key] : undefined;
              if (given === undefined) input[key] = value;
              else if (given !== value && !svc.allowOverride) {
                throw new AwsNodeError("INVALID_INPUT", `${key} in the message is not the value of the node`);
              }
            }
            const client = configNode.client(spec, svc.own && { nodeId: node.id, ...svc.own });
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
        // A run result is passed as-is. A write that fails (a scalar parent, a refused key) is an error, not a success.
        let written = false;
        try {
          written = RED.util.setMessageProperty(msg, svc.outProp, outcome.result, true);
        } catch {} // eslint-disable-line no-empty
        if (!written) throw new AwsNodeError("INVALID_INPUT", `Cannot write the result to ${svc.outProp}`);
        outcomeCode = "OK";
        if (lastStatusCode !== null) {
          lastStatusCode = null;
          node.status({});
        }
        send(msg);
        done();
      } catch (err) {
        if (isClosed()) return done();
        const error = timedOut(err, entry) ?? toAwsNodeError(err);
        outcomeCode = error.code;
        showError(error);
        done(error);
      } finally {
        clearTimeout(timer);
        inflight.delete(entry);
        finished.resolve();
        active--;
        node.debug(
          `${op ? config.operation : "invalid"} ${outcomeCode} ${Date.now() - startedAt} ms, queued ${startedAt - queuedAt} ms`,
        );
        settled.resolve();
        pump();
      }
    }

    node.on("input", (msg, send, done) => {
      // Node-RED removes input listeners only after the async close ends, so an input can arrive during close.
      if (closing) return done();
      const settled = Promise.withResolvers();
      const job = { msg, send, done, queuedAt: Date.now(), settled };
      const reject = (error) => {
        node.debug(`${op ? config.operation : "invalid"} ${error.code} 0 ms, queued 0 ms`);
        showError(error);
        done(error);
        settled.resolve();
      };
      if (latched)
        reject(new AwsNodeError(latched.code, latched.message)); // a bad node holds no slot
      else if (active < svc.maxConcurrent) start(job);
      else if (queued() < svc.queueLimit) {
        queue.push(job);
        if (queued() === svc.queueLimit) markFull();
      } else {
        markFull();
        reject(new AwsNodeError("QUEUE_FULL", "Too many messages are waiting"));
      }
      return settled.promise;
    });

    node.on("close", async (removed, done) => {
      closing = true;
      try {
        for (const job of queue.splice(head)) {
          job.done(); // dropped without Catch, like an in-flight message
          job.settled.resolve();
        }
        head = 0;
        for (const entry of inflight) entry.abort("close");
        await Promise.all([...inflight].map((entry) => entry.finished)); // settles at once: the race is aborted
      } finally {
        if (svc.own) configNode?.release?.(node.id); // destroy the client of a node with its own credentials
        done();
      }
    });
  }
  Object.defineProperty(ServiceNode, "spec", { value: spec }); // read by the test kit
  RED.nodes.registerType(spec.type, ServiceNode, {
    credentials: {
      accessKeyId: { type: "text" },
      secretAccessKey: { type: "password" },
      sessionToken: { type: "password" },
    },
  });
}

module.exports = { registerService, API_VERSION };
