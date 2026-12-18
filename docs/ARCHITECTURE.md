# Architecture

This document describes the design of the `@pauldeng/node-red-contrib-aws*` packages. It lists the decisions, the contracts, and the rules that the code cannot show. For the use of the nodes, read the [root README](../README.md).

## Decisions

### Core package and one package for each service

The project has one core package and one package for each AWS service:

- `@pauldeng/node-red-contrib-aws` has the `aws3-config` node and the public API.
- Each service package has one palette node with an operation select. The package depends on the core package and on the SDK client of its service.

A user installs only the services that they use. This keeps the install and the palette small. A service package from another repository uses the same core API. The DynamoDB, S3, and Secrets Manager packages use only this API.

All service packages share one configuration node. A user enters the region and the credentials one time.

### No generic node

The project has no node that calls any AWS command by name. A dynamic import of an SDK client is possible. These problems stop the design:

- Node-RED does not install a third-party client on demand. A separately installed client can add a second copy of `@aws-sdk/core` and `@smithy/*`.
- JSON values and SDK types do not match (`Date`, `Uint8Array`, streams, `Set`).
- Generic nodes of other projects have unclear input and no help for each operation.

A user can reach other services with a Function node, because the default `settings.js` template of Node-RED 5 sets `functionExternalModules` to `true`. A future release can add a generic node.

### No `"node-red".dependencies` field

A service package lists the core package in `peerDependencies` only. It does not use the `"node-red": { "dependencies": [...] }` field. Node-RED hides the editor part of a module that another module lists in this field. The user `package.json` must list the hidden module too. Npm installs a peer, so the user `package.json` does not list the core package. The `aws3-config` node then has no editor part. `npm run check` fails if a workspace package has this field.

### Other decisions

| Decision                                       | Reason                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| The type prefix is `aws3-`.                    | The official `node-red-node-aws` package registers the type `aws-config`.                   |
| The npm scope is `@pauldeng`.                  | It is the npm namespace of the owner.                                                       |
| The packages have the same version.            | One monorepo (npm workspaces) holds all packages.                                           |
| All packages use one `@aws-sdk/*` version.     | One copy of `@aws-sdk/core` and `@smithy/*` is in the install. The versions are exact pins. |
| The role is a field of `aws3-config`.          | It works for every credential mode, also for access keys. The SDK renews the credentials.   |
| A message cannot change credentials or region. | This is a security boundary.                                                                |
| LocalStack is the local test target.           | It runs DynamoDB, Secrets Manager, and S3. Real AWS is an opt-in test target.               |

## Package layout

```
package.json              Private root. Workspaces, development tools, scripts.
mise.toml                 The Node.js version for development.
packages/core/            @pauldeng/node-red-contrib-aws
  index.js                Public API.
  lib/run.js              registerService: the code that processes the input of every service node.
  lib/convert.js          normalize.
  lib/errors.js           AwsNodeError and the error classification.
  lib/validate.js         parseNumber and the checks of the configuration node and of the core properties of a service node.
  lib/client-config.js    The SDK client config: credential provider, role, retry settings.
  lib/test-connection.js  The admin route of the button Test connection.
  nodes/aws3-config.*     The configuration node (runtime and editor).
  templates/              The editor template for service package authors.
  test-kit/               The test kit for service package authors (subpath export ./test-kit) and the checker node-red-aws-check.
packages/dynamodb/        @pauldeng/node-red-contrib-aws-dynamodb (nodes/, examples/)
packages/secrets-manager/ @pauldeng/node-red-contrib-aws-secrets-manager (nodes/, examples/)
packages/s3/              @pauldeng/node-red-contrib-aws-s3 (nodes/, examples/)
packages/example/         The private template for a new service package, with its guide. It is not published.
scripts/                  The workspace check and the runtime test runner.
test/                     helpers, unit, runtime, e2e, release.
docs/                     This documentation.
```

Each package has a `files` list in `package.json`. The npm tarball has only the runtime files, the editor files, the README, the changelog, and the license. It also has the examples (the core package has `templates/` and `test-kit/`).

## Core public API

The public API is a contract. Third-party packages in other repositories depend on it. The type names (`aws3-*`), the saved fields, the message shapes, and the error codes are also public. Everything else in the core package is private. The [service package guide](../packages/example/GUIDE.md) describes the API for authors. The template [packages/example](../packages/example/README.md) is a working service package.

The core package exports five items and a test kit. The module is CommonJS.

- `registerService(RED, spec)`: registers a service node type. `spec` has `type`, `client`, an optional `wrapClient(raw)`, an optional `apiVersion`, and `operations`. `registerService` checks the spec first. It throws a `TypeError` that names the bad key, before it registers the type. This is an author error, so it is not a latched node error. The checks: `type` is a non-empty string. `client` and `wrapClient` are functions. `operations` is a non-empty plain object. Each operation has exactly one function of `command` and `run`. `fields` is a plain object of non-empty strings. `validate` is a function.
- `API_VERSION`: the integer version of this API (1). A spec can set `apiVersion`. If it is not an integer of 1 or more, or is more than `API_VERSION`, `registerService` throws. The message gives both numbers and tells the user to update the core package.
- `AwsNodeError(code, message, options)`: an error with a stable code. `options` goes to `Error`, for example `{ cause }`.
- `normalize(value)`: removes the top-level `$metadata`. It converts `Uint8Array` to `Buffer` (without a copy for a `Buffer`) and `Set` to an array. It converts the elements too. It keeps `Date`.
- `parseNumber(value, { name, min, max, integer, def })`: the number rule for editor values. The editor saves numbers as strings. A missing value, `null`, or `""` gives `def`. A number or a numeric string in the range gives a number. Any other value throws `INVALID_CONFIG`.
- `@pauldeng/node-red-contrib-aws/test-kit` (subpath export): `startNodeRed` (a real Node-RED child process for tests. It finds `node-red` in the project of the caller. `packageDir` loads the package under test), `isolatedEnv` (the environment of the child process, without the AWS variables of the host), `loadEditorDef(htmlFile)` (runs the editor script with a fake `RED`), `checkService({ nodeFile, htmlFile })` (checks that the editor and the runtime agree), `startLocalStack` and `LOCALSTACK_IMAGE` (LocalStack in Docker), and `selectMode`, `childEnv`, `skipReason`, and `SKIP_MESSAGE` (the test target: LocalStack, real AWS, or none). `registerService` sets a non-enumerable `spec` property on the registered constructor, and `checkService` reads it. The kit is public, like the rest of the API.

An operation has exactly one of `command` or `run`:

- `command`: the core package runs `client.send(new command(input), { abortSignal })` and applies `normalize`.
- `run({ client, input, config, node, signal })`: an async function. Its return value is the output property of the message (default `msg.payload`) as it is.

An operation can also have these keys:

- `fields`: maps a node property to an input key. A non-empty string in the node property is the resource lock (refer to "Resource lock"). If the input key is `undefined`, the core package fills it from the node property. Fields belong to one operation, so a hidden value never reaches another operation.
- `validate(config)`: runs one time in the node constructor for the selected operation. The node latches a thrown `AwsNodeError` like any start error. DynamoDB uses it for `allPages` and `maxPages`. Secrets Manager uses it for `output` and `parseJson`.

The core package never uses `instanceof` on an `@aws-sdk/*` or `@smithy/*` class. A service package with its own SDK copy still works.

The editor contract: the configuration node type is `aws3-config`. A service node has `defaults.aws = { type: "aws3-config", required: true }`. The core package reads the properties `aws`, `operation`, and `timeout`. It also reads the core properties `maxConcurrent`, `queueLimit`, `inProp`, `outProp`, `allowOverride`, `credSource`, and `profile`, and the credentials `accessKeyId`, `secretAccessKey`, and `sessionToken`. A package that does not have them in its editor works: the core package uses the defaults. The core package has no editor API. Authors copy `templates/service-node.html`. In each editor file, one `OPERATIONS` table (operation to the rows that it shows) drives the `operation` validator, the options of the select (built in `oneditprepare`), and the show and hide of the rows.

A service package lists the core package in `peerDependencies` with the range `^0.1.0`. Its `dependencies` list the `@aws-sdk/client-*` packages that it needs. The packages of this repository pin them to an exact version. A third-party package can use a caret range.

## The configuration node and client ownership

The `aws3-config` node has these saved fields:

- `region` (necessary).
- `endpoint` (optional).
- `credMode`: `chain` (the default), `profile`, or `keys`.
- `profile`: the profile name. It is necessary for the mode `profile`. The other modes ignore it.
- `roleArn`, `externalId`, `sessionName` (optional): for every mode, the node assumes the role with `fromTemporaryCredentials`. The base credentials are the master credentials. The STS client of this call uses the region and the endpoint of the node.
- `maxAttempts` (integer from 1 to 10, default 3) and `retryMode` (`standard`, the default, or `adaptive`). Every client gets them.

The credentials `accessKeyId`, `secretAccessKey`, and `sessionToken` are Node-RED credentials. They are not in the flow file.

Imported flows do not run the editor validators, so the runtime validates the fields. A field that is not valid gives `INVALID_CONFIG`:

- `region` must be a non-empty string.
- `credMode` must be `chain`, `profile`, or `keys`. A missing value means `chain`.
- `endpoint` must be empty or an http or https URL without a user name, a password, a query, or a fragment.
- The mode `profile` needs a non-empty `profile`.
- The mode `keys` needs a non-empty `accessKeyId` and `secretAccessKey`. The node omits an empty `sessionToken`.
- `roleArn`, `externalId`, and `sessionName` must be empty or match the AWS format. `externalId` and `sessionName` are checked also without a role.
- `maxAttempts` must be an integer from 1 to 10. `retryMode` must be `standard` or `adaptive`. A missing value means the default.

The error messages are static. They never contain the endpoint, a profile, or a credential.

`lib/validate.js` makes plain settings of the fields. `lib/client-config.js` makes the SDK client config of the settings. The deploy and the test request use the same two functions.

#### Environment variables

Node-RED 5 replaces a property that is only `${NAME}` before it calls the constructor of a node. The function is `mapEnvVarProperties` in `@node-red/runtime/lib/flows/util.js`. The code of this project does not substitute at deploy.

Node-RED also replaces a credential that is only `${NAME}`. It does this in `createNode` in `@node-red/runtime/lib/nodes/index.js`, when it attaches `node.credentials`. The test request does the same for the three credential fields of the dialog. See "Test connection".

- If the variable is not set, Node-RED leaves the text `${NAME}` in the property.
- If the variable is set and empty, the property is an empty string.
- The six fields `region`, `endpoint`, `profile`, `roleArn`, `externalId`, and `sessionName` accept the pattern `${NAME}` in the editor.
- At run time, a value that still looks like `${NAME}` gives `INVALID_CONFIG` ("refers to an environment variable that is not set").
- Text with spaces around `${NAME}` is not replaced, so the editor and the run time reject it.
- No documented API can show a variable that is set and empty. At deploy, for an optional field, an empty variable is the same as an empty field. The test request rejects it.

#### Test connection

The route `POST aws3-config/test` of `RED.httpAdmin` has the permission `flows.write`, because it can use stored credentials with an endpoint that the caller chooses. This is the power of a deploy. The editor calls it with `$.ajax` and a relative URL, so the bearer token and the origin of the editor apply.

- The request has only JSON. The server rejects these requests:
  - Another content type (415).
  - An `Origin` header that is not the host of the request (403).
  - A request without `Content-Length` (400).
  - A body larger than 16 kB, by the declared length (413).
  - A compressed body, with a `Content-Encoding` other than `identity` (415).
  - A field of the wrong type, or an unknown field (400).
- The admin app of Node-RED has parsed the body already (up to `apiMaxLength`), so the size check uses the declared length.
- The route of a node is in a sub-app that Node-RED mounts after the body parsers. A body that is not valid JSON, or larger than `apiMaxLength`, fails in the parser. The route cannot catch this. Node-RED then sends its own error page, as for every admin route. Outside production, the page can show a short part of the body to the sender.
- The server resolves each whole-value `${NAME}` in a field or in a credential (`accessKeyId`, `secretAccessKey`, `sessionToken`) with `RED.util.evaluateNodeProperty(value, "env", node)`. It does this only with a deployed node of the type `aws3-config` with the same id. Node-RED then reads the variable through the global flow, and the setting `envVarExcludes` applies. For another id, the field gives a static `INVALID_CONFIG` that tells the user to deploy the configuration node first. An unset or empty variable gives `INVALID_CONFIG`. The profile is read only in the mode `profile`.
- Test connection does not work for a configuration node that is in a subflow. The deployed node has a different id, so `${NAME}` values and stored secrets do not resolve.
- The dialog sends the password fields as `__PWRD__` (the Node-RED placeholder for a saved password) when the user did not change them. The server then reads `credentials` of the deployed `aws3-config` node (the values that the deploy uses). It never changes them. A value of `has_<name>: true` with an empty value has the same meaning.
- The server validates with `resolveSettings`, makes one temporary `STSClient`, and calls `GetCallerIdentity` with a limit of 10 seconds. It always destroys the client. At most one test for each config id and 4 tests in total run (`BUSY`, 429). The message of an error of the SDK, of the credential provider, or of the endpoint never goes to the response. Only a static `INVALID_CONFIG` text of the validation can. The result is `ok` only if the account has 12 digits and the ARN is an `iam` or `sts` ARN of the form `arn:<partition>:(iam|sts)::<12 digits>:<resource>`. Any other response gives `AWS_ERROR`.
- The response has `Cache-Control: no-store`. It is `{ ok: true, account, arn }` or `{ ok: false, code, message }`. The message is static text of this project. It never contains SDK text, a secret, or the endpoint. The server never logs or echoes the request.
- The test uses the endpoint of the dialog for STS too. An endpoint that is only for one service makes the test fail.

The constructor never throws. It stores a validation error in `configError`. The `client()` function throws this error. Node-RED starts configuration nodes before flow nodes. Each service node reads `configError` in its constructor and latches it.

The configuration node owns the SDK clients until it closes:

- It keeps one credential provider (`fromNodeProviderChain()` for the mode `chain`, `fromIni({ profile })` for the mode `profile`). The mode `profile` never uses the credentials of the host environment. A role wraps the provider.
- It creates a raw client for each client class on first use. It keeps one wrapped client for each node type. Two node types with different `wrapClient` functions on one client class never get the same client.
- It writes a debug line when it creates or destroys a client. The line has the class name only.
- A service node with its own credentials gets its own clients (refer to "Per-node credentials"). They have the same lifecycle rules as the shared clients.
- Each credential provider gets a logger (the provider gives it to its AssumeRole client). The service clients get no logger: a logger makes the SDK log middleware filter each request and response. The `warn` of the logger goes to `node.warn` of the `aws3-config` node (`RED.log.warn` for a Test connection of a node that is not deployed). Its `debug`, `info`, and `error` do nothing. The warning text comes from the SDK and can contain an endpoint host, an account ID, or an ARN (owner decision 2026-12-15).
- When it closes, it sets a `closing` flag, calls `destroy()` on each raw client (shared and per node), and clears the caches. A failed `destroy()` logs a warning, and the other clients still close. A `client()` call after this point throws `NO_CONFIG`.

A redeploy of the configuration node makes new clients. The service nodes cancel their own in-flight messages when they close.

## Message lifecycle

Each service node processes each input message in this order:

1. If the node close has started, the node calls `done()` and does nothing else.
2. If the node has a latched start error, the node calls `done(err)` at once. A node with a bad configuration does not use the queue.
3. If fewer than `maxConcurrent` messages run, the message starts. Otherwise it waits in the queue (refer to "Queue"). A full queue fails the message with `QUEUE_FULL`.
4. When the message starts, the node makes one `AbortController` and starts a timer for the time limit. The `timeout` property sets the limit in seconds, from 1 to 900. The default is 30. The time that a message waits in the queue is not part of the limit.
5. The node reads the input from `msg[inProp]` (default `payload`). A missing or `null` value, or a missing or `null` parent, becomes `{}`. The node follows only own data properties of plain objects and arrays. A getter or a setter on the path or in the input object fails the message with `INVALID_INPUT`. The node does not call it. Any other value must be a plain object, or the message fails with `INVALID_INPUT`. The check works across Node.js `vm` realms, because Function node objects come from a sandbox. The node makes a shallow copy of the input and applies the `fields` (refer to "Resource lock").
   Before the call, the node checks that it can write the result to `msg[outProp]`. The result goes into message data only. Each parent on the path must be an own data property that holds a plain object or an array. The node creates a missing parent as `[]` when the next segment is an index, else as `{}`. The target must be an own writable data property. A new target needs an extensible parent without an inherited value of the same name. An array index past the end needs a writable `length`. The `length` of an array is never a target. Any other destination (a getter, a setter, an inherited value, a class instance, a typed array, a function, a primitive, or a frozen or sealed object that cannot take the value) fails the message with `INVALID_INPUT`, and no request is sent.
6. The node gets the client from the configuration node and runs the operation with the signal of the controller.
7. The node races the work against the cancel signal. A credential fetch or code of a `run` operation can disregard the signal. The race makes sure that the time limit and a close always end the message. The work that loses the race cannot cause an unhandled rejection.
8. On success, the node assigns the result to `msg[outProp]` (default `payload`). A result of `undefined` stays an own property with the value `undefined`. An array index is assigned, not removed. The node checks the own data property of the target after the write. If it does not hold the result, the message fails with `INVALID_INPUT`. Then the node calls `send(msg)`. If `send` succeeds, the node clears an error status and calls `done()`. If `send` throws, the node shows the error and calls `done(err)`. Other message properties remain as they are.
9. On failure before step 8, the node calls `done(err)`. It passes the original message and does not change it. If `send` throws in step 8, the message that goes to `done(err)` already has the result at `msg[outProp]`.

Each input ends one time, with `done()` or `done(err)`.

### Queue

Each node has `maxConcurrent` (integer from 1 to 1000, default 10) and `queueLimit` (integer from 0 to 100000, default 1000). A message that arrives when `maxConcurrent` messages run goes to a FIFO queue (an array). When a message ends, the next message in the queue starts. A message that arrives when the queue has `queueLimit` messages fails at once with `QUEUE_FULL`. The node passes the original message to `done(err)`.

- The queue belongs to the node. It does not limit the SDK socket pool, and it does not limit other nodes.
- With `queueLimit` 0, a message fails when all slots are busy.
- If Queue limit is more than 0, the node writes one `warn` log line when the queue becomes full, and one when it is empty again. It does not write a line for each message.
- The node writes one `debug` log line for each message that ends with a result or an error. The line has the operation, the code of the result (`OK` or the error code), the run time in milliseconds, and the queue time in milliseconds. The line shows the code only if it has 1 to 64 letters, digits, `_`, or `.`. Any other code shows as `ERROR`. `msg.error.code` is not changed. The line never has an input, an output, a credential, or a resource name. A message that a close aborts while it runs has one line with the code `CLOSED`. A queued message that the close drops, and a message that arrives during the close, have no line. The line has the error code. For an error of AWS, this is the error name that the service or the endpoint sent. The line is at debug level and shows at most 64 identifier characters.
- The queue holds messages in memory. The messages are lost when Node-RED stops. A close ends each queued message with `done()` and no Catch.

### Resource lock

For each key of `fields`, the lock compares the message with the node property. If the node property is a non-empty string, and the input has a key that is not `undefined` and not equal to the node property, the message fails with `INVALID_INPUT`. The error message names the key (for example `TableName`). It never contains the value. The property `allowOverride` (default `false`) turns the lock off. The value in the message then wins. An empty node property takes the value from the message. A node property that is set and is not a string (for example a number from an imported flow) gives `INVALID_CONFIG` at start. An unset value (`undefined`, `null`, or `""`) lets the message choose the resource.

The lock applies only to the keys of `fields`. The batch and transact operations of DynamoDB name the tables inside the input (`RequestItems`, `TransactItems`). The core package does not parse them, so the lock does not apply to them. Use an AWS IAM policy to limit these operations.

The default of `allowOverride` is a change for existing flows. Before the lock, a message value always won.

### Per-node credentials

The property `credSource` selects the credentials of a node: `config` (default), `profile` (with the property `profile`), or `keys` (the credentials `accessKeyId`, `secretAccessKey`, and `sessionToken` of the service node). The region, the endpoint, the retry settings, and the role of the `aws3-config` node still apply. The node validates the values with the rules of `aws3-config` (`resolveCredentials` in `lib/validate.js`). An error latches at startup.

The `aws3-config` node makes and owns the client of such a node: `client(spec, { nodeId, profile | credentials })`. It keeps the clients for each node id. The service node calls `release(nodeId)` when it closes, after its messages end. The configuration node destroys the client then. When the configuration node closes, it destroys all clients. The call `client(spec)` with one argument is the shared client, as before.

### Close

When Node-RED stops a service node, the node sets a `closing` flag and cancels each in-flight message. Those messages end with `done()`. They do not call `send`, do not change the status, and do not reach a Catch node. An input that arrives during the close ends with `done()`.

The close does not wait for a blocked call, because of the race in step 7. The queued messages end with `done()` first. They never start.

### Concurrency and status

Up to `maxConcurrent` messages run at the same time. The queue starts the other messages in the order that they arrived, but the order of the output messages can differ from the order of the input messages.

The node calls `node.status()` only when the error code changes. A new error code gives a red ring with the code. The first success after an error clears the status. A start error shows its code at once, and the status remains until you deploy the node again. A node that starts without an error clears the status of its earlier start, because Node-RED keeps the last status of a restarted node.

## Error codes

Each failure becomes an `AwsNodeError`, because Catch nodes read `msg.error.code`. SDK v3 errors have `name` and `$metadata`, but no `code`. A thrown `AwsNodeError` passes unchanged. The core package wraps any other failure and keeps the original error in `cause`.

The core package selects the code in this order:

1. The close has started: no error, no Catch (the message ends with `done()`).
2. An `AwsNodeError` keeps its own code.
3. The time limit ended: `TIMEOUT`.
4. If the failure is not a native `Error`, the code is `AWS_ERROR`. If it is a native `Error`, continue. The error has a string `code` (for example `ECONNREFUSED`). For an `AggregateError`, the core package uses the first inner code.
5. The error has `$metadata`, or its name is not generic: the error name, for example `ResourceNotFoundException`. The generic names are `Error`, `TypeError`, `AggregateError`, and `AwsNodeError`.
6. In all other cases: `AWS_ERROR`.

The codes that the packages define are:

| Code             | Source                                                                                            |
| ---------------- | ------------------------------------------------------------------------------------------------- |
| `NO_CONFIG`      | Core. No configuration node, or the configuration node is closed.                                 |
| `INVALID_CONFIG` | Core and service nodes. A property is not valid.                                                  |
| `INVALID_INPUT`  | Core. The input property is not a plain object, or the message has another resource (the lock).   |
| `QUEUE_FULL`     | Core. The queue has `queueLimit` messages.                                                        |
| `TIMEOUT`        | Core. The time limit ended.                                                                       |
| `PAGE_LIMIT`     | DynamoDB and S3. A query, scan, or listObjectsV2 has more pages than Max pages.                   |
| `PARSE_ERROR`    | Secrets Manager. Output is `value`, Parse JSON is on, and the secret is binary or not valid JSON. |
| `TOO_LARGE`      | S3. A `getObject` object is larger than Max size.                                                 |

The messages never contain a credential or a secret value. For causes and actions, read [Troubleshooting](TROUBLESHOOTING.md).

## Service nodes

### aws3-dynamodb

The node wraps the client with `DynamoDBDocumentClient.from(raw, { marshallOptions: { removeUndefinedValues: true } })`.

- `get`, `put`, `update`, and `delete` are `command` operations. The operations `query` and `scan` are `run` operations. All six have the field `table` for `TableName`.
- The batch and transact operations have no field. The batch operations remove only `$metadata`, so `UnprocessedItems` and `UnprocessedKeys` keep their Sets. A retry then writes the same DynamoDB types. The node does not retry.
- With All pages on, `query` and `scan` use their own request loop. They start at the `ExclusiveStartKey` of the input and keep its `Limit` as the page size. The SDK paginators can replace these values, so the node does not use them. The result is `{ Items, Count, ScannedCount }`. `Items` is not present if no page has `Items`. Max pages is an integer from 1 to 1000. The default is 10. `PAGE_LIMIT` is the error if a `LastEvaluatedKey` remains after the last page.
- The node converts each page when it arrives and keeps only the converted items. It keeps all items of all pages in memory. The help text warns about this.
- Limits: the SDK rejects a JavaScript `Number` outside the safe integer range on write (use `BigInt`). On read, it returns an integer outside this range as `BigInt` and fails on a decimal or exponent outside this range. Outside the batch operations, a `Set` reads back as an array. The SDK rejects a `Date` value.

### aws3-secrets-manager

- `getSecretValue`, `putSecretValue`, `describeSecret`, and `deleteSecret` have the field `secretId` for `SecretId`. `createSecret` has the same field for `Name`. `listSecrets` has no field.
- `getSecretValue` is a `run` operation. The Output field is `value` (the default) or `response`. With `value`, a text secret is a string (also an empty string), and a binary secret is a Buffer. With Parse JSON on, the result is the parsed JSON value. A binary secret or invalid JSON fails with `PARSE_ERROR`. The message is static, because parser text can contain secret text.
- A failed `getSecretValue`, `createSecret`, or `putSecretValue` request gives a new error with a fixed message, for example `GetSecretValue failed`. Its `cause` keeps only the error name, the error code, the HTTP status code, and the request ID. The original message can contain secret text.
- The node never logs secret values and never puts them in the status.

### aws3-s3

- Bucket is a destination key. It is required, and the node field gives it. The message cannot choose another bucket, and Override is not available. A node with Override fails with `INVALID_CONFIG`. `listBuckets` has no field.
- `createBucket`, `putObject`, `deleteObject`, and `listBuckets` are `command` operations. `getObject` and `listObjectsV2` are `run` operations. Key (`putObject`, `getObject`, `deleteObject`) and Prefix (`listObjectsV2`) are lock fields: the node value wins, and a message with another value fails with `INVALID_INPUT`.
- `getObject` reads the whole body into a Buffer. It checks `ContentLength` before it reads. If the object is larger than Max size (default 10 MiB, up to 100 MiB), it destroys the body stream and fails with `TOO_LARGE`. The message is static.
- With All pages on, `listObjectsV2` uses its own request loop. It starts at the `ContinuationToken` of the input. The result is `{ Contents, KeyCount, IsTruncated: false }`. Max pages is an integer from 1 to 100. The default is 10. `PAGE_LIMIT` is the error if the last page is still truncated.
- The node keeps all `Contents` of all pages in memory.

## Tests

The tiers, the commands, and the setup are in [Testing](TESTING.md). The runtime and e2e tests use a real Node-RED process. The unit tests use a fake `RED` only for what a real Node-RED cannot produce on demand.

### Test targets

One helper, `test/helpers/aws-target.js`, decides where the runtime tests send AWS calls. The tests never start a container and never read AWS variables themselves.

| Mode    | Selected when                                                           | Endpoint                                  |
| ------- | ----------------------------------------------------------------------- | ----------------------------------------- |
| `real`  | `AWS_TEST_REAL=1`, with credentials (or `AWS_PROFILE`) and `AWS_REGION` | Public AWS                                |
| `local` | `LOCALSTACK_AUTH_TOKEN` is set                                          | A LocalStack container                    |
| `none`  | Neither                                                                 | None. The tests that need AWS do not run. |

- `AWS_TEST_REAL=1` without credentials or without a region fails at once. It never falls back to LocalStack. It also fails if `AWS_ENDPOINT_URL` is set.
- In `none` mode, the tests that need AWS do not run. They show the message "set LOCALSTACK_AUTH_TOKEN or AWS_TEST_REAL=1". If `CI` is `true`, `none` is a failure.
- The `local` mode uses the image `localstack/localstack:latest` with `SERVICES=dynamodb,secretsmanager,sts,s3`. The tests do not pin the image tag. Each start logs the image digest and the version. `npm run test:runtime` starts one container and gives its URL to all test files in `AWS_ENDPOINT_URL`.
- The child Node-RED process gets fixed dummy keys in `local` mode. In `real` mode it gets only the AWS variables of the selected credentials. It never gets the LocalStack token or the credentials of the host.
- Every resource name is `nrtest-<runId>-<name>`. The run ID is 8 random hexadecimal characters for each call of `startTarget()`. The helper deletes each resource that it creates when the test ends, also after a failure.
- A portable test runs in both modes. A local-only test uses a blackhole or stub endpoint and does not run in `real` mode.
- Tests that read after a write use `ConsistentRead: true`, so they also pass on real AWS.

## Known limits

- A service package from another repository can install another SDK version. The install then holds more than one copy of `@aws-sdk/core`. This costs install size only. The release test "a service package with an older AWS SDK than core loads and works" proves that a service with another SDK version works.
- The core package checks `apiVersion` only. It does not check the full version of the core package against a service package. The peer range does that.
- After a Palette Manager install or removal, the user must restart Node-RED.
- A flow that uses `aws3-config` credentials in the mode `keys` must get the keys again after an import.
