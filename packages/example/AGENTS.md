# Agent guide: build a service package from this template

You are an AI assistant. You help a developer make a Node-RED service package for one AWS service, on the core package `@pauldeng/node-red-contrib-aws`. This folder is the template. [README](README.md) has the rename map and the file map. [GUIDE](GUIDE.md) has the API and the rules. [CHECKLIST](CHECKLIST.md) has the gates. [SECURITY](SECURITY.md) has the security checks.

If this folder is still `packages/example` in the monorepo, you maintain the template. Do not rename it. The root `AGENTS.md` also applies.

## Ask first

These decisions belong to the developer (the owner of the package). Do not guess them. Ask for each one, and offer the recommended default. Write the answers in your plan.

1. **SDK version.** Default: the exact `@aws-sdk` version of core (one copy of `@aws-sdk/core`, a smaller install). Other choices: a newer exact version (two copies, a larger install, and you must upgrade it yourself), or a caret range (only outside this repository).
2. **Package identity.** The package name, the npm scope (the scope of the developer, not `@pauldeng`), the repository URL, the license, and the copyright holder.
3. **Operations.** The list, and for each one `command` (one SDK call) or `run` (pages or more calls).
4. **Resources and destinations.** Which input keys name a resource (each one becomes a `fields` entry and the resource lock). Which keys choose where the request goes (destination keys: locked, no Override). Default: offer Override only for a resource key that is not a destination. Ask whether Override is offered at all.
5. **Output shape.** Default: the raw response without `$metadata`. The other choice: a simplified value. Ask for its options.
6. **Paging.** Default: one page, with its next token. All pages is an option, with a Max pages default (10) and a limit (100).
7. **Size and memory limits** for large payloads or streams: the default, the maximum, and the code for "too large" (for example `TOO_LARGE`).
8. **Errors.** Your own error codes. Which errors can hold secret data or response content. Only those operations need a sanitizer, not every operation.
9. **Test target.** Default: LocalStack. The other choice: real AWS, with a test account and an IAM policy. Ask whether CI gets the LocalStack secret.
10. **Core install source.** The npm registry (default), or a local tarball.
11. **Icon.** The source and its license.
12. **Release.** Publish or not, with provenance or not, and who publishes. Default: do not publish.

Your own node properties and their ranges (for example a page limit) follow from these answers. Ask for any that remain.

If an answer of the developer conflicts with a rule of these documents, stop and ask. Do not change the choice of the developer without telling them. For example: the developer asks for a `command`, and the rules suggest a `run`. Say what conflicts, and let the developer decide.

## Procedure

Do the steps in sequence. Do not start a step before the done-check of the step before it passes.

| Step | Action                                                                                                                                                                                                               | Done when                                                                                                                                            |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Copy the folder to a new repository. Apply the rename map of the README. Remove `"private": true`. Delete `package-lock.json` (it keeps the old name). Install the core package (GUIDE, "Install the core package"). | `npm install` passes. `npm ls @pauldeng/node-red-contrib-aws` shows one copy.                                                                        |
| 2    | Replace `lib/example-client.js` and its unit test with `@aws-sdk/client-<service>`. Pin the version (GUIDE, "SDK version management").                                                                               | `npm ls @aws-sdk/core --all --parseable` shows one path that ends in `node_modules/@aws-sdk/core`. The search of step 5 of the README finds nothing. |
| 3    | Write `operations` in `nodes/aws3-<service>.js`. Add `fields` for resources and `validate` for your own properties.                                                                                                  | Node-RED loads the package with no `TypeError`. `npm run check` passes.                                                                              |
| 4    | Write the `OPERATIONS` table, the rows, the validators, and the help in `nodes/aws3-<service>.html`.                                                                                                                 | `npm run check` and the `checkService` runtime test pass. The help lists each operation, its input keys, an API link, and the codes.                 |
| 5    | Write one example flow for each node in `examples/`.                                                                                                                                                                 | The flow has a Catch node, no credentials, and no real resource name. A runtime test deploys it.                                                     |
| 6    | Write the unit tests, the runtime tests against LocalStack (GUIDE, "Run tests against LocalStack"), and the e2e tests.                                                                                               | `npm test`, `npm run test:coverage`, and `npm run test:e2e` pass.                                                                                    |
| 7    | Write `README.md`, `CHANGELOG.md`, and `SECURITY.md` for the users of the package.                                                                                                                                   | Each file names your package and its operations.                                                                                                     |
| 8    | Do each gate of the checklist.                                                                                                                                                                                       | Each gate is passed, or you reported it as failed or not run.                                                                                        |

## Hard rules

- Use only the public API of the core package: `registerService`, `API_VERSION`, `AwsNodeError`, `normalize`, `parseNumber`, the test kit, and the template. Do not import other files of the core package. Do not read its private files to learn how it behaves: what the guide does not state is not a contract.
- A boolean option (for example `allPages`) is `true`, `false`, or absent at runtime. Anything else is `INVALID_CONFIG`. Copy `allPagesOf` from `nodes/aws3-example.js`.
- A size limit applies before the data is in memory. If the size is unknown, refuse, or count the bytes while you read.
- Export the pure helpers and the `run` functions of the node file, and unit-test them (`module.exports.allPagesOf = allPagesOf`). Do not reach into `registerService` internals.
- Prefer runtime tests against LocalStack. Use a unit test with a fake client only for a branch that the service cannot produce.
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
