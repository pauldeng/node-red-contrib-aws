# Changelog

## 0.1.2 - 2026-12-15

- AWS SDK 3.1190.0.
- The dialog: new icons for Secret and Output, Timeout after Write to, and the hint "Uses: ..." for the credentials of the AWS node.
- The help explains Output and Parse JSON with examples, concurrency, the queue, the timeout, and the credentials of the node. The property lists show correctly again.

## 0.1.1 - 2026-12-08

- The README, the `package.json` description, and the node help state that this package requires the core package `@pauldeng/node-red-contrib-aws`. The install command installs both packages.

## 0.1.0 - 2026-12-08

First release. This package has the `aws3-secrets-manager` node.

- The `aws3-secrets-manager` node has six operations: `getSecretValue`, `createSecret`, `putSecretValue`, `describeSecret`, `listSecrets`, and `deleteSecret`.
- `getSecretValue` gives the secret value (default) or the complete response. Parse JSON converts a JSON secret to an object. A secret that is not valid JSON fails with `PARSE_ERROR`.
- An error of `getSecretValue`, `createSecret`, or `putSecretValue` does not keep the original error message, because it can contain secret text.
- If the node has a Secret value, a message with another `SecretId` (or `Name` for `createSecret`) fails with `INVALID_INPUT`. Turn on Override to let the message choose the secret.
- The settings of the core package: Read from, Write to, Concurrency, Queue limit, Override, Credentials, and Timeout.
- Example flow: `01-create-and-get-secret`.
- The node icon is an AWS Architecture Icon. It is not under the MIT license. Read [NOTICE](NOTICE.md).
