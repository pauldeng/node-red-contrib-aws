"use strict";
const { registerService, AwsNodeError, normalize } = require("@pauldeng/node-red-contrib-aws");
const sm = require("@aws-sdk/client-secrets-manager");

const secretId = { secretId: "SecretId" };

// output: absent/null/"" -> value (the default). parseJson: absent -> false, else only the booleans true and false.
// It matters only when the output is the value. Same rules as the editor validators.
function validateConfig(config) {
  const o = config.output;
  if (o !== undefined && o !== null && o !== "" && o !== "value" && o !== "response") {
    throw new AwsNodeError("INVALID_CONFIG", "output must be value or response");
  }
  const p = config.parseJson;
  if (o !== "response" && p !== undefined && typeof p !== "boolean") {
    throw new AwsNodeError("INVALID_CONFIG", "parseJson must be true or false");
  }
}

// A failure of an operation that reads or writes a secret value can hold secret text (for example the SDK parser
// quotes a malformed response body, or an endpoint echoes the request). Keep only the safe fields in a new error. Core then classifies it with its own rules (code, name, $metadata) and
// wraps it. A timeout or close needs no case here: core aborts first and classifies by the abort reason, so the
// error of the aborted call never wins the race (tested in test/runtime/secrets.test.js).
// The SDK can take the name and the request ID from the response: keep a string only when it is a short identifier.
const idOf = (v) => (typeof v === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(v) ? v : undefined);
function sanitize(err, operation) {
  const safe = new Error(`${operation} failed`);
  const name = idOf(err?.name);
  if (name) safe.name = name;
  const inner = err?.name === "AggregateError" && Array.isArray(err.errors) ? err.errors : [];
  for (let i = -1; i < inner.length; i++) {
    try {
      const code = (i < 0 ? err : inner[i])?.code; // one element at a time: a getter on a later slot is not read
      if (idOf(code)) {
        safe.code = code;
        break;
      }
    } catch {
      // skip a candidate whose getter throws
    }
  }
  if (err?.$metadata) {
    const { httpStatusCode, requestId } = err.$metadata;
    safe.$metadata = {
      httpStatusCode: Number.isInteger(httpStatusCode) ? httpStatusCode : undefined,
      requestId: idOf(requestId),
    };
  }
  return safe;
}

// The secret as a string (also ""), parsed when asked, else the binary as a Buffer.
// PARSE_ERROR messages are static and carry no cause: parser text can hold secret content.
function extractValue(out, parseJson) {
  if (out.SecretString !== undefined) {
    if (!parseJson) return out.SecretString;
    try {
      return JSON.parse(out.SecretString);
    } catch {
      throw new AwsNodeError("PARSE_ERROR", "The secret is not valid JSON");
    }
  }
  if (parseJson) throw new AwsNodeError("PARSE_ERROR", "A binary secret cannot be parsed as JSON");
  return Buffer.from(out.SecretBinary);
}

// A command whose input holds a secret value: same as { command }, but a failure is sanitized.
const sanitized =
  (Command, operation) =>
  async ({ client, input, signal }) => {
    try {
      return normalize(await client.send(new Command(input), { abortSignal: signal }));
    } catch (err) {
      throw sanitize(err, operation);
    }
  };

module.exports = function (RED) {
  registerService(RED, {
    type: "aws3-secrets-manager",
    apiVersion: 1,
    client: sm.SecretsManagerClient,
    operations: {
      getSecretValue: {
        fields: secretId,
        validate: validateConfig,
        run: async ({ client, input, config, signal }) => {
          let out;
          try {
            out = await client.send(new sm.GetSecretValueCommand(input), { abortSignal: signal });
          } catch (err) {
            throw sanitize(err, "GetSecretValue");
          }
          return config.output === "response" ? normalize(out) : extractValue(out, config.parseJson === true);
        },
      },
      createSecret: { run: sanitized(sm.CreateSecretCommand, "CreateSecret"), fields: { secretId: "Name" } },
      putSecretValue: { run: sanitized(sm.PutSecretValueCommand, "PutSecretValue"), fields: secretId },
      describeSecret: { command: sm.DescribeSecretCommand, fields: secretId },
      listSecrets: { command: sm.ListSecretsCommand },
      deleteSecret: { command: sm.DeleteSecretCommand, fields: secretId },
    },
  });
};
// For the unit tests only.
module.exports.extractValue = extractValue;
module.exports.validateConfig = validateConfig;
module.exports.sanitize = sanitize;
