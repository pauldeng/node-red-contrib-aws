# Changelog

## 0.1.3 - 2026-12-19

- The README has a Security section. It links to Your Responsibilities in `SECURITY.md`: what the user must do for a secure setup.
- AWS SDK 3.1194.0.
- The `aws3-config` dialog: an edit clears the Test connection result, and a reply to a test from before the edit is not shown. A missing profile or access key opens the Connection tab. Max attempts is narrow and shows its range. Role ARN shows an example, and the hint says that External ID and Session name are used only with a Role ARN.
- Each message allocates less: one AbortController instead of two.
- Test kit: `deploy` gives each flow node without `x` and `y` a position, so that Node-RED does not take it for a config node. The layout follows the Node-RED guide: each path on its own row, left to right, and the error paths below.
- The example flows are aligned to the 20 px grid of the editor.
- The template `templates/service-node.html`: the Operation select has the width of the other fields, and the ports have the labels request and response.

## 0.1.2 - 2026-12-15

- AWS SDK 3.1190.0. The SDK keeps cached credentials when a refresh fails. Its warning, for example "Credential refresh failed: ...", now goes to the Node-RED log of the `aws3-config` node. The text comes from the SDK and can contain an endpoint host, an account ID, or an ARN.
- The `aws3-config` dialog: the Test connection result does not repeat "AWS config:". Below External ID and Session name, the hint "Used only with a Role ARN." shows.
- The help of `aws3-config` explains the retry mode, Max attempts, the role fields, the endpoint, named profiles, and `${NAME}` fields, with examples and links. The property lists of the help show correctly again.
- The editor template `templates/service-node.html`: the Credentials hint "Uses: ...", Timeout after Write to, and the new help sections.
- `node-red-aws-check` fails on an indented help property line, because Node-RED then shows it as text.
- New example flow `01-aws-config`.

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
