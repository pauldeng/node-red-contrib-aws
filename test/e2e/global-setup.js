"use strict";
// One LocalStack for the whole run, started before the first browser test. A container that starts while a test
// runs adds a network interface, and Chromium then fails its requests in flight with net::ERR_NETWORK_CHANGED.
const { selectMode, startLocalStack } = require("../helpers/aws-target");

module.exports = async function globalSetup() {
  let mode;
  try {
    ({ mode } = selectMode(process.env));
  } catch {
    return undefined; // the spec that needs the target reports the reason
  }
  if (mode !== "local" || process.env.AWS_ENDPOINT_URL) return undefined;
  const ls = await startLocalStack(process.env.LOCALSTACK_AUTH_TOKEN);
  process.env.AWS_ENDPOINT_URL = ls.endpoint; // the workers get it; startTarget() then uses this container
  return ls.stop; // Playwright calls it as the global teardown
};
