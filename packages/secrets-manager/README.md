# @pauldeng/node-red-contrib-aws-secrets-manager

This package has the `aws3-secrets-manager` node for Node-RED. The node runs AWS Secrets Manager operations with the AWS SDK for JavaScript v3. It needs Node-RED 5 or newer and Node.js 24 or newer.

> **Warning:** Do not connect a Debug node to a node that reads a secret value. Debug nodes show secret values in the Debug sidebar. If `createSecret` or `putSecretValue` fails, a Catch node receives the original message, with the secret value in `msg.payload`. In the Catch flow, use only `msg.error`.

## Install

Run this command in your Node-RED user directory:

```
npm install @pauldeng/node-red-contrib-aws @pauldeng/node-red-contrib-aws-secrets-manager
```

Then restart Node-RED. If you use the Palette Manager, install the core package too. Then restart Node-RED after each install. The node cannot select a configuration node before the restart.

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

## Settings of the node

Each node has these settings in addition to the operation fields:

- **Read from, Write to:** The `msg` properties for the input and the result. The default is `payload` for both.
- **Concurrency, Queue limit:** The node runs up to 10 messages at the same time (1 to 1000). More messages wait in a queue of up to 1000 messages (0 to 100000). If the queue is full, the message fails with `QUEUE_FULL`.
- **Override:** If the node has a Secret value, a message that has another value fails with `INVALID_INPUT`. This is the default. Turn on Override to let the message win.
- **Credentials:** The node uses the credentials of the `aws3-config` node by default. You can give the node a named profile or access keys. The region, the endpoint, the retry settings, and the role come from the `aws3-config` node.

## Documentation

- [Root README](https://github.com/pauldeng/node-red-contrib-aws/blob/main/README.md)
- [Troubleshooting](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/TROUBLESHOOTING.md)
- [Architecture](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/ARCHITECTURE.md)

## License

[MIT](https://github.com/pauldeng/node-red-contrib-aws/blob/main/LICENSE)

The node icon (`nodes/icons/`) is the AWS Secrets Manager icon from the [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/). Amazon Web Services, Inc. owns it. The MIT license does not apply to it.
