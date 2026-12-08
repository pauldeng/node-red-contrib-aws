# Changelog

## 0.1.1 - 2026-12-08

- The README states that this package adds no node to the palette, lists the available service packages, and shows how to install them with the core package. The `package.json` description and the help of `aws3-config` tell the user to install a service package for the AWS operations.
- The editor template `templates/service-node.html`: the help of a service node states that it requires the core package.

## 0.1.0 - 2026-12-08

First release. This package has the `aws3-config` node and the API for service packages.

- `aws3-config` node: region, optional endpoint (for example LocalStack), Max attempts (1 to 10, default 3), and Retry mode (`standard` or `adaptive`).
- Credentials: the default provider chain, a named profile, or access keys in Node-RED credentials. Optional Role ARN, External ID, and Session name: the node assumes the role with the credentials of the mode.
- A field that is only `${NAME}` gets the value of an environment variable at deploy.
- The button Test connection calls `GetCallerIdentity` with the values of the dialog.
- The configuration node owns the SDK clients and destroys them when it stops.
- `registerService` registers a service node. Core does the configuration check, the time limit, the concurrency limit (`maxConcurrent`, default 10) and the queue (`queueLimit`, default 1000), the input and output properties (`inProp`, `outProp`), the resource lock (`allowOverride`), the credentials of a node (`credSource`), the status, and the error codes.
- `AwsNodeError`: each failed message has a code in `msg.error.code`. Read [Troubleshooting](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/TROUBLESHOOTING.md).
- `normalize`, `parseNumber`, and `API_VERSION` (1) for service packages.
- The editor template `templates/service-node.html` for service packages.
- The test kit `@pauldeng/node-red-contrib-aws/test-kit` and the command `node-red-aws-check` for authors of service packages.
