"use strict";
const { types } = require("node:util");
const { once } = require("node:events");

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
const codeOf = (e) => {
  const code = e?.code;
  return typeof code === "string" && code !== "" ? code : undefined;
};
// The first inner code of an AggregateError. Each candidate is read once; one whose getter throws is skipped.
const firstCode = (errors) => {
  for (const e of errors) {
    try {
      const code = codeOf(e);
      if (code) return code;
    } catch {
      // skip this candidate
    }
  }
  return undefined;
};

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
  let code = codeOf(err);
  if (!code && err.name === "AggregateError") {
    const errors = err.errors;
    if (Array.isArray(errors)) code = firstCode(errors);
  }
  const name = typeof err.name === "string" && err.name !== "" ? err.name : undefined;
  if (!code && name && (err.$metadata || !GENERIC.has(name))) code = name;
  return new AwsNodeError(code || "AWS_ERROR", err.message || name || "Operation failed", { cause: err });
}

// For a hook that must be synchronous but returned a promise: wait for it and drop its rejection, so the rejection is
// never unhandled. Called without await; the returned promise never rejects.
async function ignoreRejection(promise) {
  try {
    await promise;
  } catch {
    // the hook already failed the node with INVALID_CONFIG
  }
}

// Rejects when the signal aborts: the loser of a race against work that may disregard the signal. Abort `stop` when
// the race is over, so the listener on `signal` goes away also when the caller keeps the signal.
async function whenAborted(signal, stop) {
  await once(signal, "abort", { signal: stop });
  throw new Error(`aborted: ${signal.reason}`);
}

module.exports = { AwsNodeError, isAwsNodeError, toAwsNodeError, ignoreRejection, whenAborted };
