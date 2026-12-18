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

- In `aws3-config`: the region is empty. The endpoint is not an http or https URL, or it has a user name, a password, a query, or a fragment. The credential mode is not `chain`, `profile`, or `keys`. The mode `profile` has no profile. The mode `keys` has no access key ID or no secret key.
- In `aws3-config`: the Role ARN, the External ID, or the Session name does not have the AWS format. Max attempts is not an integer from 1 to 10. Retry mode is not `standard` or `adaptive`.
- In `aws3-config`: a field that is only `${NAME}` refers to an environment variable that is not set. The error message names the field, not the variable. Set the variable in the environment of the Node-RED process, or in the environment variables of the flow, and restart Node-RED or deploy again. Text with spaces around `${NAME}` is not replaced. A variable that is set and empty is the same as an empty field. For the field Region, this gives "region is required".
- In a service node: the operation is not known. The timeout is not a number from 1 to 900. Concurrency is not an integer from 1 to 1000. Queue limit is not an integer from 0 to 100000. Read from or Write to is not a `msg` property path. Override is not `true` or `false`. Credentials is not `config`, `profile`, or `keys`. The source `profile` has no profile or a `${NAME}` that is not set. The source `keys` has no access key ID or no secret key.
- In `aws3-dynamodb`: All pages is not `true` or `false`. Max pages is not an integer from 1 to 1000.
- In `aws3-secrets-manager`: Output is not `value` or `response`. Parse JSON is not `true` or `false`.
- In `aws3-s3`: Bucket is empty (except for `listBuckets`). Override is `true`. Max size is not an integer from 1 to 104857600 (`getObject`). All pages is not `true` or `false`, or Max pages is not an integer from 1 to 100 (`listObjectsV2` with All pages on).
- An imported flow has saved values that the editor would not accept. Imported flows do not run the editor validators.

**Action:**

1. Open the node and the configuration node. The editor marks the fields that are not valid.
2. Correct the values.
3. Deploy the flow.

The error message does not show the endpoint or a credential. It names the field.

### Test connection

The button Test connection in the `aws3-config` dialog shows `code: message`. The code is not a `msg.error.code`. The message is fixed text of this project.

Test connection does not work for a configuration node that is in a subflow. The deployed node has a different id, so `${NAME}` values and stored secrets do not resolve.

| Code                                                         | Cause and action                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `INVALID_CONFIG`                                             | A dialog value is not valid, or a `${NAME}` variable is empty or not set. The message names the field. If a field has `${NAME}` and the node is new, deploy the configuration node first.                                                                                            |
| `InvalidClientTokenId`, `UnrecognizedClientException`        | AWS does not know the access key ID. Correct the key.                                                                                                                                                                                                                                |
| `SignatureDoesNotMatch`                                      | The secret key does not match the access key ID. Enter the secret key again.                                                                                                                                                                                                         |
| `ExpiredToken`, `ExpiredTokenException`                      | The session token has expired. For access keys, or keys in environment variables, enter a new token. If the log of Node-RED has "Credential refresh failed", the AWS SDK could not get new credentials for a role, a profile, or the default chain: see "Credential refresh failed". |
| `AccessDenied`                                               | AWS denied the request. For a role, check the trust policy, the External ID, and the permission of the base credentials.                                                                                                                                                             |
| `CredentialsProviderError`                                   | The mode has no credentials. Check the environment, the profile, or the role of the host.                                                                                                                                                                                            |
| `ECONNREFUSED`, `ENOTFOUND`                                  | The endpoint is not reachable. Check the endpoint. The test uses the endpoint for STS too.                                                                                                                                                                                           |
| `TIMEOUT`                                                    | The test did not finish in 10 seconds.                                                                                                                                                                                                                                               |
| `BUSY`                                                       | A test of the same configuration is running, or 4 tests are running. Wait for one to finish.                                                                                                                                                                                         |
| `AWS_ERROR`                                                  | Another failure. Read the log of Node-RED with the debug level.                                                                                                                                                                                                                      |
| `BAD_ORIGIN`, `BAD_CONTENT_TYPE`, `TOO_LARGE`, `BAD_REQUEST` | The server rejected the request. A reverse proxy must keep the `Host` header. If it changes the header, you get `BAD_ORIGIN`.                                                                                                                                                        |

If the message of the browser is "The request failed (HTTP 401)", you are not logged in, or your user has no `flows.write` permission.

### INVALID_INPUT

**Meaning:** The input of the node is not valid.

**Typical causes:**

- The input property (default `msg.payload`) is not a plain object. An Inject node sends a number (a timestamp) by default. The input can also be a string, a Boolean, an array, a Buffer, a Date, a Map, a Set, or a class instance.
- The input or the output path has a getter, a setter, a class instance, a typed array, or a value that is not an object. The node follows only own data properties of plain objects and arrays. The node cannot write the result to a frozen or sealed object. The error message names the path.
- The message has a resource (for example `TableName` or `SecretId`) that is not the value in the node. The resource lock is on, because the field Override is off (the default). The error message names the key, but not the value.
- An S3 `listObjectsV2` with All pages on has a `Delimiter`. All pages does not return `CommonPrefixes`: read the folders one page at a time.

**Action:**

1. For a wrong input, set the input property to an object with the keys of the AWS API, for example `{ "Key": { "id": "42" } }`. A missing or `null` value is valid. The node then uses `{}`.
2. For the lock, remove the resource from the message and use the field of the node. Or set the field of the node to the same value. Or turn on the field Override in the node.
3. The lock does not apply to the batch and transact operations of DynamoDB. They name the tables inside the input.

If a flow worked before you updated, the lock can be the cause. Before the lock, the value in the message always won. Turn on Override in the node to get the old behavior.

### QUEUE_FULL

**Meaning:** The node has `Concurrency` messages in progress, and the queue has `Queue limit` messages. The node did not start this message. The node shows the code in a red ring. If Queue limit is more than 0, it writes one warning in the log when the queue becomes full, and one when it is empty again.

**Typical causes:**

- A flow sends more messages than AWS or the network can process (for example a large loop or a fast Inject node).
- The operations are slow, so the queue stays full.

If a flow worked before you updated, the limits can be the cause. Before, a node had no limit. Now a node runs 10 messages at one time and holds 1000 more in the queue by default.

**Action:**

1. Send fewer messages at one time, or add a Delay or a Rate limit node before the node.
2. Increase the field Queue limit (up to 100000) if the flow can wait. The queue holds the messages in memory.
3. Increase the field Concurrency (up to 1000) if AWS and the network can take more requests at one time.
4. Catch the error and send the message again later.

### TIMEOUT

**Meaning:** The operation was not complete before the time limit. The node canceled the request.

**Typical causes:**

- The endpoint does not answer. The endpoint can be wrong, or a firewall can block it.
- The operation is slow, for example a large scan.
- Credential lookup is slow. The default chain can wait for a metadata service.

**Action:**

1. Check the region and the endpoint.
2. Increase the Timeout field of the node. The range is 1 to 900 seconds. The default is 30.
3. For a scan or query, use a `Limit`, or read the pages one by one.

### PAGE_LIMIT

**Meaning:** A DynamoDB `query` or `scan`, or an S3 `listObjectsV2`, with All pages on has read the number of pages in Max pages. The last response still has a `LastEvaluatedKey` (DynamoDB) or is still truncated (S3).

**Typical causes:**

- The result is larger than the Max pages value permits.
- The last page ended exactly at `Limit`. DynamoDB then returns a `LastEvaluatedKey`, and there can be no more items.

**Action:**

1. Increase the Max pages field (up to 1000 for DynamoDB, up to 100 for S3). Deploy the flow.
2. Or turn off All pages. In DynamoDB, send each `LastEvaluatedKey` as the next `ExclusiveStartKey`. In S3, send each `NextContinuationToken` as the next `ContinuationToken`.

Use All pages only for results that fit in memory.

### TOO_LARGE

**Meaning:** An S3 `getObject` message found an object that is larger than Max size, or a response without a size (`ContentLength`). The node reads the whole object into memory, so it does not read this object.

**Action:**

1. Increase the Max size field (up to 100 MiB). Deploy the flow.
2. Or do not read the object in the node. Use a presigned URL or another tool for large objects.

The error message has the size limit only. It has no bucket name and no key.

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

**Meaning:** The failure has no code and no specific error name, or an S3 object body is longer or shorter than its size. The message of the error says what occurred.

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

**Actions for the default chain:**

1. Make sure that the Node-RED process has the credentials. Set the environment variables for this process, not only for your shell.
2. For a profile, set `AWS_PROFILE` for the Node-RED process. Make sure that the Node-RED user can read `~/.aws/credentials` or `~/.aws/config`.
3. For a role on EC2 or ECS, make sure that the instance or task has the role.

**Actions for access keys:**

1. Set the Credentials field of `aws3-config` to Access keys.
2. Enter the access key ID and the secret key. Enter a session token for temporary credentials.
3. After an import, enter the keys again. Node-RED does not export credentials with a flow.

**Actions for one node with its own credentials:**

1. Set the Credentials field of the service node to Named profile (~/.aws) or Access keys (stored in Node-RED). The default is the credentials of the `aws3-config` node.
2. The node still uses the region, the endpoint, the retry settings, and the role of the `aws3-config` node. A role of that node wraps the credentials of the service node.
3. For a profile, the Node-RED user must read the profile files. For access keys, enter the access key ID and the secret key. A message cannot change the credentials.

Do not put a secret in a flow, in a Function node, or in a message.

### Region

The Region field is necessary. A wrong region gives `ResourceNotFoundException` for a table or a secret that is in another region. Set the Region field to the region of the resource.

### Endpoint (LocalStack)

1. Leave the Endpoint field empty for public AWS.
2. For LocalStack, enter its URL, for example `http://localhost:4566`.
3. Set credentials with any non-empty values. For the default chain, set `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` for the Node-RED process.
4. Make sure that the table or secret is in LocalStack. LocalStack data is separate from AWS data.

The endpoint must not have a user name, a password, a query, or a fragment.

### Retries are different from the SDK default

The `aws3-config` node always sets Max attempts (default 3) and Retry mode (default `standard`). These values replace `AWS_MAX_ATTEMPTS`, `AWS_RETRY_MODE`, the retry settings of the profile, and the default of the SDK for each service. To restore a higher value, set the field Max attempts (up to 10).

### A status remains red

A red ring shows the code of the last failure. The status changes only when the error code changes.

- **A start error** (`NO_CONFIG` or `INVALID_CONFIG`): every message fails with the same error. The status remains until you correct the configuration and deploy the flow.
- **An error during an operation:** the status clears after the next message that succeeds. If no message comes, the status remains. Send a message after you correct the cause.

## Credential refresh failed

A warning in the Node-RED log, from an `aws3-config` node:

```
[warn] [aws3-config:sandbox] Credential refresh failed: connect ECONNREFUSED 10.20.0.5:4566. The SDK will continue using cached credentials. A refresh of these credentials will be attempted again after 300 seconds.
```

The node uses a role, a named profile, or the default chain. These credentials expire, and the AWS SDK gets new credentials before they expire. The SDK could not get new credentials. It continues to use the old credentials and tries again later. If the old credentials expire, the AWS calls fail with `ExpiredToken`.

1. Read the reason after "Credential refresh failed:". It is the text of the AWS SDK.
2. Make sure that Node-RED can reach the STS endpoint, or the endpoint of the configuration node.
3. For a role, make sure that the base credentials can still assume the role.
4. For a profile with SSO, log in again with `aws sso login`.
5. Click Test connection in the configuration node.

The warning text comes from the AWS SDK. It can contain the endpoint host, an account ID, or an ARN.
