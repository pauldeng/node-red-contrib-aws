"use strict";
const { fromIni, fromNodeProviderChain, fromTemporaryCredentials } = require("@aws-sdk/credential-providers");

// Settings of resolveSettings -> SDK client config: the retry settings and one credential provider.
// The base credentials are the keys, the named profile (fromIni: no fallback to the host environment), or the default
// provider chain. A role wraps them.
// The AssumeRole call uses the region, the endpoint, and the retry settings of the configuration node.
// warn(text) receives the warnings of the credential providers, for example "Credential refresh failed: ...". The
// SDK text can name an endpoint, an account ID or an ARN (owner decision 2026-12-15). Only the providers get the
// logger: on a service client, a logger makes the SDK log middleware read and filter every request and response.
function clientConfig({ profile, role, credentials, ...settings }, warn) {
  const logger = { debug() {}, info() {}, error() {}, warn: (...parts) => warn(parts.map(String).join(" ")) };
  let provider = credentials ?? (profile ? fromIni({ profile, logger }) : fromNodeProviderChain({ logger }));
  if (role) {
    provider = fromTemporaryCredentials({
      masterCredentials: provider,
      params: role,
      logger,
      clientConfig: {
        region: settings.region,
        maxAttempts: settings.maxAttempts,
        retryMode: settings.retryMode,
        ...(settings.endpoint && { endpoint: settings.endpoint }),
      },
    });
  }
  return { ...settings, credentials: provider };
}

module.exports = { clientConfig };
