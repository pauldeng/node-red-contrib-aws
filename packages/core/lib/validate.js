"use strict";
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
function isPlainObject(v) {
  if (Object.prototype.toString.call(v) !== "[object Object]") return false;
  const proto = Object.getPrototypeOf(v);
  return proto === null || Object.getPrototypeOf(proto) === null;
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

// aws3-config properties (config) + Node-RED credentials -> plain settings: { region, endpoint?, maxAttempts,
// retryMode, credentials? (keys), profile?, role? (AssumeRole parameters) }. Messages are static: never the endpoint,
// a profile, or a credential. clientConfig (lib/client-config.js) turns the settings into an SDK client config.
function resolveSettings(config, creds) {
  const invalid = invalidConfig;
  const mode =
    config.credMode === undefined || config.credMode === null || config.credMode === "" ? "chain" : config.credMode;
  for (const [name, label] of Object.entries(ENV_FIELDS)) {
    if (name === "profile" && mode !== "profile") continue; // a hidden field of another mode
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

  if (mode === "profile") {
    if (!nonEmpty(config.profile)) throw invalid("profile is required");
    settings.profile = config.profile.trim();
  } else if (mode === "keys") {
    if (!nonEmpty(creds?.accessKeyId) || !nonEmpty(creds?.secretAccessKey)) {
      throw invalid("access key ID and secret access key are required");
    }
    settings.credentials = { accessKeyId: creds.accessKeyId.trim(), secretAccessKey: creds.secretAccessKey.trim() };
    if (nonEmpty(creds.sessionToken)) settings.credentials.sessionToken = creds.sessionToken.trim();
  } else if (mode !== "chain") {
    throw invalid("credMode must be chain, profile, or keys");
  }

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

module.exports = { parseNumber, resolveSettings, substituteEnv, isPlainObject, ENV_REF };
