# Security checks for a service package

This file lists the security rules for a service package. When you copy the template, keep these checks. Add a "Report a vulnerability" section for your own package.

## Secrets

- Secrets are Node-RED credentials only. Core registers `accessKeyId`, `secretAccessKey`, and `sessionToken` for your node. Declare them in the editor outside `defaults`. Node-RED does not export them with a flow.
- Do not add a node property that holds a secret in `defaults`. Do not put a secret in an example flow, a test fixture, or a log.
- The endpoint, the region, the role, and the credentials come from `aws3-config` (or from the credentials of the node). A message cannot change them. Do not add an input key or a property that changes them.
- Some input keys choose where a request goes (destination keys): for example the SQS `QueueUrl`, an ARN, or a key that holds a bucket or an account. A message must not change them. Lock each one with `fields` and require the node property: `validate` throws `INVALID_CONFIG` when the property is missing or when Override is on. If the node has no property for the key, reject the key in `run` with `INVALID_INPUT`. Never let Override apply to a destination key. A runtime test proves that a message cannot change the destination. Refer to "Destination keys" in the [guide](GUIDE.md#destination-keys).

## Errors, logs, and status

- Never put a secret, a credential, an endpoint, or response text in `node.log`, `node.warn`, `node.error`, a node status, or the message of an `AwsNodeError`. Core sends the error to a Catch node in `msg.error`.
- An SDK error can quote the response body or the request. Only an operation whose errors can hold secret data or response content needs a sanitizer. Do not wrap every operation. If an operation reads or writes secret data, catch the error of the SDK call. Throw a new error that has only the safe fields: `name`, `code`, and `$metadata.httpStatusCode` and `$metadata.requestId`. Do not keep `cause`. The function `sanitize` in [aws3-secrets-manager.js](https://github.com/pauldeng/node-red-contrib-aws/blob/main/packages/secrets-manager/nodes/aws3-secrets-manager.js) is the reference. Test it with unit tests.
- A parse error of response data must have a fixed message. Do not put the parser text in it.

## Input

Core enforces these rules for each message. Do not work around them:

- Each part of the path to the input property must be an own data property of a plain object or an array. A getter, a setter, or a proxy on the path fails with `INVALID_INPUT`.
- The input property must be a plain object (a missing value or `null` gives `{}`). An array, a class instance, a proxy, or another value fails with `INVALID_INPUT`.
- Core checks the own keys of the input object, symbols too. A getter or a setter fails with `INVALID_INPUT`. Core never calls a getter. Then core makes a shallow copy.
- Nested values pass through as they are. Core does not check them. If your code relies on nested data, validate it yourself.
- The `inProp` and `outProp` paths cannot use `__proto__`, `constructor`, `prototype`, or a `[msg.x]` part.
- The resource lock rejects a message that names another resource than the node, unless Override is on. Put each input key that names a resource in `fields`.

Validate your own node properties at runtime in `validate`. An imported flow skips the editor validators.

## Dependencies

- Pin each dependency to an exact version. Pin `@aws-sdk/*` to the SDK version of the core package (refer to "SDK version management" in the [guide](GUIDE.md)).
- Commit `package-lock.json`. Install with `npm ci` in CI.
- Run `npm run audit` (`npm audit --omit=dev`). It fails for an advisory at any level. It must pass before each release.
- Publish with npm trusted publishing and provenance. Do not keep an npm token in the repository or in CI.

## Trust boundary

A service package runs in the Node-RED process with all its rights. It can read the files, the environment, and the credentials of that process. Core protects the message contract: each message ends one time, the time limit and a close end a message, and an error becomes an `AwsNodeError`. Core cannot stop code that blocks the event loop, keeps sockets or timers open, reads credentials, or changes shared objects. Read "What core protects, and what it cannot" in the [guide](GUIDE.md#what-core-protects-and-what-it-cannot).

Users must install only packages that they trust. Say this in the README of your package.

## Report a vulnerability

For the core package and this template, read the [security policy](https://github.com/pauldeng/node-red-contrib-aws/blob/main/SECURITY.md) of this repository. Report in private. Do not open a public issue.
