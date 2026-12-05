"use strict";
const { types } = require("node:util");
const { AwsNodeError } = require("./errors");

// Editor number inputs are saved as strings. undefined/null/"" -> def; a number or numeric string in range ->
// number; anything else -> INVALID_CONFIG. The message never contains the value.
function parseNumber(value, { name, min, max, integer = false, def }) {
  if (value === undefined || value === null || value === "") return def;
  let n = NaN;
  if (typeof value === "number") n = value;
  else if (typeof value === "string" && value.trim() !== "") n = Number(value.trim());
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) {
    throw new AwsNodeError(
      "INVALID_CONFIG",
      `${name} must be ${integer ? "an integer" : "a number"} from ${min} to ${max}`,
    );
  }
  return n;
}

// Cross-realm plain object: a Function-node object comes from a vm sandbox with its own Object.prototype.
// It calls no getter (no toString, so no Symbol.toStringTag) and no proxy trap.
function isPlainObject(v) {
  if (
    typeof v !== "object" ||
    v === null ||
    types.isProxy(v) ||
    types.isModuleNamespaceObject(v) ||
    types.isArgumentsObject(v) ||
    Array.isArray(v)
  )
    return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || (!types.isProxy(proto) && Object.getPrototypeOf(proto) === null);
}

const nonEmpty = (v) => typeof v === "string" && v.trim() !== "";

// A whole-value ${NAME}. Node-RED replaces it at deploy and leaves it as it is when the variable is not set.
// A value with spaces around it is not replaced, so no code trims before it matches.
const ENV_REF = /^\$\{[^}\s]+\}$/;
// Fields that accept ${NAME}, with the label of the static messages.
const ENV_FIELDS = {
  region: "region",
  endpoint: "endpoint",
  profile: "profile",
  roleArn: "role ARN",
  externalId: "external ID",
  sessionName: "session name",
};
// The formats that AWS documents for the AssumeRole parameters.
const ROLE_ARN = /^arn:aws[a-z-]*:iam::\d{12}:role\/\S+$/;
const EXTERNAL_ID = /^[\w+=,.@:/-]{2,1224}$/;
const SESSION_NAME = /^[\w+=,.@-]{2,64}$/;
const invalidConfig = (message) => new AwsNodeError("INVALID_CONFIG", `AWS config: ${message}`);

// The test request: replaces each whole-value ${NAME} with lookup(value) like Node-RED does at deploy.
// An empty result is the same as an unset variable. The messages never contain the value or the name.
function substituteEnv(config, lookup) {
  const out = { ...config };
  for (const [name, label] of Object.entries(ENV_FIELDS)) {
    if (typeof config[name] !== "string" || !ENV_REF.test(config[name])) continue;
    if (name === "profile" && config.credMode !== "profile") continue; // a hidden field of another mode
    out[name] = lookup(config[name]);
    if (typeof out[name] !== "string" || out[name].trim() === "") {
      throw invalidConfig(`${label} refers to an environment variable that is empty or not set`);
    }
  }
  return out;
}

// The own credentials of aws3-config (credMode) or of a service node (credSource): the mode profile or keys ->
// { profile } or { credentials }. Same rules and messages for both.
function resolveCredentials(mode, config, creds) {
  if (mode === "profile") {
    if (typeof config.profile === "string" && ENV_REF.test(config.profile.trim())) {
      throw invalidConfig("profile refers to an environment variable that is not set");
    }
    if (!nonEmpty(config.profile)) throw invalidConfig("profile is required");
    return { profile: config.profile.trim() };
  }
  if (!nonEmpty(creds?.accessKeyId) || !nonEmpty(creds?.secretAccessKey)) {
    throw invalidConfig("access key ID and secret access key are required");
  }
  for (const [k, label] of [
    ["accessKeyId", "access key ID"],
    ["secretAccessKey", "secret access key"],
    ["sessionToken", "session token"],
  ]) {
    if (typeof creds[k] === "string" && ENV_REF.test(creds[k].trim())) {
      throw invalidConfig(`${label} refers to an environment variable that is not set`);
    }
  }
  const credentials = { accessKeyId: creds.accessKeyId.trim(), secretAccessKey: creds.secretAccessKey.trim() };
  if (nonEmpty(creds.sessionToken)) credentials.sessionToken = creds.sessionToken.trim();
  return { credentials };
}

// aws3-config properties (config) + Node-RED credentials -> plain settings: { region, endpoint?, maxAttempts,
// retryMode, credentials? (keys), profile?, role? (AssumeRole parameters) }. Messages are static: never the endpoint,
// a profile, or a credential. clientConfig (lib/client-config.js) turns the settings into an SDK client config.
function resolveSettings(config, creds) {
  const invalid = invalidConfig;
  const mode =
    config.credMode === undefined || config.credMode === null || config.credMode === "" ? "chain" : config.credMode;
  for (const [name, label] of Object.entries(ENV_FIELDS)) {
    if (name === "profile") continue; // resolveCredentials checks it, only in the mode profile
    if (typeof config[name] === "string" && ENV_REF.test(config[name].trim())) {
      throw invalid(`${label} refers to an environment variable that is not set`);
    }
  }
  if (!nonEmpty(config.region)) throw invalid("region is required");
  const settings = { region: config.region.trim() };

  if (config.endpoint !== undefined && config.endpoint !== null && typeof config.endpoint !== "string") {
    throw invalid("endpoint is not a valid URL");
  }
  if (nonEmpty(config.endpoint)) {
    let url;
    try {
      url = new URL(config.endpoint.trim());
    } catch {
      throw invalid("endpoint is not a valid URL");
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") throw invalid("endpoint must be an http or https URL");
    if (url.username || url.password) throw invalid("endpoint must not contain a user name or password");
    if (/[?#]/.test(config.endpoint)) throw invalid("endpoint must not contain a query or a fragment");
    settings.endpoint = url.href;
  }

  settings.maxAttempts = parseNumber(config.maxAttempts, {
    name: "maxAttempts",
    min: 1,
    max: 10,
    integer: true,
    def: 3,
  });
  settings.retryMode =
    config.retryMode === undefined || config.retryMode === null || config.retryMode === ""
      ? "standard"
      : config.retryMode;
  if (settings.retryMode !== "standard" && settings.retryMode !== "adaptive") {
    throw invalid("retryMode must be standard or adaptive");
  }

  if (mode === "profile" || mode === "keys") Object.assign(settings, resolveCredentials(mode, config, creds));
  else if (mode !== "chain") throw invalid("credMode must be chain, profile, or keys");

  // The role is optional for every mode. The external ID and the session name are checked even without a role.
  const optional = (v, label, pattern) => {
    if (v === undefined || v === null || (typeof v === "string" && v.trim() === "")) return undefined;
    if (typeof v !== "string" || !pattern.test(v.trim())) throw invalid(`${label} is not valid`);
    return v.trim();
  };
  const RoleArn = optional(config.roleArn, "role ARN", ROLE_ARN);
  const ExternalId = optional(config.externalId, "external ID", EXTERNAL_ID);
  const RoleSessionName = optional(config.sessionName, "session name", SESSION_NAME);
  if (RoleArn)
    settings.role = { RoleArn, ...(ExternalId && { ExternalId }), ...(RoleSessionName && { RoleSessionName }) };
  return settings;
}

const isUnset = (v) => v === undefined || v === null || v === "";
const SOURCES = ["config", "profile", "keys"];

// The core properties of a service node (config) + its Node-RED credentials -> { maxConcurrent, queueLimit, inProp,
// outProp, inParts, outParts (the normalised path segments), allowOverride, own }. own is { profile } or { credentials } for credSource profile or keys, else undefined.
// util.normalisePropertyExpression checks a msg property path. Messages are static.
function resolveServiceSettings(config, creds, util) {
  const path = (name, v) => {
    if (isUnset(v)) return ["payload"];
    try {
      if (typeof v !== "string") throw new Error();
      const parts = util.normalisePropertyExpression(v.startsWith("msg.") ? v.slice(4) : v);
      if (parts.some((p) => Array.isArray(p) || ["__proto__", "constructor", "prototype"].includes(p)))
        throw new Error();
      return parts;
    } catch {
      throw new AwsNodeError("INVALID_CONFIG", `${name} must be a valid msg property path`);
    }
  };
  const allow = config.allowOverride;
  if (allow !== undefined && typeof allow !== "boolean") {
    throw new AwsNodeError("INVALID_CONFIG", "allowOverride must be true or false");
  }
  const source = isUnset(config.credSource) ? "config" : config.credSource;
  if (!SOURCES.includes(source))
    throw new AwsNodeError("INVALID_CONFIG", "credSource must be config, profile, or keys");
  return {
    maxConcurrent: parseNumber(config.maxConcurrent, {
      name: "maxConcurrent",
      min: 1,
      max: 1000,
      integer: true,
      def: 10,
    }),
    queueLimit: parseNumber(config.queueLimit, { name: "queueLimit", min: 0, max: 100000, integer: true, def: 1000 }),
    inProp: isUnset(config.inProp) ? "payload" : config.inProp,
    outProp: isUnset(config.outProp) ? "payload" : config.outProp,
    inParts: path("inProp", config.inProp),
    outParts: path("outProp", config.outProp),
    allowOverride: allow === true,
    own: source === "config" ? undefined : resolveCredentials(source, config, creds),
  };
}

module.exports = {
  parseNumber,
  resolveSettings,
  resolveServiceSettings,
  substituteEnv,
  isPlainObject,
  isUnset,
  ENV_REF,
};
