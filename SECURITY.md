# Security Policy

## Supported Versions

Security fixes are for the latest published version of each package:

- `@pauldeng/node-red-contrib-aws`
- `@pauldeng/node-red-contrib-aws-dynamodb`
- `@pauldeng/node-red-contrib-aws-secrets-manager`

The three packages have the same version. Before version 1.0.0, a fix is always in a new minor or patch version of the latest line.

## Report a Vulnerability

Report a security problem in private. Use GitHub Security Advisories of this repository:

<https://github.com/pauldeng/node-red-contrib-aws/security/advisories>

Do not open a public issue for a suspected credential exposure, a way to run code, a data leak, or a bypass of a check. Do not put a real AWS key in a report.

## Sensitive Data Rules

- AWS access keys, secret keys, and session tokens stay in Node-RED credentials or in the AWS provider chain (environment, profile, role). They never go in a flow, an example, a fixture, a log, a node status, or an error message.
- Debug nodes show the whole message. A message that holds a secret value (for example the result of Secrets Manager) shows that value in the Debug sidebar and in the log. Do not leave such a Debug node in a production flow.
- A custom endpoint receives the request data, the access key ID, and the session token. Use only an endpoint that you trust (for example LocalStack on your own machine).
- Run Node-RED in production with `adminAuth` and HTTPS. When you deploy, the editor sends the credentials to the Node-RED server.
- The credentials for the tests on real AWS stay in the files `mise.local.toml` and `mise.aws-real.local.toml`. Git ignores them. Never commit them. Use an IAM user with only the policy in [Testing](docs/TESTING.md).
