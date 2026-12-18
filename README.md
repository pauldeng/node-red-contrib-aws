# Node-RED nodes for AWS

Node-RED nodes for Amazon Web Services on the AWS SDK for JavaScript v3, with an extensible architecture: each AWS service is its own package.

- **One package for each service.** Each AWS service has its own package and its own palette node. You install only the services that you use.
- **One shared core.** All service nodes share one configuration node, `aws3-config`, and its credentials, retries, and clients.
- **Add a service.** A new service package is one runtime file and one editor file on the public API `registerService` of the core package. You can write it in your own repository. Copy the template [packages/example](packages/example/README.md) to start. Its [service package guide](packages/example/GUIDE.md) tells how to write, test, and publish it.

The nodes need Node-RED 5 or newer and Node.js 24 or newer.

## Packages

| Package                                          | Contents                                                                                 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `@pauldeng/node-red-contrib-aws`                 | The `aws3-config` node and the API for service packages. Every service package needs it. |
| `@pauldeng/node-red-contrib-aws-dynamodb`        | The `aws3-dynamodb` node. It has ten operations.                                         |
| `@pauldeng/node-red-contrib-aws-secrets-manager` | The `aws3-secrets-manager` node. It has six operations.                                  |
| `@pauldeng/node-red-contrib-aws-s3`              | The `aws3-s3` node. It has six operations.                                               |

## Install

Run this command in your Node-RED user directory (normally `~/.node-red`):

```
npm install @pauldeng/node-red-contrib-aws @pauldeng/node-red-contrib-aws-dynamodb
```

Replace the DynamoDB package with the package of your service. Then restart Node-RED.

You can also use the Palette Manager. Install the core package and the service package. Then restart Node-RED. The Palette Manager loads only the service node when it installs a service package. It does not show a restart message. The service node cannot select a configuration node until Node-RED restarts.

Before you use the nodes in production, read [Your Responsibilities](SECURITY.md#your-responsibilities) for a secure setup.

## Quick start

1. Make a DynamoDB table with the name `example` and the string partition key `id`, with no sort key.
2. Select the menu, then Import, then Examples. Open the example flow `01-put-and-get` of the DynamoDB package.
3. Open the `aws3-config` node. Set the Region field to the region of your table.
4. Deploy the flow.
5. Click the Inject button. The Debug sidebar shows the item that the flow wrote and read.

If an operation fails, the node that failed shows the error code in its status, and the Debug sidebar shows the error from that node. To handle errors in the flow, add a Catch node.

## Credentials of the aws3-config node

The `aws3-config` node has three credential modes:

- **Default chain (env, ~/.aws, SSO, IAM role):** The node reads the credentials in the same way as the AWS SDK. The sources are environment variables, the SSO token cache, a web identity token, `~/.aws/credentials`, `~/.aws/config`, and an ECS or EC2 role. Set `AWS_PROFILE` to select a profile. This mode is the default.
- **Named profile (~/.aws):** You enter the name of a profile. The node reads this profile from `~/.aws/credentials` and `~/.aws/config`.
- **Access keys (stored in Node-RED):** You enter an access key ID, a secret key, and an optional session token. Node-RED stores them as credentials.

In each mode, you can enter a Role ARN. The node then uses the credentials of the mode to assume this role. The External ID and the Session name are optional.

The settings Max attempts (1 to 10, default 3) and Retry mode (`standard` or `adaptive`) apply to every AWS client of the node.

The fields Region, Endpoint, Profile, Role ARN, External ID, and Session name accept a value that is only `${NAME}`. Node-RED replaces it with the environment variable `NAME` when you deploy. If the variable is not set, the nodes show `INVALID_CONFIG`.

The button Test connection checks the values in the dialog, also if you did not save them. It calls `GetCallerIdentity` and shows the account and the ARN, or an error code.

Do not put a secret in a flow. Node-RED does not export the access keys with the flow. After you import a flow, enter the keys again.

To use a local endpoint (for example LocalStack), enter its URL in the Endpoint field. A local endpoint still needs credentials. Set any non-empty values.

## Settings of every service node

Each service node has these settings in addition to its operation fields:

- **Read from, Write to:** The `msg` properties for the input and the result. The default is `payload` for both. The node reads and writes only plain objects and arrays, not getters, setters, or class instances. A message that does not fit fails with `INVALID_INPUT`.
- **Concurrency, Queue limit:** The node runs up to 10 messages at the same time (1 to 1000). More messages wait in a queue of up to 1000 messages (0 to 100000). The output order can differ from the input order. If the queue is full, the message fails with `QUEUE_FULL`.
- **Override:** By default, a node that has a resource value (for example Table or Secret) rejects a message that names another resource. The message fails with `INVALID_INPUT`. Turn on Override to let the message win. S3 has no Override: the bucket is where the request goes.
- **Credentials:** The default is `From the AWS node`. You can give the node a named profile or access keys. The region, the endpoint, the retry settings, and the role still come from the `aws3-config` node.
- **Timeout:** The time limit for one message, in seconds (1 to 900, default 30). It starts when the message leaves the queue.

## Messages and errors

The node sends the input property (`msg.payload` by default) to AWS. It must be a plain object with the keys of the AWS API (a missing or `null` value becomes `{}`). The result goes to the output property of the message.

If a message fails, the node calls `done(err)`. A Catch node receives the error code in `msg.error.code`.

| Code              | Meaning                                                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `NO_CONFIG`       | The node has no `aws3-config` node, or the configuration node is closed.                                                  |
| `INVALID_CONFIG`  | The configuration of the node is not valid.                                                                               |
| `INVALID_INPUT`   | The input is not a plain object, the message has another resource (Override is off), or the node cannot write the result. |
| `QUEUE_FULL`      | The queue has the number of messages of Queue limit.                                                                      |
| `TIMEOUT`         | The operation was not complete before the time limit.                                                                     |
| `PAGE_LIMIT`      | A DynamoDB query or scan, or an S3 `listObjectsV2`, has more pages than Max pages.                                        |
| `PARSE_ERROR`     | With Output `value` and Parse JSON on, the secret is binary or not valid JSON.                                            |
| `TOO_LARGE`       | An S3 `getObject` object is larger than Max size.                                                                         |
| AWS error name    | AWS rejected the request, for example `ResourceNotFoundException`.                                                        |
| System error code | A network error occurred, for example `ECONNREFUSED`.                                                                     |
| `AWS_ERROR`       | Any other failure without a code, or an S3 object body that is longer or shorter than its size.                           |

For the causes and the actions, read [Troubleshooting](docs/TROUBLESHOOTING.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md): the design, the core API, and the message lifecycle.
- [Troubleshooting](docs/TROUBLESHOOTING.md): one section for each error code, and the setup problems.
- [Testing](docs/TESTING.md): the test tiers, LocalStack, real AWS, and the IAM policy for tests.
- [Example service package](packages/example/README.md): the template for a new service package, with its [guide](packages/example/GUIDE.md), [checklist](packages/example/CHECKLIST.md), and [agent guide](packages/example/AGENTS.md).
- [Release](docs/RELEASE.md): how to publish the packages.
- [Security](SECURITY.md): your responsibilities for a secure setup, how to report a vulnerability, and the rules for sensitive data.
- [Contributing](CONTRIBUTING.md): setup, commands, rules, and pull requests.
- [Agent guide](AGENTS.md): the rules for contributors and AI agents.
- The help text of each node (in the Node-RED editor sidebar) has the details of the operations.

## License

[MIT](LICENSE). The node icons in `packages/*/nodes/icons/` are icons from the [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/). Amazon Web Services, Inc. owns them. The MIT license does not apply to them. Read [NOTICE](NOTICE.md).
