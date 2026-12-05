"use strict";
const { types } = require("node:util");
const { isPlainObject } = require("./validate");

// Makes an SDK result safe for msg.payload: drops top-level $metadata, Uint8Array -> Buffer (no copy; cross-realm safe),
// Set -> array (elements converted too). Dates and other class instances stay as they are.
function normalize(value) {
  if (value !== null && typeof value === "object" && !Array.isArray(value) && "$metadata" in value) {
    return Object.fromEntries(Object.entries(value).flatMap(([k, v]) => (k === "$metadata" ? [] : [[k, convert(v)]])));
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
  // fromEntries defines own properties: a "__proto__" key stays data and never sets the prototype.
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, convert(v)]));
}

module.exports = { normalize };
