"use strict";
const { types } = require("node:util");

// Error with a stable code. Node-RED exposes err.code to Catch nodes as msg.error.code.
class AwsNodeError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "AwsNodeError";
    this.code = code;
  }
}

// Duck-typed so an error from another copy of this module (or another vm realm) is still recognized.
// It must be a real Error with a non-empty string code, so done(err) always gets a usable code.
// An error with a getter for name, code or message is "not ours" (false), never an exception.
const isAwsNodeError = (err) => {
  try {
    if (!types.isNativeError(err)) return false;
    // name and code are own data properties, as the constructor makes them; message is one too, or absent (no getter)
    const [name, code, message] = ["name", "code", "message"].map((k) => Object.getOwnPropertyDescriptor(err, k));
    if (!name || !("value" in name) || !code || !("value" in code) || (message && !("value" in message))) return false;
    return name.value === "AwsNodeError" && typeof code.value === "string" && code.value !== "";
  } catch {
    return false;
  }
};

const GENERIC = new Set(["Error", "TypeError", "AggregateError", "AwsNodeError"]);
const codeOf = (e) => (typeof e?.code === "string" && e.code !== "" ? e.code : undefined);

// Any failure -> AwsNodeError, because SDK v3 errors carry name/$metadata but no code, and Catch reads msg.error.code.
// Code order: existing string code (AggregateError: first inner code) -> name (with $metadata, or not generic) -> AWS_ERROR.
// It never throws: a getter that throws on the error gives a static AWS_ERROR, so done(err) is always called.
function toAwsNodeError(err) {
  try {
    return convert(err);
  } catch {
    return new AwsNodeError("AWS_ERROR", "Operation failed");
  }
}
function convert(err) {
  if (isAwsNodeError(err)) return err;
  if (!types.isNativeError(err)) return new AwsNodeError("AWS_ERROR", "Operation failed", { cause: err });
  let code =
    codeOf(err) ??
    (err.name === "AggregateError" && Array.isArray(err.errors) ? err.errors.map(codeOf).find(Boolean) : undefined);
  const name = typeof err.name === "string" && err.name !== "" ? err.name : undefined;
  if (!code && name && (err.$metadata || !GENERIC.has(name))) code = name;
  return new AwsNodeError(code || "AWS_ERROR", err.message || name || "Operation failed", { cause: err });
}

module.exports = { AwsNodeError, isAwsNodeError, toAwsNodeError };
