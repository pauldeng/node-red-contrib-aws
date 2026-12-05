"use strict";
// Test kit: part of the public API of @pauldeng/node-red-contrib-aws (subpath "./test-kit").
// Real Node-RED child with temporary storage and an OS-assigned port (no probe/bind race).
// Register comms waiters BEFORE deploy/inject; they see only later messages, never a replay of an earlier debug message
// or status (one status/# subscription, made at start). `debugLog` keeps every debug message; `statusLog` the last status.
// `packageDir`: the root of the package under test. Node-RED loads it through the nodesDir setting, with its icons and
// examples, although it is not in node_modules. Node-RED loads the core package from the node_modules of the project.
// `redJs` and `userDir` (a directory that the caller owns, with packages installed in it) are for a clean install. stop() keeps that userDir.
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { createInterface } = require("node:readline");
const { mkdtemp, rm, writeFile } = require("node:fs/promises");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");

// Tests never use host AWS credentials, never get the LocalStack token, and never wait on the EC2 metadata service. The caller adds its own AWS_* on top
// (for example `childEnv` of the test target). An opted-in AWS_PROFILE needs the host's profile files, so those keep their normal paths.
function isolatedEnv(extra = {}) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.startsWith("AWS_") && k !== "LOCALSTACK_AUTH_TOKEN"),
  );
  const files = extra.AWS_PROFILE
    ? Object.fromEntries(
        ["AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE"]
          .filter((k) => process.env[k])
          .map((k) => [k, process.env[k]]),
      )
    : { AWS_CONFIG_FILE: "/nonexistent/aws-config", AWS_SHARED_CREDENTIALS_FILE: "/nonexistent/aws-credentials" };
  return { ...env, AWS_EC2_METADATA_DISABLED: "true", ...files };
}

async function startNodeRed({
  settings = {},
  env = {},
  timeoutMs = 30_000,
  log = false,
  redJs = createRequire(path.join(process.cwd(), "package.json")).resolve("node-red/red.js"), // the caller's node-red, not a copy under core
  userDir: givenUserDir,
  packageDir,
} = {}) {
  const userDir = givenUserDir ?? (await mkdtemp(path.join(os.tmpdir(), "nr-test-")));
  const lines = [];
  const lineWaiters = new Set();
  const commsWaiters = new Set();
  let child, ws, stopping;
  const stop = () =>
    (stopping ??= (async () => {
      ws?.close();
      for (const w of [...lineWaiters, ...commsWaiters]) w.reject(new Error("Node-RED stopped"));
      if (child && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, "exit", { signal: AbortSignal.timeout(10_000) });
        child.kill("SIGTERM");
        try {
          await exited;
        } catch (err) {
          if (err.name !== "AbortError") throw err;
          const killed = once(child, "exit", { signal: AbortSignal.timeout(5_000) });
          child.kill("SIGKILL");
          await killed;
        }
      }
      if (!givenUserDir) await rm(userDir, { recursive: true, force: true });
    })());

  // Each waiter has its own EventTarget; its "settled" event carries { value } or { error }. The timeout is the deadline.
  const wait = async (set, match, ms, description) => {
    const events = new EventTarget();
    const settle = (detail) => events.dispatchEvent(new CustomEvent("settled", { detail }));
    const waiter = { match, resolve: (value) => settle({ value }), reject: (error) => settle({ error }) };
    set.add(waiter);
    try {
      const [{ detail }] = await once(events, "settled", { signal: AbortSignal.timeout(ms) });
      if (detail.error) throw detail.error;
      return detail.value;
    } catch (err) {
      if (err.name !== "AbortError") throw err;
      throw new Error(`timed out waiting for ${description}; last logs:\n${lines.slice(-10).join("\n")}`, {
        cause: err,
      });
    } finally {
      set.delete(waiter);
    }
  };
  const waitForLog = async (re, { ms = timeoutMs, after = 0 } = {}) => {
    const hit = lines.slice(after).find((l) => re.test(l));
    if (hit) return hit;
    return wait(lineWaiters, (line) => re.test(line), ms, String(re));
  };

  try {
    const settingsFile = path.join(userDir, "settings.js");
    await writeFile(
      settingsFile,
      `module.exports = ${JSON.stringify({
        uiPort: 0,
        uiHost: "127.0.0.1",
        userDir,
        flowFile: "flows.json",
        credentialSecret: "test-secret",
        editorTheme: { tours: false, projects: { enabled: false } },
        telemetry: { enabled: false },
        ...(packageDir && { nodesDir: path.resolve(packageDir) }),
        logging: { console: { level: "info", metrics: false, audit: false } },
        ...settings,
      })};\n`,
    );
    child = spawn(process.execPath, [redJs, "-u", userDir, "-s", settingsFile], {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...isolatedEnv(env), NODE_ENV: "test", ...env },
    });
    child.on("error", (err) => {
      for (const w of lineWaiters) w.reject(err);
    });
    // Fallback for a worker that dies before stop() runs: do not leave Node-RED behind.
    const killOnExit = () => child.kill("SIGKILL");
    process.once("exit", killOnExit);
    child.on("exit", () => {
      process.off("exit", killOnExit);
      for (const w of [...lineWaiters, ...commsWaiters])
        w.reject(new Error(`Node-RED exited; ${lines.slice(-10).join("\n")}`));
    });
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on("line", (line) => {
        lines.push(line);
        if (log) console.log(`[node-red] ${line}`);
        for (const w of lineWaiters) if (w.match(line)) w.resolve(line);
      });
    }
    const listening = await waitForLog(/Server now running at http/);
    const base = new URL(listening.match(/https?:\/\/\S+/)[0]).origin;
    const port = Number(new URL(base).port);
    await waitForLog(/Started flows/);

    const api = async (method, route, body, headers = {}) => {
      const res = await fetch(base + route, {
        method,
        headers: { "content-type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`${method} ${route} -> ${res.status} ${await res.text()}`);
      return res.headers.get("content-type")?.includes("json") ? res.json() : res.text();
    };
    const deploy = async (flows, type = "full") => {
      const after = lines.length;
      await api("POST", "/flows", flows, { "Node-RED-Deployment-Type": type });
      // "full" logs "Started flows"; "flows"/"nodes" deploys log "Started modified flows|nodes".
      await waitForLog(/Started (flows|modified flows|modified nodes)/, { after });
    };
    const inject = (id) => api("POST", `/inject/${id}`);
    const decode = (d) => {
      if (!/^(Object|array|error)/.test(d.format ?? "") || typeof d.msg !== "string") return d;
      try {
        return { ...d, msg: JSON.parse(d.msg) };
      } catch {
        return d; // truncated by debugMaxLength: keep the text
      }
    };
    ws = new WebSocket(`ws://127.0.0.1:${port}/comms`);
    await once(ws, "open", { signal: AbortSignal.timeout(timeoutMs) });
    const debugLog = []; // every debug message since start, decoded: to assert that nothing arrived before a marker
    const statusLog = new Map(); // node id -> last status published since start (clear() it to start a new window)
    ws.addEventListener("message", (ev) => {
      for (const { topic, data } of JSON.parse(ev.data)) {
        if (topic === "debug") debugLog.push(decode(data));
        if (topic.startsWith("status/")) statusLog.set(topic.slice(7), data); // the last status of each node
        for (const w of commsWaiters) if (w.match(topic, data)) w.resolve(data);
      }
    });
    const subscribed = new Set();
    const subscribe = (topic) => {
      if (!subscribed.has(topic)) {
        subscribed.add(topic);
        ws.send(JSON.stringify({ subscribe: topic }));
      }
    };
    // No subscribe: Node-RED sends every topic to every client, and a subscribe only replays retained messages (an old
    // status would then look like a new one).
    const waitForDebug = async (predicate = () => true, ms = timeoutMs) =>
      decode(
        await wait(commsWaiters, (topic, data) => topic === "debug" && predicate(decode(data)), ms, "debug message"),
      );
    // No per-id subscribe: Node-RED replays the retained status on subscribe, so a waiter would see the previous one.
    const waitForStatus = (id, predicate = () => true, ms = timeoutMs) =>
      wait(commsWaiters, (topic, data) => topic === `status/${id}` && predicate(data), ms, `status of ${id}`);
    return {
      port,
      base,
      userDir,
      child,
      lines,
      api,
      deploy,
      inject,
      waitForLog,
      waitForDebug,
      waitForStatus,
      debugLog,
      statusLog,
      subscribe,
      stop,
    };
  } catch (err) {
    await stop();
    throw err;
  }
}
module.exports = { startNodeRed, isolatedEnv };
