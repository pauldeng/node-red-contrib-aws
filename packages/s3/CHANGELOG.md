# Changelog

## 0.1.2 - 2026-12-15

- AWS SDK 3.1190.0.
- `getObject` reads the body into one buffer of the object size. A 100 MiB object used about 200 MiB of memory before. A body that is longer or shorter than its size fails with `AWS_ERROR`.
- The dialog: the same All pages and Max pages rows as DynamoDB, Timeout after Write to, and the hint "Uses: ..." for the credentials of the AWS node.
- The help explains Max size, paging, concurrency, the queue, the timeout, and the credentials of the node, with examples and links. The property lists show correctly again.

## 0.1.1 - 2026-12-08

- The README, the `package.json` description, and the node help state that this package requires the core package `@pauldeng/node-red-contrib-aws`. The install command installs both packages.

## 0.1.0 - 2026-12-08

First release. This package has the `aws3-s3` node.

- The `aws3-s3` node has six operations: `listBuckets`, `createBucket`, `putObject`, `getObject`, `deleteObject`, and `listObjectsV2`.
- The Bucket field is set in the node for each operation except `listBuckets`. A message cannot choose another bucket.
- `getObject` returns `Body` as a Buffer. Max size (default 10 MB, up to 100 MB) limits the object. A larger object fails with `TOO_LARGE`.
- `listObjectsV2` reads one page, or all pages with All pages, up to Max pages. More pages fail with `PAGE_LIMIT`.
- The settings of the core package: Read from, Write to, Concurrency, Queue limit, Credentials, and Timeout.
- Example flow: `01-list-buckets`.
- The node icon is an AWS Architecture Icon. It is not under the MIT license. Read [NOTICE](NOTICE.md).
