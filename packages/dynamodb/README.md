# @pauldeng/node-red-contrib-aws-dynamodb

This package has the `aws3-dynamodb` node for Node-RED. The node runs Amazon DynamoDB operations with the AWS SDK for JavaScript v3 document client. Items are plain JavaScript objects. It needs Node-RED 5 or newer and Node.js 24 or newer.

> **Requires the core package [`@pauldeng/node-red-contrib-aws`](https://www.npmjs.com/package/@pauldeng/node-red-contrib-aws).** This package has only the `aws3-dynamodb` node. The AWS configuration node (`aws3-config`), which holds the region, the endpoint, and the credentials, is in the core package. Install both packages, then restart Node-RED. Without the core package, the node cannot run.

## Install

Install the core package and this package in your Node-RED user directory (for example `~/.node-red`), then restart Node-RED:

```
npm install @pauldeng/node-red-contrib-aws @pauldeng/node-red-contrib-aws-dynamodb
```

With the Palette Manager (Menu, Manage palette, Install), install `@pauldeng/node-red-contrib-aws` first, then `@pauldeng/node-red-contrib-aws-dynamodb`. Then restart Node-RED. If the core package comes only as a dependency of this package, the configuration node is not available until the restart.

## Operations

| Operation       | Purpose                                     |
| --------------- | ------------------------------------------- |
| `get`           | Read one item.                              |
| `put`           | Write one item.                             |
| `update`        | Change the attributes of one item.          |
| `delete`        | Delete one item.                            |
| `query`         | Read the items that have one partition key. |
| `scan`          | Read the items of a table or an index.      |
| `batchGet`      | Read up to 100 items.                       |
| `batchWrite`    | Put or delete up to 25 items.               |
| `transactGet`   | Read up to 100 items in one transaction.    |
| `transactWrite` | Write up to 100 items in one transaction.   |

For `query` and `scan`, the All pages field reads every page. The Max pages field (1 to 1000, default 10) limits the requests. If more pages remain, the message fails with `PAGE_LIMIT`. The batch operations do not retry. They return `UnprocessedItems` and `UnprocessedKeys`.

## Settings

The Read from, Write to, Concurrency, Queue limit, Override, Credentials, and Timeout fields are the same in every service node. Read [Settings of every service node](https://github.com/pauldeng/node-red-contrib-aws/blob/main/README.md#settings-of-every-service-node).

For this node, the resource value is the Table field. If Override is off, a message with another `TableName` fails with `INVALID_INPUT`. This lock does not apply to the batch and transact operations. They name the tables inside the input.

The help text of the node (in the Node-RED editor sidebar) has the input keys, the limits, and the error codes. The package has these example flows (Import, Examples in the Node-RED menu):

- `01-put-and-get`: put one item, then get it.
- `02-update-item`: change an item with an update expression, with `ExpressionAttributeNames` for reserved words.
- `03-query`: read the items of one partition key in a sort key range (a table with a sort key).
- `04-scan`: read the table with a filter (one page by default).

## Documentation

- [Root README](https://github.com/pauldeng/node-red-contrib-aws/blob/main/README.md)
- [Troubleshooting](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/TROUBLESHOOTING.md)
- [Architecture](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/ARCHITECTURE.md)

## Security

You are responsible for a secure setup: least-privilege AWS credentials, `adminAuth` and HTTPS for the editor, `credentialSecret` for the stored credentials, and no secret data in Debug nodes of production flows. Read [Your Responsibilities](https://github.com/pauldeng/node-red-contrib-aws/blob/main/SECURITY.md#your-responsibilities) before you use it in production.

## License

[MIT](https://github.com/pauldeng/node-red-contrib-aws/blob/main/LICENSE)

The node icon (`nodes/icons/`) is the Amazon DynamoDB icon from the [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/). Amazon Web Services, Inc. owns it. The MIT license does not apply to it. Read [NOTICE](NOTICE.md).
