"use strict";
const { fromIni, fromNodeProviderChain, fromTemporaryCredentials } = require("@aws-sdk/credential-providers");

// Settings of resolveSettings -> SDK client config: the retry settings and one credential provider.
// The base credentials are the keys, the named profile (fromIni: no fallback to the host environment), or the default
// provider chain. A role wraps them.
// The AssumeRole call uses the region, the endpoint, and the retry settings of the configuration node.
function clientConfig({ profile, role, credentials, ...settings }) {
  let provider = credentials ?? (profile ? fromIni({ profile }) : fromNodeProviderChain());
  if (role) {
    provider = fromTemporaryCredentials({
      masterCredentials: provider,
      params: role,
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
