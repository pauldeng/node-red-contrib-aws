# Security Policy

## Supported Versions

Security fixes are for the latest published version of each package:

- `@pauldeng/node-red-contrib-aws`
- `@pauldeng/node-red-contrib-aws-dynamodb`
- `@pauldeng/node-red-contrib-aws-secrets-manager`
- `@pauldeng/node-red-contrib-aws-s3`

The four packages have the same version. Before version 1.0.0, a fix is always in a new minor or patch version of the latest line.

## Report a Vulnerability

Report a security problem in private. Use GitHub Security Advisories of this repository:

<https://github.com/pauldeng/node-red-contrib-aws/security/advisories>

Do not open a public issue for a suspected credential exposure, a way to run code, a data leak, or a bypass of a check. Do not put a real AWS key in a report.

## Sensitive Data Rules

- AWS access keys, secret keys, and session tokens stay in Node-RED credentials or in the AWS provider chain (environment, profile, role). They never go in a flow, an example, a fixture, a log, a node status, or an error message.
- Debug nodes show the whole message. A message that holds a secret value (for example the result of Secrets Manager) shows that value in the Debug sidebar and in the log. Do not leave such a Debug node in a production flow.
- A custom endpoint receives the request data, the access key ID, and the session token. Use only an endpoint that you trust (for example LocalStack on your own machine).
- The AWS SDK writes its warnings, for example "Credential refresh failed", to the Node-RED log through the `aws3-config` node. The warning text comes from the SDK. It can contain the endpoint host, an account ID, an ARN, or other text of the credential source. This project does not change or filter it. Limit the access to the Node-RED log.
- A service node can have its own access keys (Node-RED credentials, like `aws3-config`) or a named profile. A message cannot change them. The keys of a node are not in the flow file and not in a log. The resource lock stops a message from naming another table or secret than the node. Turn on Override only if you trust the senders of the messages. The lock does not cover the batch and transact operations of DynamoDB. Use an IAM policy to limit them.
- Run Node-RED in production with `adminAuth` and HTTPS. When you deploy, the editor sends the credentials to the Node-RED server.
- The button Test connection of `aws3-config` sends the values of the dialog to `POST aws3-config/test`. The values are the region, the endpoint, the profile, the role, the retry settings, and the credentials that the user typed. The request uses the channel of the deploy: the same origin, the bearer token of the editor, and the permission `flows.write` (the permission to deploy).
  - The browser encrypts the request only if you serve Node-RED over HTTPS.
  - Without `adminAuth`, every client that can reach the editor port can call the route.
  - The server accepts only JSON, checks the `Origin` header, and limits the body to 16 kB.
  - The server checks the type of each field. It runs one test for each configuration at a time and at most 4 tests in total.
  - A reverse proxy must keep the `Host` header of the editor request. If it changes the header, the `Origin` check fails.
  - The response has `Cache-Control: no-store`. The server does not log or echo the request.
  - Exception: if the body is not valid JSON, the parser of Node-RED answers before the route. Outside production, its error page can show a short part of the body to the sender. This is the same for every admin route.
  - The temporary STS client that holds the credentials is destroyed after the call.
- For an unchanged password, the server reads the credentials of the deployed `aws3-config` node with the same id. It signs the request with them. The endpoint in the dialog receives the access key ID, the session token, and the signature. It does not receive the secret key. A user with the permission `flows.write` can choose that endpoint. A user with this permission can do the same with a deploy. Give this permission only to users that you trust with the stored credentials.
- A field that is only `${NAME}` is replaced with the environment variable of the Node-RED process. The deploy and the test request do the same, and the test request reads only through a deployed `aws3-config` node, so the setting `envVarExcludes` of Node-RED applies. A user with `flows.write` can send the value of a variable to an endpoint of their choice. Do not keep a secret in a variable that these users must not read.
- The credentials for the tests on real AWS stay in the files `mise.local.toml` and `mise.aws-real.local.toml`. Git ignores them. Never commit them. Use an IAM user with only the policy in [Testing](docs/TESTING.md).
