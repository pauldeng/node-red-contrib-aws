"use strict";
// POST aws3-config/test: the "Test connection" button of the dialog. It validates the dialog values (also unsaved)
// with resolveSettings, calls sts:GetCallerIdentity with a temporary client, and returns a static message.
// The request body is never logged or echoed. The transport is encrypted only if Node-RED uses HTTPS.
const { STSClient, GetCallerIdentityCommand } = require("@aws-sdk/client-sts");
const { AwsNodeError, toAwsNodeError, whenAborted } = require("./errors");
const { clientConfig } = require("./client-config");
const { ENV_REF, isPlainObject, resolveSettings, substituteEnv } = require("./validate");

const MAX_BODY = 16 * 1024;
const TIMEOUT_MS = 10_000;
const MAX_RUNNING = 4; // tests in flight in total (each has its own SDK client)
const STRING_FIELDS = new Set([
  "id",
  "region",
  "endpoint",
  "credMode",
  "profile",
  "roleArn",
  "externalId",
  "sessionName",
]);
const SECRETS = ["accessKeyId", "secretAccessKey", "sessionToken"];
const PASSWORDS = ["secretAccessKey", "sessionToken"]; // the type "password" credentials: the editor sends __PWRD__
const BUSY_TOTAL = "Too many tests are running. Wait for one to finish."; // also code BUSY
// The only text that the response can carry, besides the static INVALID_CONFIG text of our own validation.
const MESSAGES = {
  BAD_REQUEST: "The request is not valid.",
  BAD_ORIGIN: "The request does not come from this editor.",
  BAD_CONTENT_TYPE: "The request must be JSON.",
  TOO_LARGE: "The request is too large.",
  BUSY: "A test of this configuration is already running.",
  TIMEOUT: "The test did not finish in 10 seconds.",
  InvalidClientTokenId: "AWS does not know the access key ID.",
  UnrecognizedClientException: "AWS does not know the access key ID.",
  SignatureDoesNotMatch: "The secret access key does not match the access key ID.",
  ExpiredToken: "The session token has expired.",
  ExpiredTokenException: "The session token has expired.",
  AccessDenied: "AWS denied the request. For a role, check the trust policy and the external ID.",
  CredentialsProviderError: "No credentials are available for this credential mode.",
  ECONNREFUSED: "The endpoint refused the connection.",
  ENOTFOUND: "The host name of the endpoint is not known.",
  AWS_ERROR: "The request failed.",
};

module.exports = function registerTestRoute(RED) {
  const running = new Set(); // config ids with a test in flight
  const send = (res, status, body) => res.set("Cache-Control", "no-store").status(status).json(body);
  const fail = (res, status, code, message = MESSAGES[code]) => send(res, status, { ok: false, code, message });

  // The dialog sends text credentials as they are and password credentials as __PWRD__ when they are unchanged.
  const validCredentials = (c) =>
    isPlainObject(c) &&
    Object.entries(c).every(
      ([k, v]) =>
        (SECRETS.includes(k) && typeof v === "string" && v.length <= 4096) ||
        (k.startsWith("has_") && SECRETS.includes(k.slice(4)) && typeof v === "boolean"),
    );
  const valid = (b) =>
    isPlainObject(b) &&
    typeof b.id === "string" &&
    b.id !== "" &&
    b.id.length <= 128 &&
    Object.entries(b).every(
      ([k, v]) =>
        (STRING_FIELDS.has(k) && typeof v === "string" && v.length <= 2048) ||
        (k === "maxAttempts" && (typeof v === "string" || typeof v === "number")) ||
        (k === "retryMode" && typeof v === "string" && v.length <= 32) ||
        (k === "credentials" && validCredentials(v)),
    );

  // An unchanged password (__PWRD__, or has_<name> true with no value) comes from the effective credentials of the
  // deployed aws3-config node with this id (the values that deploy uses). Read only.
  // A whole-value ${NAME} in a credential is resolved like a config field (Node-RED does it at deploy).
  function credentialsOf(body, deployed, lookup) {
    const sent = body.credentials ?? {};
    const stored = deployed?.credentials ?? {};
    const LABELS = {
      accessKeyId: "access key ID",
      secretAccessKey: "secret access key",
      sessionToken: "session token",
    };
    const val = (v, name) => {
      if (typeof v !== "string" || !ENV_REF.test(v)) return v;
      const r = lookup(v);
      if (typeof r !== "string" || r.trim() === "") {
        throw new AwsNodeError(
          "INVALID_CONFIG",
          `AWS config: ${LABELS[name]} refers to an environment variable that is empty or not set`,
        );
      }
      return r;
    };
    const out = { accessKeyId: val(sent.accessKeyId, "accessKeyId") };
    for (const name of PASSWORDS) {
      const unchanged = sent[name] === "__PWRD__" || ((sent[name] ?? "") === "" && sent[`has_${name}`] === true);
      out[name] = unchanged ? stored[name] : val(sent[name], name);
    }
    return out;
  }

  RED.httpAdmin.post(
    "/aws3-config/test",
    (req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    RED.auth.needsPermission("flows.write"),
    async (req, res) => {
      try {
        // The admin app has parsed the body already (json and urlencoded, up to apiMaxLength), so the limit is a
        // check on the declared length. A request without a length is refused.
        const origin = req.headers.origin;
        if (origin !== undefined && URL.parse(origin)?.host !== req.headers.host) return fail(res, 403, "BAD_ORIGIN");
        if (!req.is("application/json")) return fail(res, 415, "BAD_CONTENT_TYPE");
        // A compressed body is refused: the declared length would not be the size of the parsed body.
        const encoding = req.headers["content-encoding"];
        if (encoding !== undefined && encoding.toLowerCase() !== "identity") return fail(res, 415, "BAD_CONTENT_TYPE");
        const length = Number(req.headers["content-length"]);
        if (!(length >= 0)) return fail(res, 400, "BAD_REQUEST");
        if (length > MAX_BODY) return fail(res, 413, "TOO_LARGE");
        const body = req.body;
        if (!valid(body)) return fail(res, 400, "BAD_REQUEST");
        if (running.has(body.id)) return fail(res, 429, "BUSY");
        if (running.size >= MAX_RUNNING) return fail(res, 429, "BUSY", BUSY_TOTAL);
        running.add(body.id);
        try {
          return send(res, 200, await run(body));
        } finally {
          running.delete(body.id);
        }
      } catch {
        return fail(res, 500, "AWS_ERROR");
      }
    },
  );

  // Never throws: the result is the response body.
  async function run(body) {
    // ${VAR} resolves only through a deployed aws3-config node: Node-RED then applies envVarExcludes.
    const deployed = RED.nodes.getNode(body.id)?.type === "aws3-config" ? RED.nodes.getNode(body.id) : undefined;
    let settings;
    try {
      const lookup = (ref) => {
        if (!deployed) {
          throw new AwsNodeError(
            "INVALID_CONFIG",
            "AWS config: a field refers to an environment variable. Deploy the configuration node first",
          );
        }
        return RED.util.evaluateNodeProperty(ref, "env", deployed);
      };
      const config = substituteEnv(body, lookup);
      // Only the mode keys uses credentials. A stale ${NAME} in an unused key field must not fail the test.
      settings = resolveSettings(
        config,
        config.credMode === "keys" ? credentialsOf(body, deployed, lookup) : undefined,
      );
    } catch (err) {
      if (err instanceof AwsNodeError && err.code === "INVALID_CONFIG") {
        return { ok: false, code: err.code, message: err.message }; // static text of our own validation
      }
      return { ok: false, code: "AWS_ERROR", message: MESSAGES.AWS_ERROR };
    }
    let client;
    const controller = new AbortController();
    const stopWaiting = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      // An SDK warning goes to the log of the deployed config node, else to the Node-RED log.
      const warn = deployed ? (text) => deployed.warn(text) : (text) => RED.log.warn(`[aws3-config] ${text}`);
      client = new STSClient(clientConfig(settings, warn));
      const aborted = whenAborted(controller.signal, stopWaiting.signal); // armed just before the race observes it
      // The work settles into a value, so a late failure after the timeout is not an unhandled rejection.
      const work = (async () => {
        try {
          return { out: await client.send(new GetCallerIdentityCommand({}), { abortSignal: controller.signal }) };
        } catch (error) {
          return { error };
        }
      })();
      const { out, error } = await Promise.race([work, aborted]);
      if (error) throw error;
      const isIdentity = /^\d{12}$/.test(out.Account) && /^arn:[\w-]+:(iam|sts)::\d{12}:\S+$/.test(out.Arn);
      if (!isIdentity || out.Arn.split(":")[4] !== out.Account)
        return { ok: false, code: "AWS_ERROR", message: MESSAGES.AWS_ERROR };
      return { ok: true, account: out.Account, arn: out.Arn };
    } catch (err) {
      if (controller.signal.aborted) return { ok: false, code: "TIMEOUT", message: MESSAGES.TIMEOUT };
      const e = toAwsNodeError(err);
      const code = Object.hasOwn(MESSAGES, e.code) ? e.code : "AWS_ERROR";
      return { ok: false, code, message: MESSAGES[code] };
    } finally {
      clearTimeout(timer);
      stopWaiting.abort();
      client?.destroy();
    }
  }
};
