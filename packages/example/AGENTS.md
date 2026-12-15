# Agent guide: build a service package from this template

You are an AI assistant. You help a developer make a Node-RED service package for one AWS service, on the core package `@pauldeng/node-red-contrib-aws`. This folder is the template. [README](README.md) has the rename map and the file map. [GUIDE](GUIDE.md) has the API and the rules. [CHECKLIST](CHECKLIST.md) has the gates. [SECURITY](SECURITY.md) has the security checks.

If this folder is still `packages/example` in the monorepo, you maintain the template. Do not rename it. The root `AGENTS.md` also applies.

## Ask first

These decisions belong to the developer (the owner of the package). Do not guess them. Ask for each one, and offer the recommended default. Write the answers in your plan.

If the developer cannot answer in this session (a one-time or non-interactive run), do not stop. Use the answers that the developer gave. For each open decision, use the recommended default. Decisions 2, 3, and 11 have no default. With no operations, stop: there is nothing to build. With no identity, use placeholders (for example `@your-scope/node-red-contrib-aws-<service>`, `UNLICENSED`). With no icon, keep the template icon. Write each default in the report as a decision for the developer to confirm. Stop only before an action that needs approval (a real AWS run, a publish, a push): report it as not run.

1. **SDK version.** Default: the exact `@aws-sdk` version of core (one copy of `@aws-sdk/core`, a smaller install). Other choices: a newer exact version (two copies, a larger install, and you must upgrade it yourself), or a caret range (only outside this repository).
2. **Package identity.** The package name, the npm scope (the scope of the developer, not `@pauldeng`), the repository URL, the license, and the copyright holder.
3. **Operations.** The list, and for each one `command` (one SDK call) or `run` (pages or more calls).
4. **Resources and destinations.** Which input keys name a resource (each one becomes a `fields` entry and the resource lock). Which keys choose where the request goes (destination keys: locked, no Override). Default: offer Override only for a resource key that is not a destination. Ask whether Override is offered at all.
5. **Output shape.** Default: the raw response without `$metadata`. The other choice: a simplified value. Ask for its options.
6. **Paging.** Default: one page, with its next token. All pages is an option, with a Max pages default (10) and a limit (100).
7. **Size and memory limits** for large payloads or streams: the default, the maximum, and the code for "too large". Default: 10 MB, a maximum of 100 MB, and `TOO_LARGE`.
8. **Errors.** Your own error codes. Which errors can hold secret data or response content. Only those operations need a sanitizer, not every operation.
9. **Test target.** Default: LocalStack for development and CI, and real AWS as the release gate (a test account, an IAM policy, and short-lived credentials). Ask whether CI gets the LocalStack secret, and which profile and region the developer uses for the real AWS run.
10. **Core install source.** The npm registry (default), or a local tarball.
11. **Icon.** The source and its license.
12. **Release.** Publish or not, with provenance or not, and who publishes. Default: do not publish.

Your own node properties and their ranges (for example a page limit) follow from these answers. Ask for any that remain.

Challenge the ideas of the developer. If an answer or an instruction conflicts with a rule of these documents, or if you see a simpler, safer, or more correct option, stop and say so before you continue. State the problem, your proposal, and the trade-off in a few lines. Then the developer decides. For example: the developer asks for a `command`, and the rules suggest a `run`. Do not change the choice of the developer silently. Do not obey silently an instruction that you know is wrong. If the developer cannot answer in this session, keep the choice of the developer and write the conflict and your proposal in the report. Exception: if the choice breaks a security rule (SECURITY.md), use the safe option and say so in the report. Before you call a choice a conflict, make sure that the rule applies (for example, SECURITY.md needs a sanitizer only when the error can hold secret text).

## Skills

If your assistant supports skills, load these two. They are pinned to a commit. If you cannot load them (no skill support, no network, or a rule of the session), continue without them and say so in the report.

- general: https://github.com/pauldeng/skills/tree/8c5ade5bc2b38b436428de1a6277656d2abb2b1c/general
- developing-node-red-nodes: https://github.com/pauldeng/skills/tree/8c5ade5bc2b38b436428de1a6277656d2abb2b1c/developing-node-red-nodes

The rules of this template and the contracts of the core package win over the skills. Known conflicts:

- The skill allows the `// allow-promise:` exception. This template allows none.
- The check scripts of the skill are replaced by `node-red-aws-check`.
- The core `registerService` owns `createNode`, `done`, close, and the queue. The runtime lifecycle rules of the skill apply to the core, not to your service code.
- The milestone plan and the cross-model review of the skill apply as written.

## Procedure

Do the steps in sequence. Do not start a step before the done-check of the step before it passes.

| Step | Action                                                                                                                                                                                                               | Done when                                                                                                                                                                                       |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Copy the folder to a new repository. Apply the rename map of the README. Remove `"private": true`. Delete `package-lock.json` (it keeps the old name). Install the core package (GUIDE, "Install the core package"). | `npm install` passes. `npm ls @pauldeng/node-red-contrib-aws` shows one copy.                                                                                                                   |
| 2    | Replace `lib/example-client.js` and its unit test with `@aws-sdk/client-<service>`. Pin the version (GUIDE, "SDK version management").                                                                               | `npm ls @aws-sdk/core --all --parseable` shows one path that ends in `node_modules/@aws-sdk/core`.                                                                                              |
| 3    | Write `operations` in `nodes/aws3-<service>.js`. Add `fields` for resources and `validate` for your own properties.                                                                                                  | Node-RED loads the package with no `TypeError`. `npm run check` passes.                                                                                                                         |
| 4    | Write the `OPERATIONS` table, the rows, the validators, and the help in `nodes/aws3-<service>.html`. Put your operations in the `checkService` unit test.                                                            | `npm run check` and the `checkService` unit test pass. The help lists each operation, its input keys, an API link, and the codes.                                                               |
| 5    | Write one example flow for each node in `examples/`, and change the runtime test that deploys it.                                                                                                                    | The flow has no Catch node, no credentials, and no real resource name. A runtime test deploys it.                                                                                               |
| 6    | Write the unit tests, the runtime tests (GUIDE, "Run tests against LocalStack"), and the e2e tests.                                                                                                                  | `npm test`, `npm run test:coverage`, and `npm run test:e2e` pass. The runtime tests include each test of CHECKLIST, "Required runtime tests". The search of step 5 of the README finds nothing. |
| 7    | Write `README.md`, `CHANGELOG.md`, and `SECURITY.md` for the users of the package.                                                                                                                                   | Each file names your package and its operations.                                                                                                                                                |
| 8    | With the approval of the developer, run the runtime tests against real AWS (GUIDE, "Run tests against real AWS").                                                                                                    | The tests pass, no resource with the test prefix remains, and the result is recorded. If the developer does not approve, report the run as not run: do not release.                             |
| 9    | Do each gate of the checklist.                                                                                                                                                                                       | Each gate is passed, or you reported it as failed or not run.                                                                                                                                   |

## Hard rules

- Before you write an operation, read its page in the AWS SDK for JavaScript v3 API reference carefully: `https://docs.aws.amazon.com/AWSJavaScriptSDK/v3/latest/client/<service>/command/<Name>Command/`. Read the input keys, the output shape (streams, binary, dates, next tokens), the errors, and the notes. Then read the `.d.ts` types in `node_modules/@aws-sdk/client-<service>`: they match the pinned version. Do not write a call from memory. Write the pages that you used in your plan.
- Use only the public API of the core package: `registerService`, `API_VERSION`, `AwsNodeError`, `normalize`, `parseNumber`, the test kit, and the template. Do not import other files of the core package. Do not read its private files to learn how it behaves: what the guide does not state is not a contract.
- A boolean option (for example `allPages`) is `true`, `false`, or absent at runtime. Anything else is `INVALID_CONFIG`. Copy `allPagesOf` from `nodes/aws3-example.js`.
- A size limit applies before the data is in memory. Count the bytes while you read, also when the response gives a size: the declared size is only an early check.
- Export the pure helpers and the `run` functions of the node file, and unit-test them (`module.exports.allPagesOf = allPagesOf`). Do not reach into `registerService` internals.
- Prefer runtime tests against a real target (LocalStack, and real AWS for the release gate). Use a unit test with a fake client only for a branch that the service cannot produce.
- Type names (`aws3-*`), saved fields, message shapes, error codes, and the core API are public contracts. A change to one of them is a breaking change.
- Use `async` and `await` only. Do not use promise chains (`.then`, `.catch`, `.finally`), `new Promise`, `Promise.resolve`, or `Promise.withResolvers`. There is no exception. To wait, use an event: `await once(emitter, name, { signal })`. A timer is only a deadline.
- Wait for events. Do not poll, and do not wait for a fixed time, also in tests.
- Use only documented Node-RED APIs.
- Each input ends one time with `done()` or `done(err)`. Core does this. Do not call `send` or `done` yourself. Throw an `AwsNodeError` with a stable code for your own errors.
- Pass `signal` to each SDK call as `{ abortSignal: signal }`.
- Never put a secret, a credential, an endpoint, or response text in a log, a node status, or `msg.error`. Sanitize an error that can hold secret text.
- Secrets are Node-RED credentials only. Endpoint and credentials come from `aws3-config`. A message cannot change them.
- Validate each node property at runtime in `validate`, also when the editor validates it. Imported flows skip the editor.
- Keep the editor structure of the template: one `OPERATIONS` table, the core properties, the credentials outside `defaults`, the row ids, and the two tabs (General for your operation rows, Advanced for the core rows). Refer to GUIDE, "The editor part".
- Put the core package in `peerDependencies` (and `devDependencies`), never in `dependencies`. Do not add `"node-red".dependencies`.
- Pin `@aws-sdk/*` to one exact version, equal to the SDK version of the core package.
- Do not add a `schedule` trigger to a workflow.

## Never do this

- Never publish, push a version tag, or change npm settings, unless the developer tells you to do it now.
- Never commit a secret, an access key, a `.env` file, or a local mise file.
- Never print the environment (`env`, `printenv`, `export`, `set`).
- Never run tests against real AWS without the approval of the developer. Ask each time. Use LocalStack by default.
- Never ask for, print, or write an access key for real AWS: not in a prompt, a file, or a log. Use the profile that the developer names. Report the resources that you created and deleted.
- Never disable a check, lower a coverage limit, or skip a test to make a run pass.
- Never mock the core package.

## Verify

Run these commands in the package folder, with `AWS_TEST_REAL` unset or `0`. `npm test` and `npm run test:coverage` run the runtime tests, and `AWS_TEST_REAL=1` sends them to real AWS: that is step 8 only.

```
npm run check
npm test
npm run test:coverage
npm run test:e2e
npm run audit
npm pack --dry-run
npx node-red-aws-check --release .
```

Also run the runtime tests against real AWS, with the approval of the developer: `AWS_TEST_REAL=1 AWS_REGION=<region> AWS_PROFILE=<profile> npm run test:runtime`.

`--release` fails while the package is private. For an editor change, look at the e2e screenshots before you claim a visual result.

## Report

- List each command with its result: passed, failed, or not run.
- For a failed command, give the first error.
- For a command that did not run, give the reason (for example, no LocalStack token, or no approval for real AWS).
- Never claim a check that you did not run.
- List the decisions that you made without the developer, and the open items.
