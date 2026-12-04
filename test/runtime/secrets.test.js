"use strict";
// aws3-secrets-manager through real Node-RED and moto: one deploy, one inject per step.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { EventEmitter, once } = require("node:events");
const { startNodeRed } = require("../helpers/node-red");
const { startMoto } = require("../helpers/moto");

const stack = new AsyncDisposableStack();
let nr, moto, stub;

const SENTINEL = "SENTINEL-hunter2-9f3a";

// A local Secrets Manager endpoint that answers GetSecretValue badly. The SecretId of the request picks the answer.
// Events: "hang" (request arrived, no answer is sent) and "closed" (the client closed that connection).
async function startStub() {
  const events = new EventEmitter();
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const id = JSON.parse(body).SecretId;
    if (id === "hang") {
      res.on("close", () => events.emit("closed"));
      events.emit("hang");
    } else if (id === "malformed") {
      res.writeHead(200, { "content-type": "application/x-amz-json-1.1" });
      res.end(`{"SecretString":"${SENTINEL}`);
    } else if (id === "errbody") {
      res.writeHead(400, { "content-type": "application/x-amz-json-1.1", "x-amzn-requestid": "req-stub-1" });
      res.end(JSON.stringify({ __type: "InvalidRequestException", message: `bad ${SENTINEL}` }));
    } else {
      res.writeHead(400, { "content-type": "text/html" });
      res.end(`<html>${SENTINEL}</html>`);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    events,
    url: `http://127.0.0.1:${server.address().port}`,
    stop: async () => {
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

// Each step is inject -> function (builds msg.payload) -> secrets node -> function (summary) -> debug "ok-<id>".
// A single Catch -> function (summary) -> debug "err" reports failures with the id of the failing node.
const steps = {
  create: ["createSecret", {}, `{ Name: "s/text", SecretString: "hello" }`],
  getValue: ["getSecretValue", {}, `{ SecretId: "s/text" }`],
  getResponse: ["getSecretValue", { output: "response" }, `{ SecretId: "s/text" }`],
  put: ["putSecretValue", {}, `{ SecretId: "s/text", SecretString: '{"a":1}' }`],
  getText: ["getSecretValue", {}, `{ SecretId: "s/text" }`],
  getParsed: ["getSecretValue", { parseJson: true }, `{ SecretId: "s/text" }`],
  createZero: ["createSecret", {}, `{ Name: "s/zero", SecretString: "0" }`],
  getZero: ["getSecretValue", { parseJson: true }, `{ SecretId: "s/zero" }`],
  createNull: ["createSecret", {}, `{ Name: "s/null", SecretString: "null" }`],
  getNull: ["getSecretValue", { parseJson: true }, `{ SecretId: "s/null" }`],
  createBin: ["createSecret", {}, `{ Name: "s/bin", SecretBinary: Buffer.from([1, 2, 3]) }`],
  getBin: ["getSecretValue", {}, `{ SecretId: "s/bin" }`],
  getBinResponse: ["getSecretValue", { output: "response" }, `{ SecretId: "s/bin" }`],
  getBinParsed: ["getSecretValue", { parseJson: true }, `{ SecretId: "s/bin" }`],
  createBad: ["createSecret", {}, `{ Name: "s/bad", SecretString: "{hunter2-not-json" }`],
  getBad: ["getSecretValue", { parseJson: true }, `{ SecretId: "s/bad" }`],
  describe: ["describeSecret", { secretId: "s/text" }, `{}`], // the node property fills SecretId
  list: ["listSecrets", {}, `{}`],
  delete: ["deleteSecret", {}, `{ SecretId: "s/text", ForceDeleteWithoutRecovery: true }`],
  getDeleted: ["getSecretValue", {}, `{ SecretId: "s/text" }`],
  badOutput: ["getSecretValue", { output: "bogus" }, `{ SecretId: "s/text" }`],
  // parseJson must be a boolean: the strings and null are INVALID_CONFIG. Absent, true and false work (above).
  parseTrueString: ["getSecretValue", { parseJson: "true" }, `{ SecretId: "s/text" }`],
  parseFalseString: ["getSecretValue", { parseJson: "false" }, `{ SecretId: "s/text" }`],
  parseNull: ["getSecretValue", { parseJson: null }, `{ SecretId: "s/text" }`],
  parseStringResponse: ["getSecretValue", { output: "response", parseJson: "true" }, `{ SecretId: "s/zero" }`],
  // GetSecretValue failures from the stub: no secret text may reach Catch.
  getZeroText: ["getSecretValue", {}, `{ SecretId: "s/zero" }`],
  malformed: ["getSecretValue", { aws: "cfg2" }, `{ SecretId: "malformed" }`],
  errBody: ["getSecretValue", { aws: "cfg2" }, `{ SecretId: "errbody" }`],
  errHtml: ["getSecretValue", { aws: "cfg2" }, `{ SecretId: "errhtml" }`],
  hangTimeout: ["getSecretValue", { aws: "cfg2", timeout: 1 }, `{ SecretId: "hang" }`],
  hangClose: ["getSecretValue", { aws: "cfg2" }, `{ SecretId: "hang" }`],
};

function buildFlow() {
  const flow = [
    { id: "tab1", type: "tab", label: "t" },
    { id: "cfg1", type: "aws3-config", region: "us-east-1", endpoint: moto.endpoint, credMode: "chain" },
    { id: "cfg2", type: "aws3-config", region: "us-east-1", endpoint: stub.url, credMode: "chain" },
    { id: "catch1", type: "catch", z: "tab1", scope: null, wires: [["errfn"]] },
    {
      id: "errfn",
      type: "function",
      z: "tab1",
      outputs: 1,
      // dump holds every own property (also non-enumerable ones such as stack and cause) of msg.error, recursively.
      func: `const dump = (e, seen) => { if (e === null || typeof e !== "object") return e; if (seen.has(e)) return "[circular]"; seen.add(e); const o = {}; for (const k of Object.getOwnPropertyNames(e)) o[k] = dump(e[k], seen); return o; };
msg.payload = { src: msg.error.source.id, code: msg.error.code, message: msg.error.message, hasCause: msg.error.cause !== undefined, causeName: msg.error.cause?.name, status: msg.error.cause?.$metadata?.httpStatusCode, requestId: msg.error.cause?.$metadata?.requestId, dump: JSON.stringify(dump(msg.error, new Set())) }; return msg;`,
      wires: [["err"]],
    },
    { id: "err", type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
  ];
  for (const [id, [operation, props, payload]] of Object.entries(steps)) {
    flow.push(
      { id: `inj-${id}`, type: "inject", z: "tab1", payload: "", payloadType: "date", wires: [[`src-${id}`]] },
      {
        id: `src-${id}`,
        type: "function",
        z: "tab1",
        outputs: 1,
        func: `msg.payload = ${payload}; return msg;`,
        wires: [[id]],
      },
      {
        id,
        type: "aws3-secrets-manager",
        z: "tab1",
        aws: "cfg1",
        operation,
        timeout: 30,
        ...props,
        wires: [[`sum-${id}`]],
      },
      {
        id: `sum-${id}`,
        type: "function",
        z: "tab1",
        outputs: 1,
        // Buffers are made visible as arrays; the payload itself is otherwise unchanged.
        func: "const p = msg.payload; msg.payload = { isBuffer: Buffer.isBuffer(p), value: Buffer.isBuffer(p) ? [...p] : p }; return msg;",
        wires: [[`ok-${id}`]],
      },
      { id: `ok-${id}`, type: "debug", z: "tab1", active: true, complete: "payload", wires: [] },
    );
  }
  return flow;
}

before(async () => {
  moto = await startMoto();
  stack.defer(moto.stop);
  stub = await startStub();
  stack.defer(stub.stop);
  nr = await startNodeRed({ env: { AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test" } });
  stack.defer(nr.stop);
  const latched = nr.waitForStatus("badOutput", (s) => s.text === "INVALID_CONFIG");
  await nr.deploy(buildFlow());
  assert.equal((await latched).fill, "red");
});
after(() => stack.disposeAsync());

// Returns { ok: payload } or { err: summary } for one step. The waiter exists before the inject.
async function step(id) {
  const seen = nr.waitForDebug((d) => d.id === `ok-${id}` || (d.id === "err" && d.msg.src === id));
  await nr.inject(`inj-${id}`);
  const d = await seen;
  return d.id === "err" ? { err: d.msg } : { ok: d.msg };
}

test("create, get (value, response, parsed JSON), put, describe, list, delete", async () => {
  assert.ok((await step("create")).ok.value.ARN);

  assert.deepEqual((await step("getValue")).ok, { isBuffer: false, value: "hello" });
  const full = (await step("getResponse")).ok.value;
  assert.equal(full.SecretString, "hello");
  assert.equal(full.Name, "s/text");
  assert.equal(full.$metadata, undefined);

  await step("put");
  assert.equal((await step("getText")).ok.value, '{"a":1}', "parseJson is off by default");
  assert.deepEqual((await step("getParsed")).ok.value, { a: 1 });

  assert.equal((await step("describe")).ok.value.Name, "s/text");
  assert.ok((await step("list")).ok.value.SecretList.some((s) => s.Name === "s/text"));

  await step("delete");
  const gone = (await step("getDeleted")).err;
  assert.equal(gone.code, "ResourceNotFoundException");
  assert.equal(gone.hasCause, true);
});

test("falsy JSON values survive parseJson", async () => {
  await step("createZero");
  assert.equal((await step("getZero")).ok.value, 0);
  await step("createNull");
  const { ok } = await step("getNull");
  assert.equal(ok.value, null);
});

test("binary secret is a Buffer in value and response output; parseJson on binary is PARSE_ERROR", async () => {
  await step("createBin");
  assert.deepEqual((await step("getBin")).ok, { isBuffer: true, value: [1, 2, 3] });
  // The Debug sidebar encodes a Buffer as { type, data, ... }; data proves the bytes.
  assert.deepEqual((await step("getBinResponse")).ok.value.SecretBinary.data, [1, 2, 3]);
  const e = (await step("getBinParsed")).err;
  assert.equal(e.code, "PARSE_ERROR");
  assert.equal(e.hasCause, false);
});

test("PARSE_ERROR for invalid JSON reaches Catch without the secret text", async () => {
  await step("createBad");
  const e = (await step("getBad")).err;
  assert.equal(e.code, "PARSE_ERROR");
  assert.equal(e.hasCause, false);
  assert.ok(!e.message.includes("hunter2"));
});

test("an invalid output option is latched at deploy and fails every message", async () => {
  const e = (await step("badOutput")).err;
  assert.equal(e.code, "INVALID_CONFIG");
  assert.equal(e.hasCause, false);
});

test("parseJson must be a boolean: the strings and null latch INVALID_CONFIG, absent works", async () => {
  for (const id of ["parseTrueString", "parseFalseString", "parseNull"]) {
    const e = (await step(id)).err;
    assert.equal(e.code, "INVALID_CONFIG", id);
    assert.equal(e.hasCause, false, id);
  }
  // With output response the option is not used, so its value does not matter.
  assert.equal((await step("parseStringResponse")).ok.value.SecretString, "0");
  // Absent parseJson (the steps without the property) returns the text, not the parsed value.
  assert.equal((await step("getZeroText")).ok.value, "0");
});

test("a GetSecretValue failure reaches Catch without the secret text, and keeps the safe fields", async () => {
  for (const id of ["malformed", "errBody", "errHtml"]) {
    const e = (await step(id)).err;
    assert.ok(!e.dump.includes(SENTINEL), `${id}: ${e.dump}`);
    assert.match(e.message, /GetSecretValue failed$/, id);
    assert.equal(e.hasCause, true, id);
    assert.notEqual(e.code, undefined, id);
  }
  const body = (await step("errBody")).err;
  assert.equal(body.code, "InvalidRequestException");
  assert.equal(body.causeName, "InvalidRequestException");
  assert.equal(body.status, 400);
  assert.equal(body.requestId, "req-stub-1");
});

test("a timeout is still TIMEOUT for getSecretValue", async () => {
  const hung = once(stub.events, "hang");
  const e = (await step("hangTimeout")).err;
  await hung;
  assert.equal(e.code, "TIMEOUT");
});

test("closing the node aborts a pending getSecretValue without Catch", async () => {
  const hung = once(stub.events, "hang");
  await nr.inject("inj-hangClose");
  await hung;
  const closed = once(stub.events, "closed");
  const noError = nr.waitForDebug((d) => d.id === "err" || d.id === "ok-hangClose", 4000);
  await nr.deploy(buildFlow()); // a full deploy closes the node
  await closed; // the SDK request was aborted
  // Bounded negative check (the waiter started before the deploy): nothing reaches Catch or the output.
  await assert.rejects(noError, /timed out waiting for debug message/);
});
