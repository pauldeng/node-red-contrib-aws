# @pauldeng/node-red-contrib-aws

This package has the `aws3-config` configuration node for Node-RED. It also has the API for the AWS service packages. It uses the AWS SDK for JavaScript v3. It needs Node-RED 5 or newer and Node.js 24 or newer.

This package has no service node. Install it with a service package, for example `@pauldeng/node-red-contrib-aws-dynamodb`, `@pauldeng/node-red-contrib-aws-secrets-manager`, or `@pauldeng/node-red-contrib-aws-s3`.

## Install

Run this command in your Node-RED user directory:

```
npm install @pauldeng/node-red-contrib-aws @pauldeng/node-red-contrib-aws-dynamodb
```

Then restart Node-RED. If you use the Palette Manager, restart Node-RED after each install. The service node cannot select a configuration node before the restart.

## The aws3-config node

The node stores the region, an optional endpoint, the credentials, and the retry settings. All `aws3-*` nodes that select it use its AWS clients. They share one client for each AWS service. A node with its own credentials (Credentials is a named profile or access keys) gets a separate client.

- **Region:** Necessary.
- **Endpoint:** Optional. An http or https URL, for example a LocalStack URL.
- **Credentials:** The default provider chain (the default), a named profile, or access keys. Node-RED stores access keys as credentials. The exported flow does not contain them.
- **Role ARN, External ID, Session name:** Optional. The node assumes the role with the credentials of the selected mode.
- **Max attempts, Retry mode:** The retry settings of every client. The defaults are 3 and `standard`.
- **Environment variables:** The fields Region, Endpoint, Profile, Role ARN, External ID, and Session name accept a value that is only `${NAME}`. Node-RED replaces it at deploy. An unset variable gives `INVALID_CONFIG`.
- **Credentials of one node:** A service node uses these credentials by default. In the service node, you can select a named profile or access keys for this node only. The region, the endpoint, the retry settings, and the role still come from this node. The node keeps a separate client for it and destroys the client when the service node stops.
- **Test connection:** The button in the dialog calls `GetCallerIdentity` with the values of the dialog. Read [Security](https://github.com/pauldeng/node-red-contrib-aws/blob/main/SECURITY.md) before you use it in production.

## API for service package authors

The package exports `registerService`, `API_VERSION`, `AwsNodeError`, `normalize`, and `parseNumber`. The subpath `@pauldeng/node-red-contrib-aws/test-kit` has test helpers for service packages: `startNodeRed`, `isolatedEnv`, `loadEditorDef`, and `checkService`. The template `templates/service-node.html` is the start of the editor part. The command `node-red-aws-check` checks a service package. Start from the template [packages/example](https://github.com/pauldeng/node-red-contrib-aws/tree/main/packages/example) and read its [service package guide](https://github.com/pauldeng/node-red-contrib-aws/blob/main/packages/example/GUIDE.md).

## Documentation

- [Root README](https://github.com/pauldeng/node-red-contrib-aws/blob/main/README.md)
- [Architecture](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/ARCHITECTURE.md)
- [Troubleshooting](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/TROUBLESHOOTING.md)

## License

[MIT](https://github.com/pauldeng/node-red-contrib-aws/blob/main/LICENSE)
