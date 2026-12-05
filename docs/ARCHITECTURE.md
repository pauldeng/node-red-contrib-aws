# Architecture

This document describes the design of the `@pauldeng/node-red-contrib-aws*` packages. It lists the decisions, the contracts, and the rules that the code cannot show. For the use of the nodes, read the [root README](../README.md).

## Decisions

### Core package and one package for each service

The project has one core package and one package for each AWS service:

- `@pauldeng/node-red-contrib-aws` has the `aws3-config` node and the public API.
- Each service package has one palette node with an operation select. The package depends on the core package and on the SDK client of its service.

A user installs only the services that they use. This keeps the install and the palette small. A service package from another repository uses the same core API. The DynamoDB and Secrets Manager packages use only this API.

All service packages share one configuration node. A user enters the region and the credentials one time.

### No generic node

The project has no node that calls any AWS command by name. A dynamic import of an SDK client is possible. These problems stop the design:

- Node-RED does not install a third-party client on demand. A separately installed client can add a second copy of `@aws-sdk/core` and `@smithy/*`.
- JSON values and SDK types do not match (`Date`, `Uint8Array`, streams, `Set`).
- Generic nodes of other projects have unclear input and no help for each operation.

A user can reach other services with a Function node, because the default `settings.js` template of Node-RED 5.0.10 sets `functionExternalModules` to `true`. A future release can add a generic node.

### No `"node-red".dependencies` field

A service package lists the core package in `peerDependencies` only. It does not use the `"node-red": { "dependencies": [...] }` field. Node-RED hides the editor part of a module that another module lists in this field. The user `package.json` must list the hidden module too. Npm installs a peer, so the user `package.json` does not list the core package. The `aws3-config` node then has no editor part. `npm run check` fails if a workspace package has this field.

### Other decisions

| Decision                                       | Reason                                                                                      |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------- |
| The type prefix is `aws3-`.                    | The official `node-red-node-aws` package registers the type `aws-config`.                   |
| The npm scope is `@pauldeng`.                  | It is the npm namespace of the owner.                                                       |
| The packages have the same version.            | One monorepo (npm workspaces) holds all packages.                                           |
| All packages use one `@aws-sdk/*` version.     | One copy of `@aws-sdk/core` and `@smithy/*` is in the install. The versions are exact pins. |
| No `roleArn` or assume-role field.             | The default provider chain reads role profiles with `AWS_PROFILE`.                          |
| A message cannot change credentials or region. | This is a security boundary.                                                                |
| LocalStack is the local test target.           | It runs DynamoDB and Secrets Manager. Real AWS is an opt-in test target.                    |

## Package layout

```
package.json              Private root. Workspaces, development tools, scripts.
mise.toml                 The Node.js version for development.
packages/core/            @pauldeng/node-red-contrib-aws
  index.js                Public API.
  lib/run.js              registerService: the code that processes the input of every service node.
  lib/convert.js          normalize.
  lib/errors.js           AwsNodeError and the error classification.
  lib/validate.js         parseNumber and the checks of the configuration node.
  nodes/aws3-config.*     The configuration node (runtime and editor).
  templates/              The editor template for service package authors.
  test-kit/               The test kit for service package authors (subpath export ./test-kit).
packages/dynamodb/        @pauldeng/node-red-contrib-aws-dynamodb (nodes/, examples/)
packages/secrets-manager/ @pauldeng/node-red-contrib-aws-secrets-manager (nodes/, examples/)
scripts/                  Package, editor, and async-style checks. The runtime test runner.
test/                     helpers, unit, runtime, e2e, release.
docs/                     This documentation.
```

Each package has a `files` list in `package.json`. The npm tarball has only the runtime files, the editor files, the README, the changelog, and the license. It also has the examples (the core package has `templates/` and `test-kit/`).

## Core public API

The public API is a contract. Third-party packages in other repositories depend on it. The type names (`aws3-*`), the saved fields, the message shapes, and the error codes are also public. Everything else in the core package is private. The [service package guide](SERVICE_PACKAGE.md) describes the API for authors.

The core package exports five items and a test kit. The module is CommonJS.

- `registerService(RED, spec)`: registers a service node type. `spec` has `type`, `client`, an optional `wrapClient(raw)`, an optional `apiVersion`, and `operations`. `registerService` checks the spec first. It throws a `TypeError` that names the bad key, before it registers the type. This is an author error, so it is not a latched node error. The checks: `type` is a non-empty string; `client` and `wrapClient` are functions; `operations` is a non-empty plain object; each operation has exactly one function of `command` and `run`; `fields` is a plain object of non-empty strings; `validate` is a function.
- `API_VERSION`: the integer version of this API (1). A spec can set `apiVersion`. If it is not an integer of 1 or more, or is more than `API_VERSION`, `registerService` throws. The message gives both numbers and tells the user to update the core package.
- `AwsNodeError(code, message, options)`: an error with a stable code. `options` goes to `Error`, for example `{ cause }`.
- `normalize(value)`: removes the top-level `$metadata`. It converts `Uint8Array` to `Buffer` (without a copy for a `Buffer`) and `Set` to an array. It converts the elements too. It keeps `Date`.
- `parseNumber(value, { name, min, max, integer, def })`: the number rule for editor values. The editor saves numbers as strings. A missing value, `null`, or `""` gives `def`. A number or a numeric string in the range gives a number. Any other value throws `INVALID_CONFIG`.
- `@pauldeng/node-red-contrib-aws/test-kit` (subpath export): `startNodeRed` (a real Node-RED child process for tests; it finds `node-red` in the project of the caller, and `packageDir` loads the package under test), `isolatedEnv` (the environment of the child process, without the AWS variables of the host), `loadEditorDef(htmlFile)` (runs the editor script with a fake `RED`), and `checkService({ nodeFile, htmlFile })` (checks that the editor and the runtime agree). `registerService` sets a non-enumerable `spec` property on the registered constructor, and `checkService` reads it. The kit is public, like the rest of the API.

An operation has exactly one of `command` or `run`:

- `command`: the core package runs `client.send(new command(input), { abortSignal })` and applies `normalize`.
- `run({ client, input, config, node, signal })`: an async function. Its return value is `msg.payload` as it is.

An operation can also have these keys:

- `fields`: maps a node property to an input key. The core package fills only an input key that is `undefined`, and only from a non-empty string. Fields belong to one operation, so a hidden value never reaches another operation.
- `validate(config)`: runs one time in the node constructor for the selected operation. The node latches a thrown `AwsNodeError` like any start error. DynamoDB uses it for `allPages` and `maxPages`. Secrets Manager uses it for `output` and `parseJson`.

The core package never uses `instanceof` on an `@aws-sdk/*` or `@smithy/*` class. A service package with its own SDK copy still works.

The editor contract: the configuration node type is `aws3-config`. A service node has `defaults.aws = { type: "aws3-config", required: true }`. The core package reads the properties `aws`, `operation`, and `timeout`. The core package has no editor API. Authors copy `templates/service-node.html`. In each editor file, one `OPERATIONS` table (operation to the rows that it shows) drives the `operation` validator, the options of the select (built in `oneditprepare`), and the show and hide of the rows.

A service package lists the core package in `peerDependencies` with the range `^0.1.0`. Its `dependencies` list the `@aws-sdk/client-*` packages that it needs. The packages of this repository pin them to an exact version. A third-party package can use a caret range.

## The configuration node and client ownership

The `aws3-config` node has these saved fields:

- `region` (necessary).
- `endpoint` (optional).
- `credMode`: `chain` (the default) or `keys`.

The credentials `accessKeyId`, `secretAccessKey`, and `sessionToken` are Node-RED credentials. They are not in the flow file.

Imported flows do not run the editor validators, so the runtime validates the fields. A field that is not valid gives `INVALID_CONFIG`:

- `region` must be a non-empty string.
- `credMode` must be `chain` or `keys`. A missing value means `chain`.
- `endpoint` must be empty or an http or https URL without a user name, a password, a query, or a fragment.
- The mode `keys` needs a non-empty `accessKeyId` and `secretAccessKey`. The node omits an empty `sessionToken`.

The error messages are static. They never contain the endpoint or a credential.

The constructor never throws. It stores a validation error in `configError`. The `client()` function throws this error. Node-RED starts configuration nodes before flow nodes. Each service node reads `configError` in its constructor and latches it.

The configuration node owns the SDK clients until it closes:

- It keeps one credential provider (`fromNodeProviderChain()` for the mode `chain`).
- It creates a raw client for each client class on first use. It keeps one wrapped client for each node type. Two node types with different `wrapClient` functions on one client class never get the same client.
- When it closes, it sets a `closing` flag, calls `destroy()` on each raw client, and clears both caches. A failed `destroy()` logs a warning, and the other clients still close. A `client()` call after this point throws `NO_CONFIG`.

A redeploy of the configuration node makes new clients. The service nodes cancel their own in-flight messages when they close.

## Message lifecycle

Each service node processes each input message in this order:

1. If the node close has started, the node calls `done()` and does nothing else.
2. The node makes one `AbortController` for the message. It starts a timer for the time limit. The `timeout` property sets the limit in seconds, from 1 to 900. The default is 30.
3. The node throws the latched start error, if there is one. Then it checks `msg.payload`. A missing or `null` payload becomes `{}`. Any other value must be a plain object, or the message fails with `INVALID_INPUT`. The check works across Node.js `vm` realms, because Function node objects come from a sandbox. The node makes a shallow copy of the payload and fills the `fields`.
4. The node gets the client from the configuration node and runs the operation with the signal of the controller.
5. The node races the work against the cancel signal. A credential fetch or code of a `run` operation can disregard the signal. The race makes sure that the time limit and a close always end the message. The work that loses the race cannot cause an unhandled rejection.
6. On success, the node sets `msg.payload`, clears an error status, calls `send(msg)`, and calls `done()`. Other message properties remain as they are.
7. On failure, the node calls `done(err)`. It passes the original message and does not change it.

Each input ends one time, with `done()` or `done(err)`.

### Close

When Node-RED stops a service node, the node sets a `closing` flag and cancels each in-flight message. Those messages end with `done()`. They do not call `send`, do not change the status, and do not reach a Catch node. An input that arrives during the close ends with `done()`.

The close does not wait for a blocked call, because of the race in step 5.

### Concurrency and status

Messages run at the same time on the SDK socket pool. The order of the output messages can differ from the order of the input messages.

The node calls `node.status()` only when the error code changes. A new error code gives a red ring with the code. The first success after an error clears the status. A start error shows its code at once, and the status remains until you deploy the node again.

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
| `INVALID_INPUT`  | Core. `msg.payload` is not a plain object.                                                        |
| `TIMEOUT`        | Core. The time limit ended.                                                                       |
| `PAGE_LIMIT`     | DynamoDB. A query or scan has more pages than Max pages.                                          |
| `PARSE_ERROR`    | Secrets Manager. Output is `value`, Parse JSON is on, and the secret is binary or not valid JSON. |

The messages never contain a credential or a secret value. For causes and actions, read [Troubleshooting](TROUBLESHOOTING.md).

## Service nodes

### aws3-dynamodb

The node wraps the client with `DynamoDBDocumentClient.from(raw, { marshallOptions: { removeUndefinedValues: true } })`.

- `get`, `put`, `update`, and `delete` are `command` operations. The operations `query` and `scan` are `run` operations. All six have the field `table` for `TableName`.
- The batch and transact operations have no field. The batch operations remove only `$metadata`, so `UnprocessedItems` and `UnprocessedKeys` keep their Sets. A retry then writes the same DynamoDB types. The node does not retry.
- With All pages on, `query` and `scan` use their own request loop. They start at the `ExclusiveStartKey` of the input and keep its `Limit` as the page size. The SDK paginators can replace these values, so the node does not use them. The result is `{ Items, Count, ScannedCount }`. `Items` is not present if no page has `Items`. Max pages is an integer from 1 to 1000. The default is 10. `PAGE_LIMIT` is the error if a `LastEvaluatedKey` remains after the last page.
- The node keeps all items of all pages in memory. The help text warns about this.
- Limits: the SDK rejects a JavaScript `Number` outside the safe integer range on write (use `BigInt`). On read, it returns an integer outside this range as `BigInt` and fails on a decimal or exponent outside this range. Outside the batch operations, a `Set` reads back as an array. The SDK rejects a `Date` value.

### aws3-secrets-manager

- `getSecretValue`, `putSecretValue`, `describeSecret`, and `deleteSecret` have the field `secretId` for `SecretId`. `createSecret` has the same field for `Name`. `listSecrets` has no field.
- `getSecretValue` is a `run` operation. The Output field is `value` (the default) or `response`. With `value`, a text secret is a string (also an empty string), and a binary secret is a Buffer. With Parse JSON on, the result is the parsed JSON value. A binary secret or invalid JSON fails with `PARSE_ERROR`. The message is static, because parser text can contain secret text.
- A failed `getSecretValue`, `createSecret`, or `putSecretValue` request gives a new error with a fixed message, for example `GetSecretValue failed`. Its `cause` keeps only the error name, the error code, the HTTP status code, and the request ID. The original message can contain secret text.
- The node never logs secret values and never puts them in the status.

## Tests

| Tier    | Location              | Command                | Checks                                                      |
| ------- | --------------------- | ---------------------- | ----------------------------------------------------------- |
| check   | `scripts/check-*.mjs` | `npm run check`        | Package metadata, editor contract, async style.             |
| unit    | `test/unit`           | `npm run test:unit`    | Pure logic.                                                 |
| runtime | `test/runtime`        | `npm run test:runtime` | Node behavior in a real Node-RED against AWS or LocalStack. |
| e2e     | `test/e2e`            | `npm run test:e2e`     | Editor behavior in Chromium.                                |
| release | `test/release`        | `npm run test:release` | The `npm pack` tarballs in a clean Node-RED install.        |

The runtime tests use a real Node-RED process. The tests do not mock code of this project. `npm test` runs the checks, the unit tests, and the runtime tests. For the commands and the setup, read [Testing](TESTING.md).

### Test targets

One helper, `test/helpers/aws-target.js`, decides where the runtime tests send AWS calls. The tests never start a container and never read AWS variables themselves.

| Mode    | Selected when                                                           | Endpoint                                  |
| ------- | ----------------------------------------------------------------------- | ----------------------------------------- |
| `real`  | `AWS_TEST_REAL=1`, with credentials (or `AWS_PROFILE`) and `AWS_REGION` | Public AWS                                |
| `local` | `LOCALSTACK_AUTH_TOKEN` is set                                          | A LocalStack container                    |
| `none`  | Neither                                                                 | None. The tests that need AWS do not run. |

- `AWS_TEST_REAL=1` without credentials or without a region fails at once. It never falls back to LocalStack. It also fails if `AWS_ENDPOINT_URL` is set.
- In `none` mode, the tests that need AWS do not run. They show the message "set LOCALSTACK_AUTH_TOKEN or AWS_TEST_REAL=1". If `CI` is `true`, `none` is a failure.
- The `local` mode uses the image `localstack/localstack:latest` with `SERVICES=dynamodb,secretsmanager,sts`. The tests do not pin the image tag. Each start logs the image digest and the version. `npm run test:runtime` starts one container and gives its URL to all test files in `AWS_ENDPOINT_URL`.
- The child Node-RED process gets fixed dummy keys in `local` mode. In `real` mode it gets only the AWS variables of the selected credentials. It never gets the LocalStack token or the credentials of the host.
- Every resource name is `nrtest-<runId>-<name>`. The run ID is 8 random hexadecimal characters for each call of `startTarget()`. The helper deletes each resource that it creates when the test ends, also after a failure.
- A portable test runs in both modes. A local-only test uses a blackhole or stub endpoint and does not run in `real` mode.
- Tests that read after a write use `ConsistentRead: true`, so they also pass on real AWS.

## Known limits

- A service package from another repository can install another SDK version. The install then holds more than one copy of `@aws-sdk/core`. This costs install size only. A release test proves that a service with another `@aws-sdk/client-sts` version works.
- The core package checks `apiVersion` only. It does not check the full version of the core package against a service package. The peer range does that.
- After a Palette Manager install or removal, the user must restart Node-RED.
- A flow that uses `aws3-config` credentials in the mode `keys` must get the keys again after an import.
