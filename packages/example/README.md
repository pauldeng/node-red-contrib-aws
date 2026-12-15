# Example service package (template)

This folder is a complete service package for `@pauldeng/node-red-contrib-aws`. It is a template. Copy it to make a service package for one AWS service. It is private. It is never published.

The example does not call AWS. Its client `lib/example-client.js` is a stand-in with the shape of an AWS SDK v3 client. The node type is `aws3-example`. It has four operations:

- `echo`: returns the input `Message`. The input key `DelayMs` makes the call wait. The wait stops when the signal aborts.
- `getItem`: reads one item. The node property `itemId` fills the input key `ItemId` (the resource lock).
- `putItem`: writes an item to a store. The store is a destination key: the node property `storeId` fills `StoreId`, it is required, and Override is never allowed for it.
- `listItems`: with All pages off (the default), reads one page and returns its `NextToken`. With All pages on, reads each page. If more pages remain after Max pages (1 to 100, default 10), it fails with `PAGE_LIMIT`.

## Documents

- [Guide](GUIDE.md): the API, the rules, SDK versions, tests, CI, and publish.
- [Checklist](CHECKLIST.md): the gates before a release, each with a check.
- [Security](SECURITY.md): the security checks for a service package.
- [Agent guide](AGENTS.md): the procedure for an AI assistant that builds a package from this template.
- [Prompts](PROMPTS.md): prompts to give an AI assistant for each task.

## Tested with AI assistants

We tested this template with more than one AI model. Each model built the same package (Amazon S3) from this folder, in a separate folder. The later runs used the prompts of [PROMPTS](PROMPTS.md):

| Model                    | Tool        | Run                                          |
| ------------------------ | ----------- | -------------------------------------------- |
| Claude Haiku             | Claude Code | Two runs                                     |
| Cursor Composer 2.5 Fast | Cursor CLI  | One prompt                                   |
| GPT-6.1-terra (high)     | Codex CLI   | One-time mode: no questions to the developer |

Each mistake of a model became a general rule, a pattern, or a check in these documents. The package `packages/s3` of the monorepo started from a Haiku run. A test does not prove that every model makes a correct package. Review the result, and do each gate of the [checklist](CHECKLIST.md).

## Make a service package in 6 steps

1. **Copy.** Copy this folder to a new, empty repository. The folder becomes the repository root. `.github/workflows/ci.yml` runs only at the root. `.gitignore` keeps `node_modules`, test output, `.env` files, local mise files, and tarballs out of git.
2. **Rename and install.** Apply the rename map below. Remove `"private": true` from `package.json`. Delete `package-lock.json` (it keeps the old name). Run `npm install`. If the core package is not in the npm registry yet, install it from a tarball first (refer to "Install the core package" in the [guide](GUIDE.md)).
3. **Replace the client.** Delete `lib/example-client.js` and its unit test `test/unit/example-client.test.js`. Add `@aws-sdk/client-<service>` with the exact version that the guide gives (refer to "SDK version management" in the [guide](GUIDE.md)). Import the client and the command classes from it. Write unit tests for your own helpers.
4. **Map the operations.** In `nodes/aws3-<service>.js`, write one entry in `operations` for each AWS operation. Use `command` for one SDK call. Use `run` for pages or more calls. Add `fields` for each input key that names a resource. Lock each destination key (refer to "Destination keys" in the [guide](GUIDE.md)). Then write the same keys in these places: the `OPERATIONS` table of `nodes/aws3-<service>.html`, the help text, the example flow, and the tests.
5. **Search for the template names.** Run the search below. It must find nothing.
6. **Pass the checklist.** Do each gate of the [checklist](CHECKLIST.md). Report each check as passed, failed, or not run.

## Rename map

Rename these files. Keep the folder name `examples/` and the `examples/` entry of `files` in `package.json`: Node-RED finds the example flows only in `examples/`.

| File                                | New name                              |
| ----------------------------------- | ------------------------------------- |
| `nodes/aws3-example.js`             | `nodes/aws3-<service>.js`             |
| `nodes/aws3-example.html`           | `nodes/aws3-<service>.html`           |
| `nodes/icons/aws3-example.svg`      | `nodes/icons/aws3-<service>.svg`      |
| `examples/01-echo-and-get.json`     | `examples/01-<first-operation>.json`  |
| `test/runtime/aws3-example.test.js` | `test/runtime/aws3-<service>.test.js` |
| `test/e2e/aws3-example.spec.js`     | `test/e2e/aws3-<service>.spec.js`     |

Replace these identifiers in the text of all files. Do not replace the word `example` everywhere: that also changes `examples/` and the words "for example".

| Find                                                                                                            | Replace with                                                                                        |
| --------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `@pauldeng/node-red-contrib-aws-example`                                                                        | `@<your-scope>/node-red-contrib-aws-<service>`, with your own npm scope                             |
| `aws3-example` (type, file names, icon, row classes such as `aws3-example-itemId`)                              | `aws3-<service>`, for example `aws3-sqs`                                                            |
| `01-echo-and-get.json`                                                                                          | `01-<first-operation>.json`                                                                         |
| `"example"` and `"example "` in `paletteLabel` and `label` of the editor file                                   | The short name of the service, for example `"sqs"`                                                  |
| `Example` in the help, the example flow, and the tab label                                                      | `<Service>`, for example `SQS`                                                                      |
| `ExampleClient`, `EchoCommand`, `GetItemCommand`, `ListItemsCommand`, `PutItemCommand`, `../lib/example-client` | The client, the command classes, and the module of `@aws-sdk/client-<service>`                      |
| `"private": true`                                                                                               | Remove it                                                                                           |
| `repository.url`, `bugs`, `homepage` in `package.json`                                                          | The URLs of your repository                                                                         |
| `repository.directory` in `package.json`                                                                        | Remove it: your package is the root of its repository                                               |
| `LICENSE`                                                                                                       | Keep the existing copyright line and notice. Add a line `Copyright (c) <year> <your name>` under it |

The search of step 5 includes files that git does not track yet. `-s` hides the error for a folder that your package does not have, for example `lib`. It does not search the documents, so their text "for example" and the template names in this README do not match:

```
grep -rsnE "aws3-example|aws-example|ExampleClient|example-client|EchoCommand|01-echo-and-get" --exclude-dir=node_modules package.json nodes lib examples test .github
```

## File map

| File                                | Why it exists                                                                                                     |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `package.json`                      | Name, the core peer, the files list, the Node-RED entry, and the scripts.                                         |
| `lib/example-client.js`             | The stand-in client. Replace it with `@aws-sdk/client-<service>`.                                                 |
| `nodes/aws3-example.js`             | The runtime. It calls `registerService` with the operations.                                                      |
| `nodes/aws3-example.html`           | The editor part: the `OPERATIONS` table, the fields, the validators, and the help. From the core template.        |
| `examples/01-echo-and-get.json`     | The example flow. The Import menu of Node-RED shows it.                                                           |
| `test/unit/`                        | Tests of pure logic: the helpers that the node file exports, and validators.                                      |
| `test/runtime/`                     | Tests in a real Node-RED with the test kit of the core package.                                                   |
| `test/e2e/`, `playwright.config.js` | Tests of the editor dialog in Chromium.                                                                           |
| `.gitignore`                        | Keeps `node_modules`, test output, `.env` files, local mise files, and tarballs out of git.                       |
| `.github/workflows/ci.yml`          | The CI workflow for the copied repository. It runs on `push` and `pull_request` only.                             |
| `README.md`                         | This file. Rewrite it for the users of your package: install, the restart note, and the operations.               |
| `GUIDE.md`                          | The API reference and the rules.                                                                                  |
| `CHECKLIST.md`                      | The gates before a release.                                                                                       |
| `SECURITY.md`                       | The security checks. Rewrite it as the security policy of your package.                                           |
| `AGENTS.md`, `CLAUDE.md`            | The guide for AI assistants. `CLAUDE.md` only loads `AGENTS.md`.                                                  |
| `PROMPTS.md`                        | Prompts for an AI assistant: start a package, add an operation, runtime tests, real AWS run, review, SDK upgrade. |
| `CHANGELOG.md`, `LICENSE`           | The change log and the license.                                                                                   |

## Commands

Run these commands in the package folder. In this monorepo, add `-w packages/example` and run them at the root.

| Command                 | What it does                                                                                                                  |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`         | Runs `node-red-aws-check`: package metadata, editor contract, and async style.                                                |
| `npm test`              | Runs the check, the unit tests, and the runtime tests.                                                                        |
| `npm run test:unit`     | Runs the unit tests.                                                                                                          |
| `npm run test:runtime`  | Runs the runtime tests in a real Node-RED. The example needs no AWS. A real package needs Docker and `LOCALSTACK_AUTH_TOKEN`. |
| `npm run test:coverage` | Runs the unit and the runtime tests with coverage. It fails below the limits.                                                 |
| `npm run test:e2e`      | Runs the editor tests in Chromium. Run `npx playwright install chromium` one time.                                            |
| `npm run audit`         | Runs `npm audit --omit=dev`. It fails for an advisory at any level.                                                           |
