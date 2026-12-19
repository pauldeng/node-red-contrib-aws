# Changelog

## 0.1.3 - 2026-12-19

- The README has a Security section. It links to Your Responsibilities in `SECURITY.md`: what the user must do for a secure setup.
- AWS SDK 3.1194.0.
- The dialog: Override is directly below Table, and the Operation select has the width of the other fields.
- The example `01-put-and-get` no longer says that a put works on a table with a sort key.

## 0.1.2 - 2026-12-15

- AWS SDK 3.1190.0.
- The dialog: the same All pages and Max pages rows as S3, Timeout after Write to, and the hint "Uses: ..." for the credentials of the AWS node.
- The help explains concurrency, the queue and the timeout, Override, the credentials of the node, and manual paging, with examples and links. The property lists show correctly again.

## 0.1.1 - 2026-12-08

- The README, the `package.json` description, and the node help state that this package requires the core package `@pauldeng/node-red-contrib-aws`. The install command installs both packages.

## 0.1.0 - 2026-12-08

First release. This package has the `aws3-dynamodb` node.

- The `aws3-dynamodb` node uses the DynamoDB document client. It has ten operations: `get`, `put`, `update`, `delete`, `query`, `scan`, `batchGet`, `batchWrite`, `transactGet`, and `transactWrite`.
- `query` and `scan` can read all pages (All pages, up to Max pages). More pages fail with `PAGE_LIMIT`.
- If the node has a Table value, a message with another `TableName` fails with `INVALID_INPUT`. Turn on Override to let the message choose the table.
- The settings of the core package: Read from, Write to, Concurrency, Queue limit, Override, Credentials, and Timeout.
- Example flows: `01-put-and-get`, `02-update-item`, `03-query`, and `04-scan`.
- The node icon is an AWS Architecture Icon. It is not under the MIT license. Read [NOTICE](NOTICE.md).
