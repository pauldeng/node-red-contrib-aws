"use strict";
// The runtime of aws3-s3. Core (registerService) does the rest: the config node, the S3 client, the queue, the
// timeout, the close, the input and output properties, and the error codes.
const {
  S3Client,
  ListBucketsCommand,
  CreateBucketCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  ListObjectsV2Command,
} = require("@aws-sdk/client-s3");
const { registerService, AwsNodeError, normalize, parseNumber } = require("@pauldeng/node-red-contrib-aws");

const MAX_SIZE_DEFAULT = 10 * 1024 * 1024;
const MAX_SIZE_LIMIT = 100 * 1024 * 1024;

// Destination lock. The bucket is where a request goes, so the node property must hold it, and Override is never
// allowed: allowOverride is one switch for every field of the node, so it would also unlock the bucket.
const lockBucket = (config) => {
  if (typeof config.bucket !== "string" || config.bucket === "")
    throw new AwsNodeError("INVALID_CONFIG", "Bucket is required");
  if (config.allowOverride === true)
    throw new AwsNodeError("INVALID_CONFIG", "Override is not allowed: it would let a message choose the bucket");
};

// allPages is a boolean option. Absent means false. A string such as "true" in an imported flow is not accepted:
// it would read one page without an error.
const allPagesOf = (config) => {
  if (config.allPages === undefined) return false;
  if (typeof config.allPages !== "boolean") throw new AwsNodeError("INVALID_CONFIG", "allPages must be true or false");
  return config.allPages;
};

// The editor saves a number as a string, and an imported flow can hold anything: parseNumber checks both.
const maxPagesOf = (config) =>
  parseNumber(config.maxPages, { name: "maxPages", min: 1, max: 100, integer: true, def: 10 });
const maxSizeOf = (config) =>
  parseNumber(config.maxSize, {
    name: "maxSize",
    min: 1,
    max: MAX_SIZE_LIMIT,
    integer: true,
    def: MAX_SIZE_DEFAULT,
  });

// Reads the body into one Buffer of its size: peak memory is the object size, not twice it (transformToByteArray
// keeps the chunks and their join). A body that is longer or shorter than ContentLength is AWS_ERROR.
async function readBody(stream, size) {
  const out = Buffer.allocUnsafe(size); // every byte is written before it is returned
  let offset = 0;
  for await (const chunk of stream) {
    if (offset + chunk.length > size) {
      stream.destroy();
      throw new AwsNodeError("AWS_ERROR", "The object body is longer than its size");
    }
    out.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== size) throw new AwsNodeError("AWS_ERROR", "The object body is shorter than its size");
  return out;
}

// The S3 client puts the bucket in the host name (mybucket.minio). For localhost and a host name without a dot (a
// Docker service such as minio or localstack), that name cannot resolve: put the bucket in the path. The client does so
// for an IP address. Other endpoints keep the default, because some services accept only the host name style.
class PathStyleS3Client extends S3Client {
  constructor(config) {
    const host = config.endpoint && new URL(config.endpoint).hostname;
    super(host && (host === "localhost" || !host.includes(".")) ? { forcePathStyle: true, ...config } : config);
  }
}

module.exports = function (RED) {
  registerService(RED, {
    type: "aws3-s3",
    apiVersion: 1,
    client: PathStyleS3Client,
    operations: {
      listBuckets: { command: ListBucketsCommand },
      createBucket: {
        command: CreateBucketCommand,
        fields: { bucket: "Bucket" },
        validate: lockBucket,
      },
      putObject: {
        command: PutObjectCommand,
        fields: { bucket: "Bucket", key: "Key" },
        validate: lockBucket,
      },
      // run: the body is a stream. Read it to the end, and only when its size is within maxSize.
      getObject: {
        fields: { bucket: "Bucket", key: "Key" },
        validate: (config) => {
          lockBucket(config);
          maxSizeOf(config);
        },
        run: async ({ client, input, config, signal }) => {
          const maxSize = maxSizeOf(config);
          const { Body, ...rest } = await client.send(new GetObjectCommand(input), { abortSignal: signal });
          if (!(rest.ContentLength <= maxSize)) {
            Body.destroy(); // close the connection without reading the body
            throw new AwsNodeError("TOO_LARGE", `The object is larger than Max size (${maxSize} bytes)`);
          }
          return normalize({ ...rest, Body: await readBody(Body, rest.ContentLength) });
        },
      },
      deleteObject: {
        command: DeleteObjectCommand,
        fields: { bucket: "Bucket", key: "Key" },
        validate: lockBucket,
      },
      // run: one page, or every page when All pages is on. Each page is one ListObjectsV2 call.
      listObjectsV2: {
        fields: { bucket: "Bucket", prefix: "Prefix" },
        validate: (config) => {
          lockBucket(config);
          if (allPagesOf(config)) maxPagesOf(config);
        },
        run: async ({ client, input, config, signal }) => {
          if (!allPagesOf(config))
            return normalize(await client.send(new ListObjectsV2Command(input), { abortSignal: signal }));
          // All pages does not return CommonPrefixes: the prefixes of a Delimiter would be lost without an error.
          if (input.Delimiter) throw new AwsNodeError("INVALID_INPUT", "Delimiter needs All pages off");
          const maxPages = maxPagesOf(config);
          const contents = [];
          let token = input.ContinuationToken;
          for (let page = 0; page < maxPages; page++) {
            const out = normalize(
              await client.send(new ListObjectsV2Command({ ...input, ContinuationToken: token }), {
                abortSignal: signal,
              }),
            );
            contents.push(...(out.Contents ?? []));
            token = out.NextContinuationToken;
            if (!out.IsTruncated) return { Contents: contents, KeyCount: contents.length, IsTruncated: false };
          }
          // A static message: never put the bucket or a key in it.
          throw new AwsNodeError("PAGE_LIMIT", "There are more pages than Max pages. Increase Max pages.");
        },
      },
    },
  });
};
module.exports.readBody = readBody; // for the unit test
