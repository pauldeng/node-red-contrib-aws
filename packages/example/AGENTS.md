# Agent guide: build a service package from this template

You are an AI assistant. You help a developer make a Node-RED service package for one AWS service, on the core package `@pauldeng/node-red-contrib-aws`. This folder is the template. [README](README.md) has the rename map and the file map. [GUIDE](GUIDE.md) has the API and the rules. [CHECKLIST](CHECKLIST.md) has the gates. [SECURITY](SECURITY.md) has the security checks.

If this folder is still `packages/example` in the monorepo, you maintain the template. Do not rename it. The root `AGENTS.md` also applies.

## Ask first

Ask the developer for these inputs. Do not guess them. Write the answers in your plan.

1. The AWS service and its SDK package, for example `@aws-sdk/client-sqs`.
2. The package name and the npm scope (the scope of the developer, not `@pauldeng`), and the repository URL.
3. The operations. For each one: `command` (one SDK call) or `run` (pages or more calls).
4. The input keys that name a resource (a table, a secret, a queue name). Each one becomes a `fields` entry and the resource lock. Which of them choose where a request goes (destination keys, for example the SQS `QueueUrl`, an ARN, or the S3 `Bucket`)? Lock them (GUIDE, "Destination keys").
5. Your own node properties and their ranges, for example a page limit.
6. Errors that can hold secret text or response data. They need a sanitizer.
7. The test target: LocalStack (the default) or real AWS. Real AWS needs a test account and an IAM policy.

## Procedure

Do the steps in sequence. Do not start a step before the done-check of the step before it passes.

| Step | Action                                                                                                                                                           | Done when                                                                                                                                            |
| ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Copy the folder to a new repository. Apply the rename map of the README. Remove `"private": true`. Install the core package (GUIDE, "Install the core package"). | `npm install` passes. `npm ls @pauldeng/node-red-contrib-aws` shows one copy.                                                                        |
| 2    | Replace `lib/example-client.js` and its unit test with `@aws-sdk/client-<service>`. Pin the version (GUIDE, "SDK version management").                           | `npm ls @aws-sdk/core --all --parseable` shows one path that ends in `node_modules/@aws-sdk/core`. The search of step 5 of the README finds nothing. |
| 3    | Write `operations` in `nodes/aws3-<service>.js`. Add `fields` for resources and `validate` for your own properties.                                              | Node-RED loads the package with no `TypeError`. `npm run check` passes.                                                                              |
| 4    | Write the `OPERATIONS` table, the rows, the validators, and the help in `nodes/aws3-<service>.html`.                                                             | `npm run check` and the `checkService` runtime test pass. The help lists each operation, its input keys, an API link, and the codes.                 |
| 5    | Write one example flow for each node in `examples/`.                                                                                                             | The flow has a Catch node, no credentials, and no real resource name. A runtime test deploys it.                                                     |
| 6    | Write the unit tests, the runtime tests against LocalStack (GUIDE, "Run tests against LocalStack"), and the e2e tests.                                           | `npm test`, `npm run test:coverage`, and `npm run test:e2e` pass.                                                                                    |
| 7    | Write `README.md`, `CHANGELOG.md`, and `SECURITY.md` for the users of the package.                                                                               | Each file names your package and its operations.                                                                                                     |
| 8    | Do each gate of the checklist.                                                                                                                                   | Each gate is passed, or you reported it as failed or not run.                                                                                        |

## Hard rules

- Use only the public API of the core package: `registerService`, `API_VERSION`, `AwsNodeError`, `normalize`, `parseNumber`, the test kit, and the template. Do not import other files of the core package.
- Type names (`aws3-*`), saved fields, message shapes, error codes, and the core API are public contracts. A change to one of them is a breaking change.
- Use `async` and `await` only. Do not use promise chains (`.then`, `.catch`, `.finally`), `new Promise`, `Promise.resolve`, or `Promise.withResolvers`. There is no exception. To wait, use an event: `await once(emitter, name, { signal })`. A timer is only a deadline.
- Wait for events. Do not poll, and do not wait for a fixed time, also in tests.
- Use only documented Node-RED APIs.
- Each input ends one time with `done()` or `done(err)`. Core does this. Do not call `send` or `done` yourself. Throw an `AwsNodeError` with a stable code for your own errors.
- Pass `signal` to each SDK call as `{ abortSignal: signal }`.
- Never put a secret, a credential, an endpoint, or response text in a log, a node status, or `msg.error`. Sanitize an error that can hold secret text.
- Secrets are Node-RED credentials only. Endpoint and credentials come from `aws3-config`. A message cannot change them.
- Validate each node property at runtime in `validate`, also when the editor validates it. Imported flows skip the editor.
- Keep the editor structure of the template: one `OPERATIONS` table, the core properties, the credentials outside `defaults`, and the row ids.
- Put the core package in `peerDependencies` (and `devDependencies`), never in `dependencies`. Do not add `"node-red".dependencies`.
- Pin `@aws-sdk/*` to one exact version, equal to the SDK version of the core package.
- Do not add a `schedule` trigger to a workflow.

## Never do this

- Never publish, push a version tag, or change npm settings, unless the developer tells you to do it now.
- Never commit a secret, an access key, a `.env` file, or a local mise file.
- Never print the environment (`env`, `printenv`, `export`, `set`).
- Never run tests against real AWS unless the developer asks. Use LocalStack by default.
- Never disable a check, lower a coverage limit, or skip a test to make a run pass.
- Never mock the core package.

## Verify

Run these commands in the package folder:

```
npm run check
npm test
npm run test:coverage
npm run test:e2e
npm run audit
npm pack --dry-run
npx node-red-aws-check --release .
```

`--release` fails while the package is private. For an editor change, look at the e2e screenshots before you claim a visual result.

## Report

- List each command with its result: passed, failed, or not run.
- For a failed command, give the first error.
- For a command that did not run, give the reason (for example, no LocalStack token).
- Never claim a check that you did not run.
- List the decisions that you made without the developer, and the open items.
