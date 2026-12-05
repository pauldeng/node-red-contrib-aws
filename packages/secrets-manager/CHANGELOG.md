# Changelog

## Unreleased

This package has the `aws3-secrets-manager` node with six operations: `getSecretValue`, `createSecret`, `putSecretValue`, `describeSecret`, `listSecrets`, and `deleteSecret`.

- Fixed the example flow `01-create-and-get-secret`. Its Inject node had no `repeat`, `crontab`, `once`, `onceDelay`, and `topic` properties, so the editor showed the node as not valid after the import. The flow now imports without an error. The nodes of the example are also farther apart, so they do not cover each other.
- The editor marks a Secret value that is set and is not a string (the field `secretId`). The runtime gives `INVALID_CONFIG` for it.
- The peer dependency on the core package is `^0.1.0`. The editor builds the Operation select and the rows from one `OPERATIONS` table. The saved properties and the behavior do not change.
- The node icon is the AWS Secrets Manager icon of the AWS Architecture Icons.
- Added the settings Read from, Write to, Concurrency, Queue limit, Override, and Credentials. They are from the core package.
- Breaking change before 1.0: if the node has a Secret value, a message with another `SecretId` (or `Name` for `createSecret`) fails with `INVALID_INPUT`. Turn on Override to get the old behavior.
- Added the `aws3-secrets-manager` node.
- Added the Output field of `getSecretValue`. The value `value` (default) gives the secret. The value `response` gives the complete response.
- Added the Parse JSON field (`parseJson`) of `getSecretValue`. If the Output field is `value`, it must be `true`, `false`, or not present (the same as `false`). Any other value fails with `INVALID_CONFIG`. If the Output field is `response`, the node disregards it. If the Output field is `value`, Parse JSON is on, and the secret is binary or is not valid JSON, the node fails with `PARSE_ERROR`.
- A failed `getSecretValue`, `createSecret`, or `putSecretValue` request gives an error with a fixed message. The cause keeps only the error name, the error code, the HTTP status code, and the request ID of the original error. The original error message can contain secret text, so the node does not keep it.
- Added the example flow `01-create-and-get-secret`. Its Debug node shows the user name only, not the password.
