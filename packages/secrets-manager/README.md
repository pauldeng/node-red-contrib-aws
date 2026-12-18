# @pauldeng/node-red-contrib-aws-secrets-manager

This package has the `aws3-secrets-manager` node for Node-RED. The node runs AWS Secrets Manager operations with the AWS SDK for JavaScript v3. It needs Node-RED 5 or newer and Node.js 24 or newer.

> **Requires the core package [`@pauldeng/node-red-contrib-aws`](https://www.npmjs.com/package/@pauldeng/node-red-contrib-aws).** This package has only the `aws3-secrets-manager` node. The AWS configuration node (`aws3-config`), which holds the region, the endpoint, and the credentials, is in the core package. Install both packages, then restart Node-RED. Without the core package, the node cannot run.

> **Warning:** Do not connect a Debug node to a node that reads a secret value. Debug nodes show secret values in the Debug sidebar. If `createSecret` or `putSecretValue` fails, a Catch node receives the original message, with the secret value in `msg.payload`. In the Catch flow, use only `msg.error`.

## Install

Install the core package and this package in your Node-RED user directory (for example `~/.node-red`), then restart Node-RED:

```
npm install @pauldeng/node-red-contrib-aws @pauldeng/node-red-contrib-aws-secrets-manager
```

With the Palette Manager (Menu, Manage palette, Install), install `@pauldeng/node-red-contrib-aws` first, then `@pauldeng/node-red-contrib-aws-secrets-manager`. Then restart Node-RED. If the core package comes only as a dependency of this package, the configuration node is not available until the restart.

## Operations

| Operation        | Purpose                          |
| ---------------- | -------------------------------- |
| `getSecretValue` | Read a secret.                   |
| `createSecret`   | Create a secret.                 |
| `putSecretValue` | Store a new version of a secret. |
| `describeSecret` | Read the metadata of a secret.   |
| `listSecrets`    | List the secrets.                |
| `deleteSecret`   | Delete a secret.                 |

For `getSecretValue`, the Output field selects the secret (`value`, the default) or the complete response (`response`). When Output is `value`, the Parse JSON field parses a text secret as JSON.

The node does not log secret values and does not show them in its status. The help text of the node (in the Node-RED editor sidebar) has the input keys and the error codes. The package has the example flow `01-create-and-get-secret`.

## Settings

The Read from, Write to, Concurrency, Queue limit, Override, Credentials, and Timeout fields are the same in every service node. Read [Settings of every service node](https://github.com/pauldeng/node-red-contrib-aws/blob/main/README.md#settings-of-every-service-node).

For this node, the resource value is the Secret field. If Override is off, a message with another `SecretId` fails with `INVALID_INPUT`. For `createSecret`, the Secret field sets `Name`. The operation `listSecrets` does not use the Secret field.

## Documentation

- [Root README](https://github.com/pauldeng/node-red-contrib-aws/blob/main/README.md)
- [Troubleshooting](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/TROUBLESHOOTING.md)
- [Architecture](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/ARCHITECTURE.md)

## Security

You are responsible for a secure setup: least-privilege AWS credentials, `adminAuth` and HTTPS for the editor, `credentialSecret` for the stored credentials, and no secret data in Debug nodes of production flows. Read [Your Responsibilities](https://github.com/pauldeng/node-red-contrib-aws/blob/main/SECURITY.md#your-responsibilities) before you use it in production.

## License

[MIT](https://github.com/pauldeng/node-red-contrib-aws/blob/main/LICENSE)

The node icon (`nodes/icons/`) is the AWS Secrets Manager icon from the [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/). Amazon Web Services, Inc. owns it. The MIT license does not apply to it. Read [NOTICE](NOTICE.md).
