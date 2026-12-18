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

// Node-RED takes a node without x and y for a config node. deploy() gives each flow node (a node with wires) that has no
// position one, as the Node-RED guide lays out flows: each path from a start node on its own row, left to right, one
// column per step, and the paths of Catch, Status and Complete nodes below the others, after an empty row. Rows are
// 60 px apart (more for a node with many outputs) on the 20 px grid. Columns are 240 px apart by their centres: only the editor knows the width of a label,
// so the left edges of a column can differ. A node with a position keeps it; the placed nodes go below them. A node
// that more paths reach stays on the row of the first one.
const ERROR_STARTS = new Set(["catch", "status", "complete"]);
function layOut(flows) {
  const placed = new Map(); // id -> { x, y }
  const tabs = new Map(); // z -> the flow nodes without a position
  const bottom = new Map(); // z -> the lowest y of a node that has a position
  for (const n of flows) {
    if (!n?.z || !Array.isArray(n.wires)) continue;
    if (n.x === undefined || n.y === undefined) tabs.set(n.z, [...(tabs.get(n.z) ?? []), n]);
    else bottom.set(n.z, Math.max(bottom.get(n.z) ?? 0, n.y));
  }
  for (const [z, nodes] of tabs) {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const next = (n) => n.wires.flat().flatMap((id) => (byId.has(id) ? [byId.get(id)] : []));
    const fed = new Set(nodes.flatMap(next));
    const column = new Map();
    const path = new Set(); // the nodes on the current path: a loop does not count
    const depth = (n) => {
      if (!column.has(n.id)) {
        path.add(n.id);
        const before = nodes.filter((m) => !path.has(m.id) && next(m).includes(n));
        column.set(n.id, Math.max(0, ...before.map((m) => depth(m) + 1)));
        path.delete(n.id);
      }
      return column.get(n.id);
    };
    // Start nodes that feed the same node take adjacent rows, in the order of that node in the flow: no wire crosses.
    const target = (n) => nodes.indexOf(next(n)[0] ?? n);
    const starts = nodes.filter((n) => !fed.has(n)).sort((a, b) => target(a) - target(b));
    const errorStarts = starts.filter((n) => ERROR_STARTS.has(n.type));
    const y0 = bottom.has(z) ? Math.ceil((bottom.get(z) + 120) / 20) * 20 : 40; // a gap below the placed nodes
    // A node is 15 px tall for each output (30 px at least): the rows keep a 30 px gap below the tallest one.
    const pitch = Math.max(60, Math.ceil((Math.max(...nodes.map((n) => n.wires.length * 15)) + 30) / 20) * 20);
    let row = -1;
    const visit = (n, r) => {
      placed.set(n.id, { x: 160 + 240 * depth(n), y: y0 + pitch * r });
      let first = true;
      for (const m of next(n)) {
        if (placed.has(m.id)) continue;
        visit(m, first ? r : ++row); // a branch gets the next free row
        first = false;
      }
    };
    for (const n of starts) if (!ERROR_STARTS.has(n.type)) visit(n, ++row);
    if (errorStarts.length) row++; // a gap row above the error paths
    for (const n of errorStarts) visit(n, ++row);
    for (const n of nodes) if (!placed.has(n.id)) visit(n, ++row); // a node that only a loop reaches
  }
  return flows.map((n) => (placed.has(n?.id) ? { ...n, ...placed.get(n.id) } : n));
}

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
      await api("POST", "/flows", layOut(flows), { "Node-RED-Deployment-Type": type });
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
