# Changelog

## Unreleased

This package has the `aws3-config` node and the `registerService` function for service packages.

- Added the `aws3-config` configuration node. It stores the region. You can also set an endpoint.
- Added two credential modes: the default provider chain and access keys.
- Added `registerService` to register a service node. It checks the configuration and runs each operation with a time limit.
- Added `AwsNodeError`. When a message fails, a Catch node receives an error with a code in `msg.error.code`.
- When a service node stops, it cancels the messages that are not complete. Those messages do not go to a Catch node. The node disregards each message that reaches it after it stops.
- When Node-RED starts the configuration node again, the new node makes new clients. When the configuration node stops, it closes its clients. After that, a call to `client()` fails with `NO_CONFIG`.
- Added the editor template `templates/service-node.html` for authors of service packages. A service package lists the core package in `peerDependencies` only, not in `"node-red".dependencies`.
- Added `API_VERSION` (1) and the optional spec key `apiVersion`. If a service package needs a newer API than the core package has, `registerService` throws and tells the user to update the core package.
- `registerService` checks the spec before it registers the type. A spec that is not valid throws a `TypeError` that names the bad key. The per-node check for `command` and `run` is removed, because the spec check covers it.
- Added the test kit `@pauldeng/node-red-contrib-aws/test-kit` with `startNodeRed`, `isolatedEnv`, `loadEditorDef`, and `checkService`. The option `packageDir` of `startNodeRed` loads the package under test, also when it is not in `node_modules`.
- The editor template has one `OPERATIONS` table. It drives the validator, the options of the select, and the rows.
- A service package can use a caret range for the `@aws-sdk/client-*` packages. Another SDK version only costs install size.
- Added `normalize` and `parseNumber`. A service package can use them with `registerService` and `AwsNodeError`.
- Added the settings Max attempts (1 to 10, default 3) and Retry mode (`standard` or `adaptive`) to the configuration node. Every client of the node uses them, and so does the AssumeRole call. The node always sets them, so they replace `AWS_MAX_ATTEMPTS`, `AWS_RETRY_MODE`, the profile settings, and the default of the SDK for each service. Existing flows now get 3 attempts and the mode `standard`. To restore a higher value, set the field Max attempts.
- Added the credential mode `profile` with the field Profile. Added the optional fields Role ARN, External ID, and Session name. For every mode, the node then assumes the role with the credentials of the mode. The AssumeRole call uses the region and the endpoint of the configuration node.
- The fields Region, Endpoint, Profile, Role ARN, External ID, and Session name accept a value that is only `${NAME}`. Node-RED replaces it at deploy. A variable that is not set gives `INVALID_CONFIG`.
- Added the button Test connection to the dialog and the admin route `POST aws3-config/test`. It calls `GetCallerIdentity` with the values of the dialog. The package now depends on `@aws-sdk/client-sts`.
- The configuration node writes a debug log line when it creates or destroys a client. The line has the class name only.
- The configuration node checks the region, the endpoint, the credential mode, and the access keys at run time. A value that is not valid gives the error code `INVALID_CONFIG`.
- The endpoint must not contain a query or a fragment.
- `normalize` keeps a `__proto__` key as data. The key does not change the prototype of the output.
- Added the README. It has the install steps. After an install with the Palette Manager, restart Node-RED.
