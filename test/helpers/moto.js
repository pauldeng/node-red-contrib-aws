"use strict";
// moto server in Docker for DynamoDB, Secrets Manager, and STS. One container per test file.
// `node test/helpers/moto.js pull` pre-pulls the pinned image so no test deadline pays for it.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { randomUUID } = require("node:crypto");

const IMAGE = "motoserver/moto@sha256:344e076f31ad1f5ff1ec4492f741e7d42911d1c7a1ef9b1590f56c340b968513";
const run = promisify(execFile);

async function startMoto({ timeoutMs = 30_000 } = {}) {
  const name = `moto-test-${randomUUID().slice(0, 8)}`;
  // No --rm: a crashed container keeps its logs. Teardown is `stop --time 5`, then `rm -f -v`, once.
  let stopping;
  const stop = () =>
    (stopping ??= (async () => {
      try {
        await run("docker", ["stop", "--time", "5", name]);
      } finally {
        await run("docker", ["rm", "-f", "-v", name]);
      }
    })());
  try {
    await run("docker", ["run", "-d", "--name", name, "-p", "127.0.0.1:0:5000", IMAGE]);
  } catch (err) {
    try {
      await run("docker", ["rm", "-f", "-v", name]); // a failed `run` can leave a created container
    } catch {
      // no container to remove
    }
    throw err;
  }
  try {
    const { stdout } = await run("docker", ["port", name, "5000"]);
    const endpoint = `http://${stdout.trim().split("\n")[0]}`;
    const deadline = Date.now() + timeoutMs;
    let last;
    for (;;) {
      try {
        const res = await fetch(`${endpoint}/moto-api/`, { signal: AbortSignal.timeout(2000) });
        await res.body?.cancel();
        if (res.ok) break;
        last = new Error(`HTTP ${res.status}`);
      } catch (err) {
        last = err;
      }
      if (Date.now() > deadline) throw new Error(`moto not ready at ${endpoint}`, { cause: last });
      await delay(100); // allow-timer: process-boundary readiness poll; moto has no ready event
    }
    const reset = async () => {
      const res = await fetch(`${endpoint}/moto-api/reset`, { method: "POST" });
      await res.body?.cancel();
      if (!res.ok) throw new Error(`moto reset failed: ${res.status}`);
    };
    return { endpoint, reset, stop };
  } catch (err) {
    try {
      const { stdout, stderr } = await run("docker", ["logs", "--tail", "20", name]);
      console.error(`moto ${name} logs:\n${stdout}${stderr}`);
    } catch {
      // no logs to show
    }
    await stop();
    throw err;
  }
}

if (require.main === module && process.argv[2] === "pull") {
  const pulled = require("node:child_process").spawnSync("docker", ["pull", IMAGE], { stdio: "inherit" });
  process.exit(pulled.status ?? 1); // null status = docker did not start or died by signal
}
module.exports = { startMoto, IMAGE };
