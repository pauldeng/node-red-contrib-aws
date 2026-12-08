# @pauldeng/node-red-contrib-aws-s3

Node-RED node for Amazon S3. It runs one S3 operation for each message, with the AWS configuration node (`aws3-config`) of `@pauldeng/node-red-contrib-aws`.

## Install

Install it in your Node-RED user directory, or from the Palette Manager:

```
npm install @pauldeng/node-red-contrib-aws-s3
```

Restart Node-RED after each install and each removal. The configuration node (`aws3-config`) appears in the editor only after the restart.

Users must install only packages that they trust. A package runs in the Node-RED process with all its rights.

## Operations

| Operation       | Input keys (node field)                                               | Kind                   | AWS API                                                                                 |
| --------------- | --------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------- |
| `listBuckets`   | none                                                                  | one call               | [ListBuckets](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListBuckets.html)     |
| `createBucket`  | `Bucket` (Bucket field)                                               | one call               | [CreateBucket](https://docs.aws.amazon.com/AmazonS3/latest/API/API_CreateBucket.html)   |
| `putObject`     | `Bucket` (Bucket field), `Key` (Key field), `Body`                    | one call               | [PutObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_PutObject.html)         |
| `getObject`     | `Bucket` (Bucket field), `Key` (Key field)                            | reads the whole body   | [GetObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html)         |
| `deleteObject`  | `Bucket` (Bucket field), `Key` (Key field)                            | one call               | [DeleteObject](https://docs.aws.amazon.com/AmazonS3/latest/API/API_DeleteObject.html)   |
| `listObjectsV2` | `Bucket` (Bucket field), `Prefix` (Prefix field), `ContinuationToken` | one page, or all pages | [ListObjectsV2](https://docs.aws.amazon.com/AmazonS3/latest/API/API_ListObjectsV2.html) |

- The Bucket is set in the node and is required. A message cannot choose another bucket, and Override is not available.
- If the node has a Key or a Prefix, a message with another value fails with `INVALID_INPUT`. If the node field is empty, the message gives the value.
- `getObject` returns `Body` as a Buffer. The whole object is read into memory, so Max size (default 10 MB, up to 100 MB) limits it. A larger object fails with `TOO_LARGE`.
- `listObjectsV2` reads one page by default. With All pages on, it reads each page up to Max pages (1 to 100, default 10). More pages than that fail with `PAGE_LIMIT`.

## Error codes

Each failed message goes to a Catch node with `msg.error.code`:

- `NO_CONFIG`, `INVALID_CONFIG`, `INVALID_INPUT`, `QUEUE_FULL`, `TIMEOUT`: from the core package.
- `TOO_LARGE`: `getObject`, the object is larger than Max size.
- `PAGE_LIMIT`: `listObjectsV2` with All pages, more pages than Max pages.
- The S3 error name, for example `NoSuchBucket` or `NoSuchKey`, or a system code such as `ECONNREFUSED`.

## Example

Import the example from the Node-RED menu (Import > Examples > `@pauldeng/node-red-contrib-aws-s3`). It lists the buckets of the account.

## Development

This package is part of the [node-red-contrib-aws](https://github.com/pauldeng/node-red-contrib-aws) monorepo. Its tests are in the `test/` folder of the repository. Refer to [Testing](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/TESTING.md).

## License

MIT. See LICENSE.

The node icon (`nodes/icons/`) is the Amazon S3 icon from the [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/). Amazon Web Services, Inc. owns it. The MIT license does not apply to it. Read [NOTICE](NOTICE.md).
