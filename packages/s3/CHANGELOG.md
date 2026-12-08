# Changelog

## 0.1.0 - not yet published

First release. This package has the `aws3-s3` node.

- The `aws3-s3` node has six operations: `listBuckets`, `createBucket`, `putObject`, `getObject`, `deleteObject`, and `listObjectsV2`.
- The Bucket field is set in the node for each operation except `listBuckets`. A message cannot choose another bucket.
- `getObject` returns `Body` as a Buffer. Max size (default 10 MB, up to 100 MB) limits the object. A larger object fails with `TOO_LARGE`.
- `listObjectsV2` reads one page, or all pages with All pages, up to Max pages. More pages fail with `PAGE_LIMIT`.
- The settings of the core package: Read from, Write to, Concurrency, Queue limit, Credentials, and Timeout.
- Example flow: `01-list-buckets`.
- The node icon is an AWS Architecture Icon. It is not under the MIT license. Read [NOTICE](NOTICE.md).
