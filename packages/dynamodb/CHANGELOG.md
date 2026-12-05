# Changelog

## Unreleased

This package has the `aws3-dynamodb` node with ten operations.

- Fixed the example flow `01-put-and-get`. Its Inject node had no `repeat`, `crontab`, `once`, `onceDelay`, and `topic` properties, so the editor showed the node as not valid after the import. The flow now imports without an error. The `get` of the example reads with `ConsistentRead`, so it finds the item that the `put` wrote. The nodes of the example are also farther apart, so they do not cover each other.
- The editor marks a Table value that is set and is not a string (the field `table`). The runtime gives `INVALID_CONFIG` for it.
- The peer dependency on the core package is `^0.1.0`. The editor builds the Operation select and the rows from one `OPERATIONS` table. The saved properties and the behavior do not change.
- The node icon is the Amazon DynamoDB icon of the AWS Architecture Icons.
- Added the settings Read from, Write to, Concurrency, Queue limit, Override, and Credentials. They are from the core package.
- Breaking change before 1.0: if the node has a Table value, a message with another `TableName` fails with `INVALID_INPUT`. Turn on Override to get the old behavior. The batch and transact operations are not checked, because they name the tables inside the input.
- The All pages field converts each page when it arrives. The output does not change.
- Added the `aws3-dynamodb` node. It uses the DynamoDB document client.
- Added the `get` operation to read one item.
- Added the `put` operation to write one item.
- Added the example flow `01-put-and-get`. It writes an item and then reads the item.
- Added the operations `update`, `delete`, `query`, `scan`, `batchGet`, `batchWrite`, `transactGet`, and `transactWrite`.
- Added the All pages and Max pages fields for `query` and `scan`. The All pages field must be `true`, `false`, or not present (the same as `false`). Any other saved value, for example the string `"true"`, fails with `INVALID_CONFIG`.
- The All pages field stops at a response with no `LastEvaluatedKey` or an empty `LastEvaluatedKey`. If the last permitted response has a `LastEvaluatedKey` that is not empty, the message fails with `PAGE_LIMIT`. This error does not mean that more items are present.
- The `batchGet` and `batchWrite` operations return `UnprocessedKeys` and `UnprocessedItems` with their Sets. A retry writes the same types. The output of these two operations has no other conversion than the removal of `$metadata`.
