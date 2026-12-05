# @pauldeng/node-red-contrib-aws-dynamodb

This package has the `aws3-dynamodb` node for Node-RED. The node runs Amazon DynamoDB operations with the AWS SDK for JavaScript v3 document client. Items are plain JavaScript objects. It needs Node-RED 5 or newer and Node.js 24 or newer.

## Install

Run this command in your Node-RED user directory:

```
npm install @pauldeng/node-red-contrib-aws @pauldeng/node-red-contrib-aws-dynamodb
```

Then restart Node-RED. If you use the Palette Manager, install the core package too. Then restart Node-RED after each install. The node cannot select a configuration node before the restart.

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

For `query` and `scan`, the All pages field reads every page. The Max pages field limits the requests. If more pages remain, the message fails with `PAGE_LIMIT`. The batch operations do not retry. They return `UnprocessedItems` and `UnprocessedKeys`.

## Settings of the node

Each node has these settings in addition to the operation fields:

- **Read from, Write to:** The `msg` properties for the input and the result. The default is `payload` for both.
- **Concurrency, Queue limit:** The node runs up to 10 messages at the same time (1 to 1000). More messages wait in a queue of up to 1000 messages (0 to 100000). If the queue is full, the message fails with `QUEUE_FULL`.
- **Override:** If the node has a Table value (the Table field of the node), a message that has another value fails with `INVALID_INPUT`. This is the default. Turn on Override to let the message win.
- **Credentials:** The node uses the credentials of the `aws3-config` node by default. You can give the node a named profile or access keys. The region, the endpoint, the retry settings, and the role come from the `aws3-config` node.

The Override lock does not apply to the batch and transact operations. They name the tables inside the input.

The help text of the node (in the Node-RED editor sidebar) has the input keys, the limits, and the error codes. The package has the example flow `01-put-and-get`.

## Documentation

- [Root README](https://github.com/pauldeng/node-red-contrib-aws/blob/main/README.md)
- [Troubleshooting](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/TROUBLESHOOTING.md)
- [Architecture](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/ARCHITECTURE.md)

## License

[MIT](https://github.com/pauldeng/node-red-contrib-aws/blob/main/LICENSE)

The node icon (`nodes/icons/`) is the Amazon DynamoDB icon from the [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/). Amazon Web Services, Inc. owns it. The MIT license does not apply to it.
