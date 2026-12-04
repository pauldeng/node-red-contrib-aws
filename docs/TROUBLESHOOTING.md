# Troubleshooting

When a message fails, the service node calls `done(err)`. The error has a code. A Catch node receives the code in `msg.error.code`. The node also shows the code in a red ring status. For an error from AWS or the network, `msg.error.cause` contains the original error. For `getSecretValue`, `createSecret`, and `putSecretValue`, `msg.error.cause` is a replacement error with a fixed message, for example `GetSecretValue failed`. It keeps only the name, the code, the HTTP status code, and the request ID.

To find the cause, connect a Catch node to a Debug node. Set the Debug node to show the complete `msg.error`.

## Error codes

### NO_CONFIG

**Meaning:** The node has no AWS configuration node, or the configuration node is closed.

**Typical causes:**

- The AWS field of the node is empty.
- The selected `aws3-config` node is not in the flow. This occurs after you import a flow without its configuration node.
- A message reached the node while Node-RED stopped the configuration node.

**Action:**

1. Open the node.
2. Select an `aws3-config` node in the AWS field, or add one.
3. Deploy the flow.

### INVALID_CONFIG

**Meaning:** A property of the node or of the configuration node is not valid. The node shows the code at deploy. Each message then fails with this code.

**Typical causes:**

- In `aws3-config`: the region is empty. The endpoint is not an http or https URL, or it has a user name, a password, a query, or a fragment. The credential mode is not `chain` or `keys`. The mode `keys` has no access key ID or no secret key.
- In a service node: the operation is not known. The timeout is not a number from 1 to 900.
- In `aws3-dynamodb`: All pages is not `true` or `false`. Max pages is not an integer from 1 to 1000.
- In `aws3-secrets-manager`: Output is not `value` or `response`. Parse JSON is not `true` or `false`.
- An imported flow has saved values that the editor would not accept. Imported flows do not run the editor validators.

**Action:**

1. Open the node and the configuration node. The editor marks the fields that are not valid.
2. Correct the values.
3. Deploy the flow.

The error message does not show the endpoint or a credential. It names the field.

### INVALID_INPUT

**Meaning:** `msg.payload` is not a plain object.

**Typical causes:**

- An Inject node sends its default payload. This is a number (a timestamp).
- The payload is a string, a number, a Boolean, an array, a Buffer, a Date, a Map, a Set, or a class instance.

**Action:** Set `msg.payload` to an object with the keys of the AWS API, for example `{ "Key": { "id": "42" } }`. A missing or `null` payload is valid. The node then uses `{}`.

### TIMEOUT

**Meaning:** The operation was not complete before the time limit. The node canceled the request.

**Typical causes:**

- The endpoint does not answer. The endpoint can be wrong, or a firewall can block it.
- The operation is slow, for example a large scan.
- Credential lookup is slow. The default provider chain can wait for a metadata service.

**Action:**

1. Check the region and the endpoint.
2. Increase the Timeout field of the node. The range is 1 to 900 seconds. The default is 30.
3. For a scan or query, use a `Limit`, or read the pages one by one.

### PAGE_LIMIT

**Meaning:** A DynamoDB `query` or `scan` with All pages on has read the number of pages in Max pages. The last response still has a `LastEvaluatedKey` that is not empty.

**Typical causes:**

- The result is larger than the Max pages value permits.
- The last page ended exactly at `Limit`. DynamoDB then returns a `LastEvaluatedKey`, and there can be no more items.

**Action:**

1. Increase the Max pages field (up to 1000). Deploy the flow.
2. Or turn off All pages. Send each `LastEvaluatedKey` as the next `ExclusiveStartKey`.

Use All pages only for results that fit in memory.

### PARSE_ERROR

**Meaning:** A `getSecretValue` message has Output `value` and Parse JSON on. The secret is binary or is not valid JSON.

**Action:**

1. Turn off Parse JSON, or store the secret as a JSON text.
2. For a binary secret, use Output `value` without Parse JSON. The payload is then a Buffer.

The error message has no part of the secret.

### AWS error names

**Meaning:** AWS rejected the request. The code is the name of the AWS error, for example `ResourceNotFoundException`. `msg.error.cause` has the original error. It also has `$metadata`, with the HTTP status code and the request ID. For `getSecretValue`, `createSecret`, and `putSecretValue`, `msg.error.cause` is a replacement error that keeps only the name, the code, the HTTP status code, and the request ID.

Typical errors:

| Code                              | Typical cause                                                                                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `ResourceNotFoundException`       | The table or secret is not in this region, or the region or endpoint is wrong.                          |
| `ConditionalCheckFailedException` | The `ConditionExpression` of a put, update, or delete is false.                                         |
| `TransactionCanceledException`    | A condition of a transaction is false. DynamoDB wrote nothing.                                          |
| `ResourceExistsException`         | A secret with this name is already present. A deleted secret keeps its name during the recovery window. |
| `InvalidRequestException`         | The secret is scheduled for deletion, or the request is not valid for its state.                        |
| `ValidationException`             | The input has a wrong key or a wrong type.                                                              |
| `AccessDeniedException`           | The credentials have no permission for this action.                                                     |

**Action:**

1. Read `msg.error.message` and `msg.error.cause`.
2. Compare the input with the AWS API reference (the help text of the node has links).
3. For a permission error, change the IAM policy of the credentials.

If the credentials are not available, the SDK can fail before the request. The code is then the name of the SDK error. Read the section "Credentials".

### System error codes

**Meaning:** A network or system error occurred. The code is the system code, for example `ECONNREFUSED` or `ENOTFOUND`.

**Typical causes:**

- `ECONNREFUSED`: nothing listens at the endpoint. LocalStack has not started, or the port is wrong.
- `ENOTFOUND`: the host name of the endpoint is not known.

**Action:** Check the Endpoint field of `aws3-config`, the network, and the service that listens at the endpoint.

### AWS_ERROR

**Meaning:** The failure has no code and no specific error name. The message of the error says what occurred.

**Action:** Read `msg.error.message` and `msg.error.cause`. If you find a repeated cause, report it as an issue.

## Setup problems

### The configuration node is not visible after a Palette Manager install

**Cause:** The Palette Manager loads only the service node when it installs a service package. It does not load `aws3-config` and does not show a restart message.

**Action:**

1. Install the core package `@pauldeng/node-red-contrib-aws` and the service package.
2. Restart Node-RED.
3. Open the node again. The AWS field can now select an `aws3-config` node.

Restart Node-RED after each install and each removal of an `aws3-*` package.

### Credentials

**Symptoms:** An AWS error (for example `AccessDeniedException`), a credential error from the SDK, or a `TIMEOUT` during credential lookup.

**Actions for the default provider chain:**

1. Make sure that the Node-RED process has the credentials. Set the environment variables for this process, not only for your shell.
2. For a profile, set `AWS_PROFILE` for the Node-RED process. Make sure that the Node-RED user can read `~/.aws/credentials` or `~/.aws/config`.
3. For a role on EC2 or ECS, make sure that the instance or task has the role.

**Actions for access keys:**

1. Set the Credentials field of `aws3-config` to Access keys.
2. Enter the access key ID and the secret key. Enter a session token for temporary credentials.
3. After an import, enter the keys again. Node-RED does not export credentials with a flow.

Do not put a secret in a flow, in a Function node, or in a message.

### Region

The Region field is necessary. A wrong region gives `ResourceNotFoundException` for a table or a secret that is in another region. Set the Region field to the region of the resource.

### Endpoint (LocalStack)

1. Leave the Endpoint field empty for public AWS.
2. For LocalStack, enter its URL, for example `http://localhost:4566`.
3. Set credentials with any non-empty values. For the default provider chain, set `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` for the Node-RED process.
4. Make sure that the table or secret is in LocalStack. LocalStack data is separate from AWS data.

The endpoint must not have a user name, a password, a query, or a fragment.

### A status remains red

A red ring shows the code of the last failure. The status changes only when the error code changes.

- **A start error** (`NO_CONFIG` or `INVALID_CONFIG`): every message fails with the same error. The status remains until you correct the configuration and deploy the flow.
- **An error during an operation:** the status clears after the next message that succeeds. If no message comes, the status remains. Send a message after you correct the cause.
