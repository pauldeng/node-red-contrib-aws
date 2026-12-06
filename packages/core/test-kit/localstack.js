"use strict";
// LocalStack for runtime tests of a service package. Public: exported by the test kit.
// Needs Docker. The token goes to docker through the environment, never through argv or a log.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: delay } = require("node:timers/promises");
const { randomUUID } = require("node:crypto");

// The moving tag, not a digest. Each start logs the resolved digest and version for traceability.
const LOCALSTACK_IMAGE = "localstack/localstack:latest";
const IMAGE = LOCALSTACK_IMAGE;
const run = promisify(execFile);

// One line per start: the image digest and LocalStack version that ran. Never the token.
async function logVersion(container, endpoint, healthVersion) {
  let digest = "unknown digest";
  let version = healthVersion;
  try {
    const { stdout } = await run("docker", ["image", "inspect", "--format", "{{index .RepoDigests 0}}", IMAGE]);
    digest = stdout.trim();
    const res = await fetch(`${endpoint}/_localstack/info`, { signal: AbortSignal.timeout(2000) });
    version = (await res.json()).version ?? version;
  } catch {
    // diagnostics only
  }
  console.error(`LocalStack ${container}: ${digest} version ${version ?? "unknown"}`);
}

// Starts one LocalStack container on a free port of 127.0.0.1 and waits until each of `services` is available.
// Returns { container, endpoint, stop }. `endpoint` is http://127.0.0.1:<port> (an IP address, so S3 uses path-style
// requests). `stop()` removes the container; call it in `after`, also when a test fails.
// `signal` (optional) cancels the start: the readiness poll stops and the container is removed before this throws.
async function startLocalStack(token, { services = [], timeoutMs = 120_000, signal } = {}) {
  if (!token) throw new Error("startLocalStack needs the LocalStack auth token");
  // NODE_DEBUG=child_process makes Node log the environment of each child process, which holds the token.
  if (/child_process|\*/i.test(process.env.NODE_DEBUG ?? ""))
    throw new Error("startLocalStack refuses to run with NODE_DEBUG=child_process: it would log the token");
  if (!Array.isArray(services) || !services.every((s) => typeof s === "string" && /^[a-z0-9-]+$/.test(s)))
    throw new Error('services must be an array of LocalStack service names, for example ["s3"]');
  const container = `localstack-test-${randomUUID().slice(0, 8)}`;
  const redact = (s) => (token ? s.replaceAll(token, "***") : s);
  // No --rm: a crashed container keeps its logs. Teardown is `stop --time 5`, then `rm -f -v`, once.
  let stopping;
  const stop = () =>
    (stopping ??= (async () => {
      try {
        await run("docker", ["stop", "--time", "5", container]);
      } finally {
        await run("docker", ["rm", "-f", "-v", container]);
      }
    })());
  try {
    // `-e LOCALSTACK_AUTH_TOKEN` without a value: docker reads it from the env below, never from argv.
    // No signal here: killing the docker client between create and start can leave a container that nothing removes.
    await run(
      "docker",
      [
        "run",
        "-d",
        "--name",
        container,
        "-e",
        "LOCALSTACK_AUTH_TOKEN",
        ...(services.length ? ["-e", `SERVICES=${services.join(",")}`] : []),
        "-p",
        "127.0.0.1:0:4566",
        IMAGE,
      ],
      { env: { ...process.env, LOCALSTACK_AUTH_TOKEN: token } },
    );
  } catch (err) {
    try {
      await run("docker", ["rm", "-f", "-v", container]); // a failed `run` can leave a created container
    } catch {
      // no container to remove
    }
    // Redact the error itself before it becomes the cause: message, cmd, stdout and stderr can hold the token.
    for (const key of ["message", "cmd", "stdout", "stderr"])
      if (typeof err[key] === "string") err[key] = redact(err[key]);
    throw new Error(`docker run failed: ${err.stderr || err.message}`, { cause: err });
  }
  try {
    signal?.throwIfAborted(); // the container exists now: the catch below removes it
    const { stdout } = await run("docker", ["port", container, "4566"]);
    const endpoint = `http://${stdout.trim().split("\n")[0]}`;
    const deadline = Date.now() + timeoutMs;
    let last;
    for (;;) {
      try {
        const res = await fetch(`${endpoint}/_localstack/health`, {
          signal: AbortSignal.any([AbortSignal.timeout(2000), ...(signal ? [signal] : [])]),
        });
        const body = res.ok ? await res.json() : await res.body?.cancel();
        const up = (name) => ["available", "running"].includes(body?.services?.[name]);
        if (body && services.every(up)) {
          await logVersion(container, endpoint, body.version);
          signal?.throwIfAborted(); // an abort during logVersion: the catch below removes the container
          return { container, endpoint, stop };
        }
        last = new Error(body ? "services not available yet" : `HTTP ${res.status}`);
      } catch (err) {
        signal?.throwIfAborted();
        last = err;
      }
      if (Date.now() > deadline) throw new Error(`LocalStack not ready at ${endpoint}`, { cause: last });
      await delay(250, undefined, { signal }); // allow-timer: process-boundary readiness poll; LocalStack has no ready event
    }
  } catch (err) {
    if (!signal?.aborted) {
      try {
        const { stdout, stderr } = await run("docker", ["logs", "--tail", "50", container]);
        console.error(`LocalStack ${container} logs:\n${redact(stdout + stderr)}`);
      } catch {
        // no logs to show
      }
    }
    try {
      await stop();
    } catch {
      // report the start failure, not the cleanup failure
    }
    throw err;
  }
}

module.exports = { startLocalStack, LOCALSTACK_IMAGE };
