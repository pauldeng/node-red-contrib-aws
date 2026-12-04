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

// aws3-config properties (config) + Node-RED credentials -> { region, endpoint?, credentials? }.
// No credentials key means the default provider chain. Messages are static: never the endpoint or a credential.
function resolveSettings(config, creds) {
  const invalid = (message) => new AwsNodeError("INVALID_CONFIG", `AWS config: ${message}`);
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

  const mode =
    config.credMode === undefined || config.credMode === null || config.credMode === "" ? "chain" : config.credMode;
  if (mode === "keys") {
    if (!nonEmpty(creds?.accessKeyId) || !nonEmpty(creds?.secretAccessKey)) {
      throw invalid("access key ID and secret access key are required");
    }
    settings.credentials = { accessKeyId: creds.accessKeyId.trim(), secretAccessKey: creds.secretAccessKey.trim() };
    if (nonEmpty(creds.sessionToken)) settings.credentials.sessionToken = creds.sessionToken.trim();
  } else if (mode !== "chain") {
    throw invalid("credMode must be chain or keys");
  }
  return settings;
}

module.exports = { parseNumber, resolveSettings, isPlainObject };
