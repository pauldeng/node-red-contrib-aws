"use strict";
const { types } = require("node:util");
const { isPlainObject } = require("./validate");

// Makes an SDK result safe for msg.payload: drops top-level $metadata, Uint8Array -> Buffer (no copy; cross-realm safe),
// Set -> array (elements converted too). Dates and other class instances stay as they are.
function normalize(value) {
  if (value !== null && typeof value === "object" && !Array.isArray(value) && "$metadata" in value) {
    const rest = { ...value };
    delete rest.$metadata;
    return convert(rest);
  }
  return convert(value);
}

function convert(value) {
  if (value === null || typeof value !== "object") return value;
  if (types.isUint8Array(value)) {
    return Buffer.isBuffer(value) ? value : Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  }
  if (types.isSet(value) || Array.isArray(value)) return Array.from(value, convert);
  if (!isPlainObject(value)) return value; // cross-realm safe (Function-node vm objects)
  const out = {};
  for (const [k, v] of Object.entries(value)) out[k] = convert(v);
  return out;
}

module.exports = { normalize };
