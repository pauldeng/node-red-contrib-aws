# Testing

This document describes the test tiers, the test targets, and the setup. For the design of the test targets, read [Architecture](ARCHITECTURE.md).

## Tiers

| Tier    | Location                            | Checks                                                                                | Needs                                                                                                                         | Command                |
| ------- | ----------------------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| check   | `packages/core/test-kit/check*.mjs` | Package metadata, editor contract, async style                                        | Nothing                                                                                                                       | `npm run check`        |
| unit    | `test/unit`                         | Pure logic                                                                            | Nothing                                                                                                                       | `npm run test:unit`    |
| runtime | `test/runtime`                      | Node behavior in a real Node-RED against AWS services                                 | LocalStack (Docker) or real AWS                                                                                               | `npm run test:runtime` |
| e2e     | `test/e2e`                          | Editor dialogs, validators (compared with the runtime), and flows built in the editor | Playwright Chromium. LocalStack or real AWS for `flows.spec.js` and one group of `aws3-config.spec.js` (they skip without it) | `npm run test:e2e`     |
| release | `test/release`                      | The `npm pack` tarballs in a clean Node-RED install                                   | Network. LocalStack or real AWS for the AWS tests                                                                             | `npm run test:release` |

- `npm test` runs `check`, `unit`, and `runtime` one time.
- `npm run lint` and `npm run format:check` check the source and the Markdown.
- A focused run of one runtime file is `node --test --test-concurrency=1 test/runtime/<file>.test.js`.
- The e2e tests start their own Node-RED for each spec file. Most of them call no AWS. The tests of `flows.spec.js` and the group "against LocalStack or AWS" of `aws3-config.spec.js` use the same target and the same skip rule as the runtime tier (`test/helpers/aws-target.js`, which starts the container with `startLocalStack` of the test kit). They start a LocalStack container if you set `LOCALSTACK_AUTH_TOKEN` and not `AWS_ENDPOINT_URL`. Without a target they skip. In CI, a missing target also skips them (a pull request from a fork has no secret). The runtime job is skipped there. To use one container for both tiers, start LocalStack and set `AWS_ENDPOINT_URL`. The release tier needs the network, because it installs Node-RED and the AWS SDK with `npm install` in a temporary directory. It also installs the template `packages/example` next to the core tarball, as a package of another repository.
- Tests wait for events. They do not wait for a fixed time.

## Local setup (LocalStack)

The runtime tier needs Docker and a LocalStack auth token.

1. Install [mise](https://mise.jdx.dev). `mise.toml` sets the Node.js version.
2. Copy the example file. Limit its file permissions to your user:

   ```
   cp mise.local.toml.example mise.local.toml && chmod 600 mise.local.toml
   ```

3. Enter your LocalStack auth token in `mise.local.toml`. Git does not track this file. Never commit it.
4. Pull the image one time: `mise exec -- npm run test:pull`.
5. Run the tests: `mise exec -- npm test`.

`npm run test:runtime` starts one LocalStack container for all test files. It stops the container at the end, also after a failure or Ctrl-C. The image is `localstack/localstack:latest`. Each start prints the image digest and the version.

Without the token and without `AWS_TEST_REAL=1`, the tests that need AWS do not run. They show the message "set LOCALSTACK_AUTH_TOKEN or AWS_TEST_REAL=1". Tests that need no AWS still run. If `CI` is `true`, a missing target is a failure.

## Real AWS

Run the real AWS tests from a developer PC only. Do not run them in CI. They create and delete tables, secrets, and buckets in your AWS account.

1. Make an IAM user for the tests. Attach the policy in "IAM policy for the tests". Make an access key for the user.
2. Copy the example file. Limit its file permissions to your user:

   ```
   cp mise.aws-real.local.toml.example mise.aws-real.local.toml && chmod 600 mise.aws-real.local.toml
   ```

3. Enter the access key and the secret key in `mise.aws-real.local.toml`. Set `AWS_REGION` to a region that the policy permits. Git does not track this file.
4. Run the tests: `MISE_ENV=aws-real mise exec -- npm run test:runtime`.
5. To run only the real AWS mode, use `MISE_ENV=aws-real mise exec -- npm run test:real`. It runs the same tests as `npm run test:runtime`, with `--real`. It fails unless `AWS_TEST_REAL=1` is set. The `aws-real` mise environment sets it.
6. List old test resources: `MISE_ENV=aws-real mise exec -- node test/helpers/aws-target.js sweep`. Make sure that no other test run uses them. Then add `--delete` to delete them.

The mode `real` is active only if `AWS_TEST_REAL=1`, the credentials, and `AWS_REGION` are all set. The credentials can be `AWS_ACCESS_KEY_ID` with `AWS_SECRET_ACCESS_KEY` (and an optional `AWS_SESSION_TOKEN`), or `AWS_PROFILE`. If one is missing, the run fails at once. It never switches to LocalStack. Do not set `AWS_ENDPOINT_URL`. Credentials that are only in `~/.aws` do not select the mode.

The tests that need a local endpoint (blackhole or stub endpoints) do not run in `real` mode. The target selection lives in the test kit (`selectMode`, `childEnv`, `skipReason`): `test/helpers/aws-target.js` uses it.

Real AWS differs from LocalStack in some cases. For example, after you delete a secret, AWS can return `InvalidRequestException` for some seconds before `ResourceNotFoundException`. The tests cover these cases.

## Resource names, the run ID, and the sweep

Each target (`startTarget()`) makes resources with the name `nrtest-<runId>-<name>`.

- The run ID is 8 lowercase hexadecimal characters. The helper makes a random ID for each call of `startTarget()`. You cannot set it. Thus two runs almost never use the same names.
- The helper deletes each table, secret, and bucket that it created. It first deletes the objects of a bucket when the test ends, also after a failed test. The helper deletes each secret with `ForceDeleteWithoutRecovery`.
- If AWS rejects a `createTable`, `createSecret`, or `createBucket` request of the helper, for example because the name is already in use, the helper does not delete the resource.
- If a run stops before the cleanup, resources can remain. The sweep finds them.

Commands of the helper:

| Command                                               | Effect                                                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `node test/helpers/aws-target.js sweep`               | Lists the `nrtest-*` tables, secrets, and buckets older than 1 hour. Deletes nothing. |
| `node test/helpers/aws-target.js sweep --delete`      | Deletes the `nrtest-*` tables, secrets, and buckets older than 1 hour, of all runs.   |
| `node test/helpers/aws-target.js sweep --run-id <id>` | Lists the resources of one run, of any age. Add `--delete` to delete them.            |
| `node test/helpers/aws-target.js pull`                | Pulls the LocalStack image.                                                           |

The sweep stops with an error on an unknown argument. The sweep needs a target. For real AWS, set `AWS_TEST_REAL=1`, the credentials, and `AWS_REGION` (use `MISE_ENV=aws-real`). For LocalStack, set `AWS_ENDPOINT_URL` to a started container. The sweep never starts a container.

## IAM policy for the tests

The test IAM user needs only the actions that the tests and the sweep use. This list comes from the code of the tests (`test/runtime`, `test/release`, `test/e2e/flows.spec.js`, and `test/helpers/aws-target.js`). This list does not come from an AWS tool. Replace `ACCOUNT_ID` with your account ID. The example uses the region `ap-southeast-4`. Use your own region.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "DynamoDbTestTables",
      "Effect": "Allow",
      "Action": [
        "dynamodb:CreateTable",
        "dynamodb:DeleteTable",
        "dynamodb:DescribeTable",
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:ConditionCheckItem",
        "dynamodb:BatchGetItem",
        "dynamodb:BatchWriteItem",
        "dynamodb:Query",
        "dynamodb:Scan"
      ],
      "Resource": [
        "arn:aws:dynamodb:ap-southeast-4:ACCOUNT_ID:table/nrtest-*",
        "arn:aws:dynamodb:ap-southeast-4:ACCOUNT_ID:table/nrtest-*/index/*"
      ]
    },
    {
      "Sid": "SecretsManagerTestSecrets",
      "Effect": "Allow",
      "Action": [
        "secretsmanager:CreateSecret",
        "secretsmanager:GetSecretValue",
        "secretsmanager:PutSecretValue",
        "secretsmanager:DescribeSecret",
        "secretsmanager:DeleteSecret"
      ],
      "Resource": "arn:aws:secretsmanager:ap-southeast-4:ACCOUNT_ID:secret:nrtest-*"
    },
    {
      "Sid": "S3TestBuckets",
      "Effect": "Allow",
      "Action": [
        "s3:CreateBucket",
        "s3:DeleteBucket",
        "s3:ListBucket",
        "s3:PutObject",
        "s3:GetObject",
        "s3:DeleteObject"
      ],
      "Resource": ["arn:aws:s3:::nrtest-*", "arn:aws:s3:::nrtest-*/*"]
    },
    {
      "Sid": "ListInTestRegion",
      "Effect": "Allow",
      "Action": ["dynamodb:ListTables", "secretsmanager:ListSecrets", "s3:ListAllMyBuckets"],
      "Resource": "*",
      "Condition": {
        "StringEquals": { "aws:RequestedRegion": "ap-southeast-4" }
      }
    }
  ]
}
```

Notes:

- The tests use the item and batch actions through the `aws3-dynamodb` operations `get`, `put`, `update`, `delete`, `query`, `scan`, `batchGet`, and `batchWrite`. DynamoDB has no separate IAM action for `TransactGetItems` and `TransactWriteItems`. These operations need the item actions that they contain. The tests use `Get`, `Put`, and `ConditionCheck`.
- The tests do not use indexes. The rule for `index/*` lets you add an index to a test table.
- `ListTables`, `ListSecrets`, and `ListAllMyBuckets` do not support a resource ARN. The sweep, the `listSecrets` test, and the `listBuckets` test use them. The condition limits them to one region.
- The release tests put and get DynamoDB items ("the install holds one @aws-sdk/core: the services pin the SDK version of core" and "a service package with an older AWS SDK than core loads and works"). The IAM policy needs the DynamoDB actions of the runtime tests. The example package uses a stand-in client and calls no AWS.
- The S3 tests use `s3:ListBucket` for `listObjectsV2`, and the sweep and the helper use it to empty a bucket. The helper deletes the objects of a bucket before the bucket. The tests do not use versioned buckets.
- The tests do not use tags, `UpdateTable`, or a customer-managed KMS key. If you add such a test, add the action to the policy.
- This policy comes from the code. This repository has not run the tests with an IAM user that has only this policy. If a test fails with `AccessDeniedException`, add the action that the message names.

## Coverage

`npm run test:coverage` runs the unit and the runtime tests in one run with the built-in coverage of Node (`--experimental-test-coverage`), limited to `packages/**` (the test kit is excluded: every test drives it). The Node-RED child processes inherit `NODE_V8_COVERAGE`, so their code counts too. It needs the same target as the runtime tier (`LOCALSTACK_AUTH_TOKEN` or `AWS_TEST_REAL=1`). Without a target, the AWS tests do not run and the coverage is below the limit. The script fails below 97 % lines, 94 % branches, and 96 % functions (the measured values minus 2 points). It does not measure the editor scripts of the HTML files: the e2e tests gate them. Playwright runs cannot be merged into this report without another tool.

## CI

The workflow `.github/workflows/ci.yml` runs on each pull request and on each push to `main`. It has three jobs:

| Job     | Node.js | Content                                                                                                                        |
| ------- | ------- | ------------------------------------------------------------------------------------------------------------------------------ |
| fast    | 24, 26  | `npm run check`, `npm run test:unit`. On 26 only: `npm run lint`, `npm run format:check`, `npm audit --omit=dev`               |
| editor  | 26      | Installs Chromium, then `npm run test:e2e` (with LocalStack when the secret exists). It keeps `test-results/` after a failure. |
| runtime | 24, 26  | `npm run test:pull`, then LocalStack: `npm run test:runtime` on 24, `npm run test:coverage` on 26. One run at a time.          |

The editor job and the runtime job start after the fast job passes.

The runtime job needs the repository secret `LOCALSTACK_AUTH_TOKEN`. Add it in the repository settings (Secrets and variables, then Actions). A pull request from a fork and a pull request from Dependabot have no secrets, so the runtime job does not run for them. In every other case, the job fails if the secret is not set.

CI does not run the release tier and does not run tests against real AWS.

## Audit policy

`npm audit --omit=dev` must report no advisory. The CI fast job checks it.
