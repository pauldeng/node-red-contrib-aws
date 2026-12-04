# Changelog

## Unreleased

This package has the `aws3-config` node and the `registerService` function for service packages.

- Added the `aws3-config` configuration node. It stores the region. You can also set an endpoint.
- Added two credential modes: the default provider chain and access keys.
- Added `registerService` to register a service node. It checks the configuration and runs each operation with a time limit.
- Added `AwsNodeError`. When a message fails, a Catch node receives an error with a code in `msg.error.code`.
- When a service node stops, it cancels the messages that are not complete. Those messages do not go to a Catch node. The node disregards each message that reaches it after it stops.
- When Node-RED starts the configuration node again, the new node makes new clients. When the configuration node stops, it closes its clients. After that, a call to `client()` fails with `NO_CONFIG`.
- Added the editor template `templates/service-node.html` for authors of service packages. A service package lists the core package in `peerDependencies` only, not in `"node-red".dependencies`.
