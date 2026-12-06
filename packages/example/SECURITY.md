# Security checks for a service package

This file lists the security rules for a service package. When you copy the template, keep these checks. Add a "Report a vulnerability" section for your own package.

## Secrets

- Secrets are Node-RED credentials only. Core registers `accessKeyId`, `secretAccessKey`, and `sessionToken` for your node. Declare them in the editor outside `defaults`. Node-RED does not export them with a flow.
- Do not add a node property that holds a secret in `defaults`. Do not put a secret in an example flow, a test fixture, or a log.
- The endpoint, the region, the role, and the credentials come from `aws3-config` (or from the credentials of the node). A message cannot change them. Do not add an input key or a property that changes them.
- Some input keys choose where a request goes (destination keys): for example the SQS `QueueUrl`, an ARN, or a key that holds a bucket or an account. A message must not change them. Lock each one with `fields` and require the node property: `validate` throws `INVALID_CONFIG` when the property is missing or when Override is on. If the node has no property for the key, reject the key in `run` with `INVALID_INPUT`. Never let Override apply to a destination key. A runtime test proves that a message cannot change the destination. Refer to "Destination keys" in the [guide](GUIDE.md#destination-keys).

## Errors, logs, and status

- Never put a secret, a credential, an endpoint, or response text in `node.log`, `node.warn`, `node.error`, a node status, or the message of an `AwsNodeError`. Core sends the error to a Catch node in `msg.error`.
- A sanitizer is necessary only when the error itself can hold secret text: its message or its properties quote the request input, the response body, or a secret value. Secret data in the request is not enough. For example, a write of secret data whose error gives only a code and a request ID needs no sanitizer. Do not wrap every operation.
- To decide, do not trust one observed error: a service can give a clean error for one failure and quote the input or the response body for another. For each operation that sends or receives secret data, read the error types of the SDK client, and test with a fake local endpoint that answers with a sentinel string (an error body, a malformed body, an HTML page). If the sentinel reaches `msg.error`, sanitize. Keep these tests, and write the result in a comment next to the operation. The tests that use `stubOnly` in [secrets.test.js](https://github.com/pauldeng/node-red-contrib-aws/blob/main/test/runtime/secrets.test.js) are the reference.
- A `command` operation cannot sanitize: core sends its error as it is. To sanitize, use `run`. Catch the error of the SDK call, and throw a new `Error` with a fixed message (for example `GetSecretValue failed`) and only these fields: `name`, `code`, and `$metadata.httpStatusCode` and `$metadata.requestId`. The SDK can take the name and the request ID from the response, so keep a string only when it is a short identifier (for example `/^[A-Za-z0-9._:-]{1,128}$/`). Test it with a name, a code, and a request ID that hold text with spaces and quotes. Drop the original error. Core converts the new error to an `AwsNodeError` with its code, and keeps the new error as `cause`. The function `sanitize` in [aws3-secrets-manager.js](https://github.com/pauldeng/node-red-contrib-aws/blob/main/packages/secrets-manager/nodes/aws3-secrets-manager.js) is the reference.
- A parse error of response data must have a fixed message. Do not put the parser text in it.

## Input

Core enforces these rules for each message. Do not work around them:

- Each part of the path to the input property must be an own data property of a plain object or an array. A getter, a setter, or a proxy on the path fails with `INVALID_INPUT`.
- The input property must be a plain object (a missing value or `null` gives `{}`). An array, a class instance, a proxy, or another value fails with `INVALID_INPUT`.
- Core checks the own keys of the input object, symbols too. A getter or a setter fails with `INVALID_INPUT`. Core never calls a getter. Then core makes a shallow copy.
- Nested values pass through as they are. Core does not check them. If your code relies on nested data, validate it yourself.
- The `inProp` and `outProp` paths cannot use `__proto__`, `constructor`, `prototype`, or a `[msg.x]` part.
- The resource lock rejects a message that names another resource than the node, unless Override is on. Put each input key that names a resource in `fields`.

An input key that carries key material is not allowed in a message: a key that grants access or decrypts data, for example a customer encryption key or a password for another system. Secrets of this kind are Node-RED credentials only, and a message shows in Debug nodes and logs. The data that an operation exists to store or read is not key material: for example, the value of a secret write stays allowed. Reject key material with `INVALID_INPUT`. `validate` gets the node properties, not the message, and a `command` has no input hook. Use `run`, and check the input before the SDK call:

```js
const KEY_MATERIAL = ["CustomerKey"]; // the input keys of your operation that carry key material
async function putItem({ client, input, signal }) {
  const key = KEY_MATERIAL.find((k) => Object.hasOwn(input, k));
  if (key) throw new AwsNodeError("INVALID_INPUT", `${key} is not allowed in a message`);
  return normalize(await client.send(new PutItemCommand(input), { abortSignal: signal }));
}
// in spec.operations: putItem: { run: putItem }
```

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
