# Production checklist

Do each gate before a release. Each gate has a check. Report each gate as passed, failed, or not run. The rules are in the [guide](GUIDE.md).

## Package metadata

- [ ] The name is `@<scope>/node-red-contrib-aws-<service>`. The type is `aws3-<service>`. `"private"` is not present. Verify with: `npx node-red-aws-check --release .`
- [ ] `engines.node` is `>=24`. The `node-red` keyword is set. Verify with: `npm run check`
- [ ] `node-red.version` is `>=5.0.0`. Verify with: read `package.json`
- [ ] The core package is in `peerDependencies`, and not in `dependencies`. No `"node-red".dependencies`. Verify with: `npm run check`
- [ ] The core peer has a caret range, for example `^0.1.0`. Verify with: read `package.json`
- [ ] The `files` list holds only the runtime, editor, icons, examples, README, CHANGELOG, and LICENSE. Verify with: `npm pack --dry-run`
- [ ] `repository`, `bugs`, and `homepage` name your repository. Verify with: read `package.json`

## Runtime contract

- [ ] `registerService` gets `apiVersion: 1`, and only public core exports are imported. Verify with: read `nodes/aws3-<service>.js`
- [ ] Each `run` passes `{ abortSignal: signal }` to each SDK call. Verify with: a runtime test that closes the node during a call
- [ ] The code uses `async` and `await` only, and the tests wait for events. Verify with: `npm run check`

## Errors and codes

- [ ] A failed message gives `msg.error.code` to a Catch node. Verify with: a runtime test with a Catch node
- [ ] Your own codes use `AwsNodeError`, and the help lists them. Verify with: read the help in the editor file
- [ ] No message, status, or log holds a secret, an endpoint, or response text. Verify with: the sanitizer unit tests, and [Security](SECURITY.md)

## Input validation

- [ ] Each own property has a `validate` check at runtime, with the same range as the editor. Verify with: a runtime test that deploys a bad value and expects `INVALID_CONFIG`
- [ ] Input that is not a plain object fails with `INVALID_INPUT`. Verify with: a runtime test

## Close, redeploy, and timeout

- [ ] A close during a call ends the call with no Catch message. Verify with: a runtime test
- [ ] A redeploy makes a new node that works. Verify with: a runtime test that deploys twice
- [ ] The time limit gives `TIMEOUT`. Verify with: a runtime test with a slow call (the example uses `DelayMs`; an AWS client uses a local server that never answers, refer to the guide)

## Resource lock

- [ ] Each input key that names a resource is in `fields`. Verify with: read `operations`
- [ ] A message with another resource fails with `INVALID_INPUT`. With Override on, it passes. Verify with: a runtime test
- [ ] Each destination key (a key that chooses where the request goes, for example the SQS `QueueUrl`) is locked: its node property is required, Override is not allowed for it, or `run` rejects it. Verify with: a runtime test that sends another destination and expects `INVALID_INPUT`, and, when the node has a property for the key, a runtime test that deploys the node with no property or with Override on and expects `INVALID_CONFIG`

## Credentials

- [ ] The node declares `accessKeyId`, `secretAccessKey`, and `sessionToken` as credentials, outside `defaults`. Verify with: the `checkService` unit test
- [ ] No flow, example, fixture, or test holds a real key. Verify with: `grep -rlE "(AKIA|ASIA)[0-9A-Z]{16}" --exclude-dir=node_modules --exclude-dir=.git .` finds no file. It shows file names only, never the key.

## Editor

- [ ] The `OPERATIONS` table and `spec.operations` have the same keys. Verify with: the `checkService` unit test and the e2e test of the Operation options
- [ ] A hidden row does not block a deploy. Each validator accepts what the runtime accepts. Verify with: `npm run test:e2e`
- [ ] The help lists each operation, its input keys, an AWS API link, and the error codes. Verify with: read the editor file
- [ ] The dialog has the tabs of the template: your operation rows in General, the core rows in Advanced. A saved value that is not valid in Advanced opens that tab. Verify with: the e2e screenshots of each tab, and an e2e test that imports a node with a bad timeout
- [ ] The dialog is correct in the light theme and in a dark theme. Verify with: the e2e screenshots
- [ ] Save, close, and open keeps the values. Verify with: `npm run test:e2e`

## Tests against the service

- [ ] The runtime tests run against LocalStack and pass. With no token they skip and show the reason. In CI, a missing token fails. Verify with: `AWS_TEST_REAL=0 npm run test:runtime` with `LOCALSTACK_AUTH_TOKEN`, and `env -u LOCALSTACK_AUTH_TOKEN AWS_TEST_REAL=0 CI= npm run test:runtime` without it (a token in your shell selects LocalStack, and `AWS_TEST_REAL=1` selects real AWS). Also run the second command with `CI=true`: it must fail
- [ ] The runtime tests pass against real AWS. No resource with the test prefix remains. The date, the commit, the region, and the result are in `CHANGELOG.md` or the release notes. Verify with: `AWS_TEST_REAL=1 AWS_REGION=<region> AWS_PROFILE=<profile> npm run test:runtime`, then list the resources with the test prefix and find none
- [ ] No container remains after the tests. Verify with: `docker ps -a --filter name=localstack-test` shows none
- [ ] `devDependencies` has the core version from the registry, not a `file:` path, and the lockfile has no tarball. Verify with: read `package.json`, and `grep -n "\.tgz" package-lock.json` finds nothing

## Required runtime tests

A runtime test for each item. Do not report one as "remaining": write it, or report the gate as failed.

- [ ] Each operation succeeds against the target, with the output shape of the help
- [ ] One AWS failure (for example a missing resource) gives its code in `msg.error.code`, and Catch gets the message
- [ ] A bad input gives `INVALID_INPUT`. Each input key that SECURITY, "Input" forbids gives `INVALID_INPUT` before the SDK call
- [ ] A bad node property gives `INVALID_CONFIG`: the node status shows it at deploy, and Catch gets it on the next input
- [ ] If the node has `fields`: with Override off, a message that names another resource gets `INVALID_INPUT`. If it locks a destination with a node property: Override on gives `INVALID_CONFIG` at deploy. If it rejects a destination key in `run`: a message with the key gets `INVALID_INPUT`
- [ ] Your own codes (for example `PAGE_LIMIT`, `TOO_LARGE`) each have a test. A size limit has a runtime test with a declared size above the limit, and a unit test with a fake client whose declared size is too small
- [ ] `TIMEOUT`, and a close during a call, with the blackhole server (GUIDE, "Test the time limit and a close with an AWS client")
- [ ] A redeploy of the node, and of the flow, keeps the node working
- [ ] The example flow deploys and runs against the target
- [ ] The sanitizer decision of SECURITY, "Errors, logs, and status" has its tests: a fake endpoint that answers with a sentinel, and the error that Catch gets has no sentinel

## Examples

- [ ] Each node has an example flow with no Catch node, no credentials, and no real resource name. An error shows in the Debug sidebar from the node that failed. Verify with: a runtime test that deploys each file of `examples/`

## Tests and coverage

- [ ] Unit, runtime, and e2e tests pass. Verify with: `npm test` and `npm run test:e2e`
- [ ] Coverage is at or above the limits of the `test:coverage` script. The limits are the measured values minus 2 points. Verify with: `npm run test:coverage`
- [ ] A real package has runtime tests against LocalStack or real AWS. Verify with: the runtime test log shows no skipped AWS test

## SDK version and dedupe

- [ ] Each `@aws-sdk/client-*` has an exact version, equal to `@aws-sdk/credential-providers` of the installed core package. Verify with: `node -p "require('@pauldeng/node-red-contrib-aws/package.json').dependencies['@aws-sdk/credential-providers']"`, and compare it with `dependencies` in `package.json`
- [ ] The install has one `@aws-sdk/core` and one core package. Verify with: `npm ls @aws-sdk/core --all --parseable` and `npm ls @pauldeng/node-red-contrib-aws --all --parseable` each show one path of the package

## Security

- [ ] Each check of [Security](SECURITY.md) passes. Verify with: read `SECURITY.md`
- [ ] No advisory at any level. Verify with: `npm run audit`
- [ ] `package-lock.json` is committed, and CI installs with `npm ci`. Verify with: read `.github/workflows/ci.yml`

## Docs

- [ ] The README has install, the restart note, the operations, and the error codes. Verify with: read `README.md`
- [ ] The README (top and install), the `package.json` description, and the node help state that the package requires the core package `@pauldeng/node-red-contrib-aws`. Verify with: read them
- [ ] `CHANGELOG.md` has the new version. Verify with: read `CHANGELOG.md`
- [ ] No name of the template remains. Verify with: the search of step 5 of the [README](README.md) finds nothing

## CI

- [ ] CI runs on `push` and `pull_request` only, with no `schedule`. Verify with: read `.github/workflows/ci.yml`
- [ ] Actions are pinned to a commit SHA. `permissions` is `contents: read`. Verify with: read `.github/workflows/ci.yml`
- [ ] The last CI run on the release commit passed. Verify with: `gh run list`

## Release

- [ ] The tarball works in a clean Node-RED. Verify with: the steps in "Publish the package" of the [guide](GUIDE.md)
- [ ] The version is not on the registry. Verify with: `npm view <package>@<version>`
- [ ] Later versions use npm trusted publishing with provenance. Verify with: the npm page of the package shows the provenance
