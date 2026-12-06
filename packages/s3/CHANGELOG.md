# Changelog

## Unreleased

This package has the `aws3-s3` node with six operations.

- Added the `aws3-s3` node with the operations `listBuckets`, `createBucket`, `putObject`, `getObject`, `deleteObject`, and `listObjectsV2`.
- The Bucket field is a destination: it is required, and Override is not allowed. A message cannot choose another bucket.
- `getObject` returns `Body` as a Buffer. Max size (default 10 MB, up to 100 MB) limits the object. A larger object fails with `TOO_LARGE`.
- `listObjectsV2` reads one page, or all pages with All pages, up to Max pages. More pages fail with `PAGE_LIMIT`.
- Added the example flow `01-list-buckets`.
