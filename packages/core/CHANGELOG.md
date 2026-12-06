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
- Added the command `node-red-aws-check`. It runs the package check, the editor contract check, and the async-style check on a service package. The template for service packages and its guide are now in `packages/example` of the repository. The package check fails when a service package has the core package in `dependencies` or not in `peerDependencies`, or when `engines.node` is not `>=24`.
- Added the test kit `@pauldeng/node-red-contrib-aws/test-kit` with `startNodeRed`, `isolatedEnv`, `loadEditorDef`, and `checkService`. The option `packageDir` of `startNodeRed` loads the package under test, also when it is not in `node_modules`.
- The editor template has one `OPERATIONS` table. It drives the validator, the options of the select, and the rows.
- A service package can use a caret range for the `@aws-sdk/client-*` packages. Another SDK version only costs install size.
- Added the test kit functions `selectMode`, `childEnv`, and `skipReason`, and the constant `SKIP_MESSAGE`. They choose the test target (LocalStack or real AWS), build the environment of the Node-RED child process, and skip a test with a reason.
- Added `normalize` and `parseNumber`. A service package can use them with `registerService` and `AwsNodeError`.
- Added the settings Max attempts (1 to 10, default 3) and Retry mode (`standard` or `adaptive`) to the configuration node. Every client of the node uses them, and so does the AssumeRole call. The node always sets them, so they replace `AWS_MAX_ATTEMPTS`, `AWS_RETRY_MODE`, the profile settings, and the default of the SDK for each service. Existing flows now get 3 attempts and the mode `standard`. To restore a higher value, set the field Max attempts.
- Added the credential mode `profile` with the field Profile. Added the optional fields Role ARN, External ID, and Session name. For every mode, the node then assumes the role with the credentials of the mode. The AssumeRole call uses the region and the endpoint of the configuration node.
- The fields Region, Endpoint, Profile, Role ARN, External ID, and Session name accept a value that is only `${NAME}`. Node-RED replaces it at deploy. A variable that is not set gives `INVALID_CONFIG`.
- Added the button Test connection to the dialog and the admin route `POST aws3-config/test`. It calls `GetCallerIdentity` with the values of the dialog. The package now depends on `@aws-sdk/client-sts`.
- The configuration node writes a debug log line when it creates or destroys a client. The line has the class name only.
- The configuration node checks the region, the endpoint, the credential mode, and the access keys at run time. A value that is not valid gives the error code `INVALID_CONFIG`.
- The endpoint must not contain a query or a fragment.
- `normalize` keeps a `__proto__` key as data. The key does not change the prototype of the output.
- Added the core properties of a service node: `maxConcurrent` (1 to 1000, default 10), `queueLimit` (0 to 100000, default 1000), `inProp` and `outProp` (default `payload`), `allowOverride` (default `false`), `credSource` (`config`, `profile`, or `keys`), and `profile`. Core registers the credentials `accessKeyId`, `secretAccessKey`, and `sessionToken` for every service type. A package that does not have them in its editor works with the defaults. `API_VERSION` stays 1.
- A node runs up to `maxConcurrent` messages at the same time. More messages wait in a FIFO queue. If the queue is full, the message fails with the new error code `QUEUE_FULL`. The time limit starts when a message leaves the queue. A close drops the queued messages without a Catch.
- Behavior change for existing flows: before, a node had no limit on the messages that run at the same time. Now a node runs at most 10 messages at the same time (the default of `maxConcurrent`) and holds at most 1000 more in the queue. A burst of more than 1010 messages fails with `QUEUE_FULL`. To get a higher limit, set `maxConcurrent` and `queueLimit`.
- The node reads the input from `msg[inProp]` and writes the result to `msg[outProp]`. A value that is not a `msg` property path gives `INVALID_CONFIG`. The node uses message data only. It follows own data properties of plain objects and arrays. A getter or a setter on the read path or in the input object gives `INVALID_INPUT`, and the node does not call it. The result goes to an own writable data property in a plain object or an array (the node creates a missing parent). Any other destination gives `INVALID_INPUT`. The node checks the destination before the AWS call. The write is an assignment: a result of `undefined` stays an own property, and an array index is not removed.
- A field of an operation (`fields`) that is set and is not a string gives `INVALID_CONFIG` at start. Before, a message could then choose the resource.
- The button Test connection reads the access keys only for the credential mode `keys`.
- Breaking change before 1.0: the resource lock. If the node has a value for a field of the operation (for example Table or Secret), and the message has another value for the same key (`TableName`, `SecretId`, `Name`), the message fails with `INVALID_INPUT`. Before, the value in the message won. To get the old behavior, turn on `allowOverride` in the node. The lock does not apply to the keys inside the input of the batch and transact operations.
- A service node can have its own credentials (`credSource` `profile` or `keys`). The `aws3-config` node makes a separate client for it with `client(spec, { nodeId, profile | credentials })`, and destroys it when the service node or the configuration node stops. The call `client(spec)` works as before. The region, the endpoint, the retry settings, and the role still come from the `aws3-config` node.
- The node writes one debug log line for each message that ends with a result or an error (operation, result code, time). A code that is not 1 to 64 letters, digits, `_`, or `.` shows as `ERROR`. A message that a close aborts while it runs has one line with the code `CLOSED`. A queued message that a close drops, and a message that arrives during a close, have no line. The node writes one warning when the queue becomes full and one when it is empty again.
- `checkService` of the test kit checks the new properties: if a package has one of them, it must have all of them, with the default values and the credentials rows.
- Added the README. It has the install steps. After an install with the Palette Manager, restart Node-RED.
- A service node that starts with a valid configuration clears its status. Before, the red status of an earlier error stayed on the canvas after a deploy that fixed the node, because Node-RED keeps the last status of a restarted node.
- Fixed: a result path with a missing parent and an inherited name (for example `payload.toString`) now gives `INVALID_INPUT` before the AWS call. Before, the call ran and the node then failed to write the result.
- Fixed: a missing parent before an index (for example `rows[0].item`) is now a new array, as `RED.util.setMessageProperty` makes it. Before, it was an object with the key `0`.
- Fixed: the `length` of an array as the result path (for example `rows.length`) now gives `INVALID_INPUT` before the AWS call.
- Fixed: the input check calls no getter (also not `Symbol.toStringTag`) and no proxy trap. A proxy, an object with a proxied prototype, or a module namespace as input or on a path gives `INVALID_INPUT`.
- Fixed: an error whose getters throw still ends the message once with `AWS_ERROR`. An `AwsNodeError` is trusted only when its name and code are own data properties. If `done()` itself throws, the node logs an error instead of an unhandled rejection.
- Fixed: a close that starts while a message is delivered stops its send. The message ends with `done()` only.
- The node clears the red status only after `send()` succeeds.
- The button Test connection refuses a compressed request body (`BAD_CONTENT_TYPE`).
- Fixed: a `validate` or `wrapClient` that returns a promise no longer causes an unhandled rejection, which can stop Node-RED. `validate` then latches `INVALID_CONFIG`, and `wrapClient` fails each message with `INVALID_CONFIG`. Both hooks must be synchronous.
- Fixed: a node type with `wrapClient` gets its own raw client. Before, two wrapping types shared one raw client, and a DynamoDB document client changed the marshalling options of the other.
- A service node accepts only a configuration node of the type `aws3-config` (`NO_CONFIG`).
- Close: a client that fails to destroy or release no longer stops the other clients or the close callback.
- An array key such as `"01"` is not an index: the rule for a fixed `length` applies only to canonical indices.
- Faster: the field mapping is prepared at start, `normalize` converts the response in one pass, and the first inner error code is found without reading the others.
- The test kit has `startLocalStack` and `LOCALSTACK_IMAGE`. A service package in another repository can run its runtime tests against LocalStack in Docker. It refuses to start with `NODE_DEBUG=child_process`, because Node would log the token.
- The test kit: `waitForStatus` waits only for a new status, not the status that Node-RED replays on subscribe. Waits use events.
- Fixed: a service node frees its concurrency slot before it sends the message on. A message that comes back into the node at once is no longer rejected. With `queueLimit` 0, a rejected message no longer logs a full queue and an empty queue.
- The test route answers `BUSY` with a different message when 4 tests are running in total.
