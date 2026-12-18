# @pauldeng/node-red-contrib-aws-s3

Node-RED node for Amazon S3. It runs one S3 operation for each message, with the AWS configuration node (`aws3-config`) of `@pauldeng/node-red-contrib-aws`.

> **Requires the core package [`@pauldeng/node-red-contrib-aws`](https://www.npmjs.com/package/@pauldeng/node-red-contrib-aws).** This package has only the `aws3-s3` node. The AWS configuration node (`aws3-config`), which holds the region, the endpoint, and the credentials, is in the core package. Install both packages, then restart Node-RED. Without the core package, the node cannot run.

## Install

Install the core package and this package in your Node-RED user directory (for example `~/.node-red`), then restart Node-RED:

```
npm install @pauldeng/node-red-contrib-aws @pauldeng/node-red-contrib-aws-s3
```

With the Palette Manager (Menu, Manage palette, Install), install `@pauldeng/node-red-contrib-aws` first, then `@pauldeng/node-red-contrib-aws-s3`. Then restart Node-RED. If the core package comes only as a dependency of this package, the configuration node is not available until the restart.

Install only packages that you trust. A package runs in the Node-RED process with all its rights.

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
- With an Endpoint of an IP address, `localhost`, or a host name without a dot (a Docker service such as `minio`), the bucket goes in the path of the URL. With another host name, the SDK normally puts the bucket in the host name (`mybucket.minio.example.com`), so that name must resolve.
- Encryption: prefer SSE-KMS (default encryption with a KMS key on the bucket, or `ServerSideEncryption: "aws:kms"` and `SSEKMSKeyId` in the message). The key stays in AWS. The node accepts `SSECustomerKey` (SSE-C), but then the key is in the message, and Debug nodes and logs can show it.
- `getObject` returns `Body` as a Buffer. The whole object is read into memory, so Max size (default 10 MiB, up to 100 MiB) limits it. A larger object fails with `TOO_LARGE`.
- `listObjectsV2` reads one page by default. With All pages on, it reads each page up to Max pages (1 to 100, default 10). More pages than that fail with `PAGE_LIMIT`. All pages does not return `CommonPrefixes`, so a `Delimiter` with All pages fails with `INVALID_INPUT`: read folders (`CommonPrefixes`) one page at a time.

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

## Security

You are responsible for a secure setup: least-privilege AWS credentials, `adminAuth` and HTTPS for the editor, `credentialSecret` for the stored credentials, and no secret data in Debug nodes of production flows. Read [Your Responsibilities](https://github.com/pauldeng/node-red-contrib-aws/blob/main/SECURITY.md#your-responsibilities) before you use it in production.

## License

MIT. See LICENSE.

The node icon (`nodes/icons/`) is the Amazon S3 icon from the [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/). Amazon Web Services, Inc. owns it. The MIT license does not apply to it. Read [NOTICE](NOTICE.md).
