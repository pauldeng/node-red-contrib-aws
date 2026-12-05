# @pauldeng/node-red-contrib-aws

This package has the `aws3-config` configuration node for Node-RED. It also has the API for the AWS service packages. It uses the AWS SDK for JavaScript v3. It needs Node-RED 5 or newer and Node.js 24 or newer.

This package has no service node. Install it with a service package, for example `@pauldeng/node-red-contrib-aws-dynamodb` or `@pauldeng/node-red-contrib-aws-secrets-manager`.

## Install

Run this command in your Node-RED user directory:

```
npm install @pauldeng/node-red-contrib-aws @pauldeng/node-red-contrib-aws-dynamodb
```

Then restart Node-RED. If you use the Palette Manager, restart Node-RED after each install. The service node cannot select a configuration node before the restart.

## The aws3-configuration node

The node stores the region, an optional endpoint, and the credentials. All `aws3-*` nodes that select it share its AWS clients.

- **Region:** Necessary.
- **Endpoint:** Optional. An http or https URL, for example a LocalStack URL.
- **Credentials:** The default provider chain (the default) or access keys. Node-RED stores access keys as credentials. The exported flow does not contain them.

## API for service package authors

The package exports `registerService`, `API_VERSION`, `AwsNodeError`, `normalize`, and `parseNumber`. The subpath `@pauldeng/node-red-contrib-aws/test-kit` has test helpers for service packages: `startNodeRed`, `isolatedEnv`, `loadEditorDef`, and `checkService`. The template `templates/service-node.html` is the start of the editor part. Read the [service package guide](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/SERVICE_PACKAGE.md).

## Documentation

- [Root README](https://github.com/pauldeng/node-red-contrib-aws/blob/main/README.md)
- [Architecture](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/ARCHITECTURE.md)
- [Troubleshooting](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/TROUBLESHOOTING.md)

## License

[MIT](https://github.com/pauldeng/node-red-contrib-aws/blob/main/LICENSE)
