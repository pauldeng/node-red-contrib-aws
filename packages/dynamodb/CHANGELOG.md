# Changelog

## 0.1.0 - not yet published

First release. This package has the `aws3-dynamodb` node.

- The `aws3-dynamodb` node uses the DynamoDB document client. It has ten operations: `get`, `put`, `update`, `delete`, `query`, `scan`, `batchGet`, `batchWrite`, `transactGet`, and `transactWrite`.
- `query` and `scan` can read all pages (All pages, up to Max pages). More pages fail with `PAGE_LIMIT`.
- If the node has a Table value, a message with another `TableName` fails with `INVALID_INPUT`. Turn on Override to let the message choose the table.
- The settings of the core package: Read from, Write to, Concurrency, Queue limit, Override, Credentials, and Timeout.
- Example flows: `01-put-and-get`, `02-update-item`, `03-query`, and `04-scan`.
- The node icon is an AWS Architecture Icon. It is not under the MIT license. Read [NOTICE](NOTICE.md).
