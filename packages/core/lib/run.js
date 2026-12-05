"use strict";
// registerService: runtime for every aws3-* service node.
const { types } = require("node:util");
const { once } = require("node:events");
const { AwsNodeError, isAwsNodeError, toAwsNodeError, ignoreRejection, whenAborted } = require("./errors");
const { normalize } = require("./convert");
const { parseNumber, isPlainObject, isUnset, resolveServiceSettings } = require("./validate");

// Timeout classification comes after an AwsNodeError (it keeps its own code) and before the generic rules.
const timedOut = (err, entry) =>
  entry.reason === "timeout" && !isAwsNodeError(err)
    ? new AwsNodeError("TIMEOUT", "Operation timed out", types.isNativeError(err) ? { cause: err } : undefined)
    : null;

const API_VERSION = 1;
const isFn = (v) => typeof v === "function";

// The debug line logs a code only when it has the shape of an error code. A code from an SDK error or a third-party
// run can carry text from a response. The code in msg.error.code is not changed.
const safeCode = (code) => (/^[A-Za-z0-9_.]{1,64}$/.test(code) ? code : "ERROR");
const isContainer = (v) =>
  !types.isProxy(v) && ((Array.isArray(v) && !types.isProxy(Object.getPrototypeOf(v))) || isPlainObject(v));
const isData = (d) => d !== undefined && "value" in d;

// The result is written into message data only. Each parent on the path is an own data property that holds a plain
// object or an array. A missing parent is created: [] when the next segment is an index (a number), else {}. The slot is an own writable data property, or it is new in an
// extensible parent that has no inherited value of that name (an array also needs a writable length for an index past
// the end; the length of an array is never a slot). Anything else is INVALID_INPUT.
// dry: only check, create nothing. A missing parent is checked as the new [] or {} that the write creates, so every later
// segment is checked too. The real write then cannot fail after it created a parent. The write is read back through
// the own data descriptor.
function assign(msg, parts, path, value, dry) {
  try {
    let obj = msg;
    for (const [i, key] of parts.entries()) {
      const last = i === parts.length - 1;
      const own = Object.getOwnPropertyDescriptor(obj, key);
      if (last && Array.isArray(obj) && key === "length") throw new Error();
      if (own) {
        if (!isData(own) || (last ? !own.writable : !isContainer(own.value))) throw new Error();
      } else {
        if (key in obj || !Object.isExtensible(obj)) throw new Error(); // an inherited value is not message data
        const index = (typeof key === "number" || /^(0|[1-9]\d*)$/.test(key)) && Number(key) < 2 ** 32 - 1;
        if (
          Array.isArray(obj) &&
          index &&
          key >= obj.length &&
          !Object.getOwnPropertyDescriptor(obj, "length").writable
        )
          throw new Error();
      }
      const fresh = () => (typeof parts[i + 1] === "number" ? [] : {});
      if (!last) obj = own ? own.value : dry ? fresh() : (obj[key] = fresh());
      else if (!dry) {
        obj[key] = value;
        const now = Object.getOwnPropertyDescriptor(obj, key);
        if (!isData(now) || !Object.is(now.value, value)) throw new Error();
      }
    }
  } catch {
    throw new AwsNodeError("INVALID_INPUT", `Cannot write the result to ${path}`);
  }
}

// A copy of the input at msg.<path>: a missing or null value is {}. It follows own data properties of plain objects
// and arrays only. A getter or setter on the path or in the input object is INVALID_INPUT (it is never called).
function readInput(msg, parts, path) {
  const name = path.startsWith("msg.") ? path : `msg.${path}`;
  let value = msg;
  for (const key of parts) {
    if (value === undefined || value === null) break;
    const own = isContainer(value) ? Object.getOwnPropertyDescriptor(value, key) : null;
    if (own === null || (own && !isData(own))) throw new AwsNodeError("INVALID_INPUT", `Cannot read ${name}`);
    value = own?.value;
  }
  value ??= {};
  if (!isPlainObject(value)) throw new AwsNodeError("INVALID_INPUT", `${name} must be an object`);
  const own = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(own).some((k) => !isData(own[k])))
    throw new AwsNodeError("INVALID_INPUT", `${name} must not have a getter or a setter`);
  return { ...value };
}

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
    let configNode, op, fields;
    let svc = { maxConcurrent: 10, queueLimit: 1000, inProp: "payload", outProp: "payload", allowOverride: false };
    let deadlineMs = 30_000;
    let lastStatusCode = null; // null = status cleared; node.status() only when the code changes

    // Startup never throws: an error is latched, shown at once, and fails every message.
    try {
      configNode = RED.nodes.getNode(config.aws);
      if (!configNode || configNode.type !== "aws3-config" || typeof configNode.client !== "function") {
        throw new AwsNodeError("NO_CONFIG", "No AWS config node (aws3-config) is selected");
      }
      if (configNode.configError) throw configNode.configError;
      if (typeof config.operation !== "string" || !Object.hasOwn(spec.operations, config.operation)) {
        throw new AwsNodeError("INVALID_CONFIG", "Unknown operation");
      }
      op = spec.operations[config.operation];
      for (const prop of Object.keys(op.fields ?? {})) {
        if (!isUnset(config[prop]) && typeof config[prop] !== "string")
          throw new AwsNodeError("INVALID_CONFIG", `${prop} must be a string`);
      }
      deadlineMs = parseNumber(config.timeout, { name: "timeout", min: 1, max: 900, def: 30 }) * 1000;
      svc = resolveServiceSettings(config, node.credentials, RED.util);
      const checked = op.validate?.(config);
      if (typeof checked?.then === "function") {
        ignoreRejection(checked);
        throw new AwsNodeError("INVALID_CONFIG", "validate must be synchronous");
      }
      fields = Object.freeze(
        Object.entries(op.fields ?? {})
          .filter(([prop]) => !isUnset(config[prop]))
          .map(([prop, key]) => [key, config[prop]]),
      );
    } catch (err) {
      // A copy with plain data: an error whose message is a getter cannot fail every later message.
      let message = "Invalid node configuration";
      try {
        if (isAwsNodeError(err)) message = String(err.message);
      } catch {
        // keep the static message
      }
      latched = new AwsNodeError(isAwsNodeError(err) ? err.code : "INVALID_CONFIG", message);
      node.status({ fill: "red", shape: "ring", text: latched.code });
      lastStatusCode = latched.code;
    }
    // Node-RED keeps the last status of a restarted node on the canvas until the node sets a new one.
    if (!latched) node.status({});

    // The status shows the code of the last failure. node.status() runs only when the code changes.

    // done() can throw when Node-RED cannot clone the message for a Catch or Complete node: log it and go on.
    const settle = (done, error) => {
      try {
        if (error) done(error);
        else done();
      } catch {
        node.error("The message could not be delivered.");
      }
    };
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
      if (full || queued() === 0) return; // a reject with queueLimit 0 queues nothing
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
        // before start: a job that sends back into the node at once can fill the queue again, and warns again
        if (full && queued() === 0) {
          full = false;
          node.warn("The queue is empty again.");
        }
        start(job);
      }
    };

    async function start(job) {
      const { msg, send, done, queuedAt } = job;
      active++;
      const startedAt = Date.now();
      let outcomeCode = "CLOSED"; // the message ended by a close
      const controller = new AbortController();
      const stopWaiting = new AbortController();
      const aborted = whenAborted(controller.signal, stopWaiting.signal);
      const entry = {
        reason: null,
        job,
        abort(reason) {
          if (this.reason) return;
          this.reason = reason;
          controller.abort(reason);
        },
      };
      inflight.add(entry);
      const timer = setTimeout(() => entry.abort("timeout"), deadlineMs); // starts when the message leaves the queue
      const isClosed = () => closing || entry.reason === "close";
      let deliver = () => done(); // runs after the slot is free, so a message sent back into the node sees a free slot
      try {
        // The work settles into a value so a losing run never rejects unhandled; the race bounds everything.
        const work = (async () => {
          try {
            const input = readInput(msg, svc.inParts, svc.inProp);
            for (const [key, value] of fields) {
              const given = Object.hasOwn(input, key) ? input[key] : undefined;
              if (given === undefined) input[key] = value;
              else if (given !== value && !svc.allowOverride) {
                throw new AwsNodeError("INVALID_INPUT", `${key} in the message is not the value of the node`);
              }
            }
            assign(msg, svc.outParts, svc.outProp, undefined, true); // no AWS call when the result cannot be written
            const client = configNode.client(spec, svc.own && { nodeId: node.id, ...svc.own });
            const signal = controller.signal;
            if (op.run) return { result: await op.run({ client, input, config, node, signal }) };
            return { result: normalize(await client.send(new op.command(input), { abortSignal: signal })) };
          } catch (error) {
            return { error };
          }
        })();
        const outcome = await Promise.race([work, aborted]);
        if (isClosed()) return;
        if (entry.reason) throw new Error(`aborted: ${entry.reason}`); // a result that came after the deadline
        if ("error" in outcome) throw outcome.error;
        assign(msg, svc.outParts, svc.outProp, outcome.result); // a run result is passed as-is
        outcomeCode = "OK";
        deliver = () => {
          try {
            send(msg);
            if (lastStatusCode !== null) {
              lastStatusCode = null;
              node.status({});
            }
          } catch (err) {
            const error = toAwsNodeError(err);
            outcomeCode = error.code;
            showError(error);
            return done(error);
          }
          done();
        };
      } catch (err) {
        if (isClosed()) return;
        const error = timedOut(err, entry) ?? toAwsNodeError(err);
        outcomeCode = error.code;
        deliver = () => {
          showError(error);
          done(error);
        };
      } finally {
        clearTimeout(timer);
        stopWaiting.abort();
        active--; // the slot is free before delivery; the entry stays in inflight until the message has ended
        pump();
        // pump() can start a job that begins a close: then this message ends like any other closed one
        if (closing) {
          outcomeCode = "CLOSED";
          deliver = () => done();
        }
        try {
          deliver();
        } catch {
          node.error("The message could not be delivered."); // as in settle(): never an unhandled rejection
        } finally {
          // after deliver, so the code is the one done() got (a throwing send changes it)
          node.debug(
            `${op ? config.operation : "invalid"} ${safeCode(outcomeCode)} ${Date.now() - startedAt} ms, queued ${startedAt - queuedAt} ms`,
          );
          inflight.delete(entry);
          markSettled(job);
        }
      }
    }

    // Each message has its own EventTarget, so the end of a message wakes only its own waiters.
    const markSettled = (job) => {
      job.settled = true;
      job.events.dispatchEvent(new Event("settled"));
    };
    const untilSettled = async (job) => {
      if (!job.settled) await once(job.events, "settled");
    };

    // The handler resolves when the message has ended (the tests await it; Node-RED disregards it).
    node.on("input", async (msg, send, done) => {
      // Node-RED removes input listeners only after the async close ends, so an input can arrive during close.
      if (closing) return settle(done);
      const job = { msg, send, done, queuedAt: Date.now(), events: new EventTarget(), settled: false };
      const reject = (error) => {
        node.debug(`${op ? config.operation : "invalid"} ${safeCode(error.code)} 0 ms, queued 0 ms`);
        showError(error);
        settle(done, error);
        markSettled(job);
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
      await untilSettled(job);
    });

    node.on("close", async (removed, done) => {
      closing = true;
      try {
        for (const job of queue.splice(head)) {
          settle(job.done); // dropped without Catch, like an in-flight message
          markSettled(job);
        }
        head = 0;
        for (const entry of inflight) entry.abort("close");
        for (const entry of [...inflight]) await untilSettled(entry.job); // settles at once: the race is aborted
      } finally {
        try {
          if (svc.own) configNode?.release?.(node.id); // destroy the client of a node with its own credentials
        } catch {
          node.warn("The AWS client could not be released.");
        } finally {
          done();
        }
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
