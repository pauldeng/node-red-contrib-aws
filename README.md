# Node-RED nodes for AWS

This project gives Node-RED nodes for Amazon Web Services. The nodes use the AWS SDK for JavaScript v3. They need Node-RED 5 or newer and Node.js 24 or newer.

Each AWS service has its own package and its own palette node. You install only the services that you use. All service nodes share one configuration node, `aws3-config`.

## Packages

| Package                                          | Contents                                                                                 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `@pauldeng/node-red-contrib-aws`                 | The `aws3-config` node and the API for service packages. Every service package needs it. |
| `@pauldeng/node-red-contrib-aws-dynamodb`        | The `aws3-dynamodb` node. It has ten operations.                                         |
| `@pauldeng/node-red-contrib-aws-secrets-manager` | The `aws3-secrets-manager` node. It has six operations.                                  |

## Install

Run this command in your Node-RED user directory (normally `~/.node-red`):

```
npm install @pauldeng/node-red-contrib-aws @pauldeng/node-red-contrib-aws-dynamodb
```

Replace the DynamoDB package with the package of your service. Then restart Node-RED.

You can also use the Palette Manager. Install the core package and the service package. Then restart Node-RED. The Palette Manager loads only the service node when it installs a service package. It does not show a restart message. The service node cannot select a configuration node until Node-RED restarts.

## Quick start

1. Make a DynamoDB table with the name `example` and the string partition key `id`.
2. Select the menu, then Import, then Examples. Open the example flow `01-put-and-get` of the DynamoDB package.
3. Open the `aws3-config` node. Set the Region field to the region of your table.
4. Deploy the flow.
5. Click the Inject button. The Debug sidebar shows the item that the flow wrote and read.

If an operation fails, the Error Debug node shows `msg.error.code`.

## Credentials

The `aws3-config` node has three credential modes:

- **Default provider chain:** The node reads the credentials in the same way as the AWS SDK. The sources are environment variables, the SSO token cache, and a web identity token. They also include `~/.aws/credentials`, `~/.aws/config`, and an ECS or EC2 role. Set `AWS_PROFILE` to select a profile. This mode is the default.
- **Named profile:** You enter the name of a profile. The node reads this profile from `~/.aws/credentials` and `~/.aws/config`.
- **Access keys:** You enter an access key ID, a secret key, and an optional session token. Node-RED stores them as credentials.

In each mode, you can enter a Role ARN. The node then uses the credentials of the mode to assume this role. The External ID and the Session name are optional.

The node also has the settings Max attempts (1 to 10, default 3) and Retry mode (`standard` or `adaptive`). Every AWS client of the node uses them.

The fields Region, Endpoint, Profile, Role ARN, External ID, and Session name accept a value that is only `${NAME}`. Node-RED replaces it with the environment variable `NAME` when you deploy. If the variable is not set, the nodes show `INVALID_CONFIG`.

The button Test connection in the dialog checks the values that are in the dialog, also if you did not save them. It calls `GetCallerIdentity` and shows the account and the ARN, or an error code.

Do not put a secret in a flow. Node-RED does not export the access keys with the flow. After you import a flow, enter the keys again.

To use a local endpoint (for example LocalStack), enter its URL in the Endpoint field. A local endpoint still needs credentials. Set any non-empty values.

## Messages and errors

The node sends `msg.payload` to AWS. `msg.payload` must be a plain object with the keys of the AWS API (a missing or `null` value becomes `{}`). The result is in `msg.payload` of the output message.

If a message fails, the node calls `done(err)`. A Catch node receives the error code in `msg.error.code`.

| Code              | Meaning                                                                        |
| ----------------- | ------------------------------------------------------------------------------ |
| `NO_CONFIG`       | The node has no `aws3-config` node, or the configuration node is closed.       |
| `INVALID_CONFIG`  | The configuration of the node is not valid.                                    |
| `INVALID_INPUT`   | `msg.payload` is not a plain object.                                           |
| `TIMEOUT`         | The operation was not complete before the time limit.                          |
| `PAGE_LIMIT`      | A DynamoDB query or scan has more pages than Max pages.                        |
| `PARSE_ERROR`     | With Output `value` and Parse JSON on, the secret is binary or not valid JSON. |
| AWS error name    | AWS rejected the request, for example `ResourceNotFoundException`.             |
| System error code | A network error occurred, for example `ECONNREFUSED`.                          |
| `AWS_ERROR`       | Any other failure without a code.                                              |

For the causes and the actions, read [Troubleshooting](docs/TROUBLESHOOTING.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md): the design, the core API, and the message lifecycle.
- [Troubleshooting](docs/TROUBLESHOOTING.md): one section for each error code, and the setup problems.
- [Testing](docs/TESTING.md): the test tiers, LocalStack, real AWS, and the IAM policy for tests.
- [Service package guide](docs/SERVICE_PACKAGE.md): how to write a service package in your own repository.
- [Release](docs/RELEASE.md): how to publish the packages.
- [Security](SECURITY.md): how to report a vulnerability, and the rules for sensitive data.
- [Contributing](CONTRIBUTING.md): setup, commands, rules, and pull requests.
- [Agent guide](AGENTS.md): the rules for contributors and AI agents.
- The help text of each node (in the Node-RED editor sidebar) has the details of the operations.

## License

[MIT](LICENSE). The node icons in `packages/*/nodes/icons/` are icons from the [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/). Amazon Web Services, Inc. owns them. The MIT license does not apply to them.
