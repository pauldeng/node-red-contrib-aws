# Service package guide

This guide tells how to write, test, and publish a service package for AWS in your own repository. A service package adds one Node-RED node for one AWS service. The package uses the shared `aws3-config` node of the core package `@pauldeng/node-red-contrib-aws`.

The core package exports `registerService`, `API_VERSION`, `AwsNodeError`, `normalize`, and `parseNumber`. It also has a test kit (refer to "Test the package"). These items, the editor contract, and the error codes are public. All other files of the core package are private and can change. [Architecture](ARCHITECTURE.md) explains the design.

## What you write

A service package has these files:

- `package.json`
- `nodes/aws3-<service>.js`: the runtime. It calls `registerService`.
- `nodes/aws3-<service>.html`: the editor part. Start from the template `templates/service-node.html` of the core package.
- `examples/`: one example flow for each node.
- `README.md`, `CHANGELOG.md`, `LICENSE`

The package does not make a configuration node. The user selects an `aws3-config` node in your node. The configuration node owns the AWS client and the credentials.

## package.json

Use this convention:

```json
{
  "name": "@your-scope/node-red-contrib-aws-sts",
  "version": "0.1.0",
  "license": "MIT",
  "keywords": ["node-red", "aws"],
  "engines": { "node": ">=24" },
  "node-red": {
    "version": ">=5.0.0",
    "nodes": { "aws3-sts": "nodes/aws3-sts.js" }
  },
  "files": ["nodes/", "examples/", "README.md", "CHANGELOG.md", "LICENSE"],
  "peerDependencies": { "@pauldeng/node-red-contrib-aws": "^0.1.0" },
  "dependencies": { "@aws-sdk/client-sts": "3.1185.0" }
}
```

Obey these rules:

- Put the core package in `peerDependencies`. Do not put it in `dependencies`. With `dependencies`, npm can install a private copy of the core package in your package. Node-RED loads only one `aws3-config` node, from the core package in the user directory. Your node then uses the `registerService` code of its private copy with a configuration node of another version (version skew). The `apiVersion` check of the private copy does not detect this. The caret range `^0.1.0` follows the core version. While core is below 1.0.0, a new minor version of core needs a new release of your package. If your package needs a newer API, `apiVersion` tells the user to update core.
- Set the SDK version of each `@aws-sdk/client-*` package. A caret range, for example `^3.1185.0`, is allowed. An exact pin is also allowed. If you use the same version as the `@aws-sdk/credential-providers` dependency of the core package, the install holds one copy of `@aws-sdk/core`. To read that version, run `npm view @pauldeng/node-red-contrib-aws dependencies`. A different version only costs install size: npm installs a second copy of `@aws-sdk/core`, and the client works with the credentials of the core package. A release test of this repository proves it. The packages in this repository use exact pins.
- Do not add a `"node-red": { "dependencies": [...] }` field. Node-RED hides the editor part of a module that another module lists in this field. The `package.json` of the user directory must list the hidden module too. Npm installs the core package as a peer, so the user directory does not list it. The `aws3-config` node then has no editor part. Without the field, npm installs the peer, and Node-RED shows the configuration node.
- Use a `files` list. Put in it only the runtime files, the editor files, the examples, the README, the changelog, and the license.
- Give the node type the name `aws3-<service>`. The type name must be unique. The runtime and the editor must use the same name.
- Set the `node-red` keyword. Set `node-red.nodes` to the entry files.

## The runtime: registerService

Write the runtime file like this:

```js
const { registerService } = require("@pauldeng/node-red-contrib-aws");
const { STSClient, GetCallerIdentityCommand } = require("@aws-sdk/client-sts");

module.exports = function (RED) {
  registerService(RED, {
    type: "aws3-sts",
    apiVersion: 1,
    client: STSClient,
    operations: { getCallerIdentity: { command: GetCallerIdentityCommand } },
  });
};
```

The module is CommonJS.

### The spec

`registerService(RED, spec)` registers the node type. The `spec` object has these keys:

- `type` (string): the node type name.
- `apiVersion` (optional, integer): the version of this API that the package was written for. The current version is `API_VERSION` (1), which the core package exports. If `apiVersion` is more than the version of the installed core package, `registerService` throws. The message gives both numbers and tells the user to update the core package. Set `apiVersion: 1`.
- `client` (function): the SDK client class. The configuration node makes one client for each class, shared by the node types that use the class. It destroys the client when it closes. Do not make or destroy a client yourself.
- `wrapClient(raw)` (optional, synchronous): returns a wrapper of the raw client, for example a DynamoDB document client. A node type with `wrapClient` gets its own raw client, because a wrapper can change the configuration of the raw client (the DynamoDB document client does). The configuration node keeps the wrapper with that raw client and destroys only the raw client. The wrapper borrows the raw client: it must not own other resources (timers, listeners, sockets), because nothing closes them. If `wrapClient` returns a promise, each message fails with `INVALID_CONFIG`.
- `operations`: an object. Each key is an operation name. The editor `operation` field must use the same names.

The node reads three saved properties: `aws` (the configuration node), `operation`, and `timeout`. The timeout is in seconds, from 1 to 900. The default is 30.

Core also provides these saved properties for every service node. You write no runtime code for them. All are optional:

- `maxConcurrent`: integer from 1 to 1000 (default 10). The number of messages that run at the same time. More messages wait in a FIFO queue.
- `queueLimit`: integer from 0 to 100000 (default 1000). A message that arrives when the queue is full fails with `QUEUE_FULL`.
- `inProp`, `outProp`: the `msg` property paths for the input and the result (default `payload`). A path that is not valid gives `INVALID_CONFIG`. This includes a `[msg.x]` part and the names `__proto__`, `constructor`, and `prototype`. Core checks before the AWS call that it can read the input and write the result. If it cannot (for example, the target is frozen), the message fails with `INVALID_INPUT`.
- `allowOverride`: boolean (default `false`). If it is `false`, a message cannot give another value than the node property for a key of `fields` (`INVALID_INPUT`).
- `credSource`: `config` (default), `profile`, or `keys`. `config` uses the credentials of the `aws3-config` node. `profile` uses the saved property `profile`. `keys` uses the credentials `accessKeyId`, `secretAccessKey`, and `sessionToken` of the service node.

The three credentials are Node-RED credentials. Core registers them for your type. The editor must declare them too (refer to "The editor part"). A package whose editor has none of these properties still works, because core uses the defaults. The lock is then on. The lock does not apply to input that names resources inside it (for example `RequestItems`). The `API_VERSION` stays 1, because the properties are optional.

Validation: `registerService` checks the spec before it registers the node type. A spec that is not valid is an error of the author, not of the user. `registerService` throws a `TypeError` when Node-RED loads the package. The message names the bad key, for example `registerService: operations.get needs exactly one of command or run, and it must be a function`. These cases throw:

- `type` is not a non-empty string.
- `client` is not a function, or `wrapClient` is present and is not a function.
- `operations` is not a plain object with at least one operation.
- An operation does not have exactly one of `command` or `run`, and each must be a function.
- `fields` of an operation is not a plain object of non-empty strings.
- `validate` of an operation is present and is not a function.
- `apiVersion` is present and is not an integer of 1 or more, or is more than `API_VERSION`.

### Operations

Each operation has exactly one of `command` or `run`.

`command` is an SDK command class. The core package sends `new command(input)` and passes a cancel signal. It removes `$metadata` from the response and converts it with `normalize`. The result goes to the output property (`msg.payload` by default).

`run` is an async function for work that one command cannot do, for example requests for many pages. It receives one object: `{ client, input, config, node, signal }`. Its return value is the output property (`msg.payload` by default) as it is. Call `normalize` yourself if you need it. Pass `signal` to every SDK call as `client.send(new Command(input), { abortSignal: signal })`. The SDK option is `abortSignal`. The SDK disregards the key `signal`. A `run` function that disregards `signal` still stops at the time limit, but its work continues in the background.

The `input` is a copy of the input property (`msg.payload` by default). If it is missing or `null`, `input` is `{}`. If it is not a plain object, the message fails with `INVALID_INPUT`. The `config` is the saved properties of the node.

Each operation can also have these keys:

- `fields`: an object that maps a node property to an input key, for example `{ resourceId: "ResourceId" }`. The core package fills the input key from the node property. It fills only a key that is `undefined` in the input. It fills only when the node property is a non-empty string. A node property that is set and is not a string gives `INVALID_CONFIG` at start, so the editor validator of this property must accept only a string (or an unset value). If the input has another value for the key, the message fails with `INVALID_INPUT` (the resource lock), unless the node has `allowOverride`. Fields belong to one operation, so a hidden field never reaches another operation.
- `validate(config)`: synchronous. It runs one time when the node starts. If it returns a promise, the node latches `INVALID_CONFIG`. If it throws an `AwsNodeError`, the node latches the error. The node shows the code in a red ring at once. Each message then fails with this error. Use `validate` for checks of your own properties. Imported flows do not run the editor validators, so the runtime must check the values.

### Helpers

- `new AwsNodeError(code, message, options)`: an error with a stable code. It is a class, so use `new`. Throw it from `run` and `validate`. `options` goes to `Error`, for example `{ cause }`. Do not put a secret, a credential, or an endpoint in the message.
- `parseNumber(value, { name, min, max, integer, def })`: converts a number that the editor saved. If the value is `undefined`, `null`, or `""`, it returns `def`. If the value is a number or a numeric string in the range, it returns the number. In all other cases it throws `INVALID_CONFIG`. Use it in `validate` and in `run`.
- `normalize(value)`: removes the top-level `$metadata`, converts `Uint8Array` to `Buffer`, and converts `Set` to an array.

### Errors

Each input message ends one time. If the operation fails, the core package calls `done(err)` with an `AwsNodeError`. A Catch node reads the code in `msg.error.code`. For an error that the core package wraps, the original error is in `msg.error.cause`. These codes belong to the core package:

- `NO_CONFIG`: the node has no `aws3-config` node, or the configuration node is closed.
- `INVALID_CONFIG`: a property is not valid, for example an unknown `operation` or a `timeout` that is not in range.
- `INVALID_INPUT`: the input property (default `msg.payload`) is not a plain object, cannot be read or written, or the message has another value for a key of `fields` (the lock).
- `QUEUE_FULL`: the queue of the node is full. Core throws it. Your code does not.
- `TIMEOUT`: the time limit ended.

For an error from AWS, the code is the AWS error name, for example `ResourceNotFoundException`. For a network error, the code is the system code, for example `ECONNREFUSED`. If the error has no code, the code is `AWS_ERROR`. Add your own codes only with `AwsNodeError`. The DynamoDB package uses `PAGE_LIMIT`, and the Secrets Manager package uses `PARSE_ERROR`.

When Node-RED stops the node, the core package cancels the messages that are not complete. Those messages do not go to a Catch node.

## The editor part

Copy `templates/service-node.html` from the core package. It is in the installed package at `node_modules/@pauldeng/node-red-contrib-aws/templates/`. Replace the type name, the `OPERATIONS` table, and the fields. Remove the first comment line. If no operation has a field, remove the field rows, the Override row, the related properties, and the row names in the table. Change `paletteLabel`, `label`, and `icon` to fit your service. An icon is the name of a file in the icons of Node-RED, for example `white-globe.svg`, or the name of an SVG file in the `nodes/icons/` folder of your package. Node-RED finds the icons in the `icons` folder next to the node file. Obey these rules:

- Keep `defaults.aws = { type: "aws3-config", required: true }`. Keep the property names `aws`, `operation`, and `timeout`.
- Write the operations one time, in the `OPERATIONS` table at the top of the editor script. Each key is an operation name (the same keys as `spec.operations`). Each value is the list of the rows that the operation shows. The table drives three things: the validator of `operation`, the options of the Operation `<select>`, and the show and hide of the rows. The template builds the options in `oneditprepare`, so the `<select>` is empty in the HTML. Add an operation in two places only: `spec.operations` and `OPERATIONS`. The kit check (below) finds a mismatch.
- Use one class for each row, for example `aws3-sts-resource` for the row `resource`. Keep the script in a function, so that its variables are not global.
- The saved `operation` stays selected when the dialog opens. If the saved value is not in the table, no option is selected. The validator then shows the error in the open dialog.
- Make a validator for an option only when the selected operation uses the option. The runtime does the same. A hidden row must not block a deploy.
- Write each validator for the saved state. Use the open dialog only when it is open, because its controls can differ from `this` until the user saves.
- For a checkbox, set it with `prop("checked", this.option === true)`. Node-RED checks a checkbox for each saved value that is not empty, also for the string `"false"`.
- Write the help text in the same file. List each operation, its input keys, and a link to the AWS API reference. The link has the form `https://docs.aws.amazon.com/<service>/latest/APIReference/API_<Operation>.html`. If an operation has no input key, write "Input: none". List the error codes.
- Use the same rules in the editor and in the runtime. For `timeout`, the range is 1 to 900.
- Keep the core properties of the template: `maxConcurrent`, `queueLimit`, `inProp`, `outProp`, `allowOverride` (only if an operation has `fields`), `credSource`, and `profile` in `defaults`, with their default values and the same validators. Declare the `credentials` `accessKeyId` (text), `secretAccessKey` (password), and `sessionToken` (password) next to `defaults`. Do not put them in `defaults`.
- Keep the rows of the template with these ids: `node-input-maxConcurrent`, `node-input-queueLimit`, `node-input-inProp`, `node-input-outProp`, `node-input-allowOverride` (the row has the class of the resource row, so that it shows with the resource), `node-input-credSource`, `node-input-profile`, `node-input-accessKeyId`, `node-input-secretAccessKey`, and `node-input-sessionToken`. Show the profile row only for `credSource` `profile`, and the three key rows only for `keys`. In `oneditprepare`, make the two property fields `typedInput({ types: ["msg"] })`.
- Write the help for each field, as in the template. If a package has one core property, it must have all of them, because a half update is a mistake.

## The example flow

Put one example flow in `examples/`. It is a JSON file with an array of nodes. Use these nodes:

- A `tab` node.
- An `aws3-config` node with the saved properties `region` (necessary), `endpoint` (optional, empty for public AWS), and `credMode` (`chain`, `profile`, or `keys`; with `profile`, also `profile`). Read [the contract of the configuration node](ARCHITECTURE.md#the-configuration-node-and-client-ownership) for the other fields. Do not put credentials in the file. The default `chain` mode reads them from the environment.
- An Inject node. The payload of an Inject node is a number by default, and a number fails with `INVALID_INPUT`. Set the payload to a JSON object, for example `{}`.
- Your node. The saved properties are `aws` (the id of the `aws3-config` node), `operation`, `timeout`, and your own properties.
- A Debug node.

Give each node `z` with the id of the tab. Do not give the configuration node a `z`.

## Test the package

Use a real Node-RED and a real service. Do not mock the core package. The test kit of the core package does the work that manual steps did before.

Add these `devDependencies` and a `test` script to `package.json`:

```json
{
  "scripts": { "test": "node --test" },
  "devDependencies": {
    "@pauldeng/node-red-contrib-aws": "^0.1.0",
    "node-red": "5.0.10"
  }
}
```

The kit is the subpath `@pauldeng/node-red-contrib-aws/test-kit`. It has these functions:

- `checkService({ nodeFile, htmlFile })`: loads the runtime file and the editor file, and fails if they disagree. It checks that the type names are equal, that the editor `operation` validator accepts each key of `spec.operations` and rejects an unknown key, and that `name`, `aws`, `operation`, `timeout`, and each `fields` property are in `defaults`. If the package has one core property, it must have all of them (with the default values, the credentials outside `defaults`, and the row ids of the template). A relative path is relative to the current directory.
- `loadEditorDef(htmlFile, $)`: runs the editor script with a fake `RED` and returns the node definition. `$` is an optional fake jQuery. Use it to test your own validators and `oneditprepare`.
- `startNodeRed({ packageDir, settings, env, redJs, userDir })`: starts a real Node-RED with a temporary user directory and a free port. It returns helpers, for example `deploy`, `inject`, `waitForDebug`, `waitForStatus`, `api`, and `stop`. Set `packageDir` to the root of your package (the directory of your `package.json`). Your package is not in `node_modules`, so Node-RED loads it with its `nodesDir` setting, with its icons and examples. Node-RED loads `aws3-config` from the core package in your `node_modules`. `startNodeRed` finds `node-red/red.js` in your project (the current directory), not in the core package. Give `redJs` to use another Node-RED. Register `waitForDebug` and `waitForStatus` before you deploy or inject, because they do not replay earlier messages.
- `isolatedEnv(extra)`: the environment of the child process. It is the environment of your shell without the `AWS_*` variables and `LOCALSTACK_AUTH_TOKEN`, with the AWS configuration files and the metadata service turned off. The test of your package does not use credentials of the host. Pass what the child process needs in `env` of `startNodeRed`.

This is a complete test file, `test/sts.test.js`. It uses only the kit. It checks the editor and the runtime part, then deploys the example flow, sends a message, and checks `msg.payload`:

```js
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { checkService, startNodeRed } = require("@pauldeng/node-red-contrib-aws/test-kit");

const root = path.join(__dirname, "..");

test("the editor part and the runtime part agree", () => {
  const { type } = checkService({
    nodeFile: path.join(root, "nodes/aws3-sts.js"),
    htmlFile: path.join(root, "nodes/aws3-sts.html"),
  });
  assert.equal(type, "aws3-sts");
});

// The service is LocalStack or another local endpoint. Set AWS_ENDPOINT_URL to run this test.
const endpoint = process.env.AWS_ENDPOINT_URL;
test(
  "getCallerIdentity returns the caller identity",
  { skip: !endpoint && "AWS_ENDPOINT_URL is not set" },
  async () => {
    const nr = await startNodeRed({
      packageDir: root,
      env: { AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test" },
    });
    try {
      const flow = JSON.parse(await readFile(path.join(root, "examples/getCallerIdentity.json"), "utf8"));
      Object.assign(
        flow.find((n) => n.type === "aws3-config"),
        { region: process.env.AWS_REGION ?? "us-east-1", endpoint },
      );
      await nr.deploy(flow);
      const seen = nr.waitForDebug((d) => d.id === "sts-debug"); // wait before inject
      await nr.inject("sts-inject");
      const { msg } = await seen;
      assert.match(msg.Account, /^\d{12}$/);
      assert.equal(msg.$metadata, undefined);
    } finally {
      await nr.stop();
    }
  },
);
```

Write more runtime tests. Send a message that fails and check `msg.error.code`. For a local service, give any non-empty value for `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in `env`, and set `endpoint` of `aws3-config`. Use LocalStack or a test account.

The kit does not test the tarball. Do that in "Publish the package".

## Publish the package

1. Run `npm pack --dry-run`. Make sure that the list has only the files that the package needs. It must not have tests or local files.
2. Install the tarball in a clean Node-RED:
   1. Run `npm pack` in your package and in the core package. Each command makes a `.tgz` file.
   2. Make a temporary directory outside every repository. Install Node-RED in it. Node-RED scans all `node_modules` directories above its own install. Inside a repository, it can load packages that you did not install.
   3. Make a second temporary directory for the user directory. Put a `package.json` in it. If the core package is not in a registry, add this entry: `"overrides": { "@pauldeng/node-red-contrib-aws": "file:/path/to/core.tgz" }`.
   4. Run `npm install` in the user directory with the path of your tarball. Do not use `--legacy-peer-deps`. Npm installs the core peer.
   5. Start Node-RED with `red.js -u <user directory>`. Open `/nodes` with the header `Accept: application/json`. Make sure that your type and `aws3-config` are in the list and that the module has no `err`. Open `/nodes` with the header `Accept: text/html`. Make sure that it has `data-template-name="aws3-config"`.
   6. Deploy the example flow. Make sure that the Debug node shows the correct `msg.payload`.
   7. Open the editor. Save the node. Open it again. Make sure that the values remain.
   8. Run `npm ls @aws-sdk/core`. A different SDK client version can give more than one copy. This is not always the case.
3. Update `CHANGELOG.md`. Set the version. Make sure that the npm registry does not contain this name and version.
4. Run `npm publish --access public` for a scoped package.
5. Install the published package in a clean user directory. Restart Node-RED. Deploy an example flow.

A user installs the package with the Palette Manager or with `npm install` in the user directory. Npm installs the core package as a peer. The user must restart Node-RED after each install and each removal. The Palette Manager loads only the service node when it installs a service package. It does not load `aws3-config`, and it does not show a restart message. The service node cannot select a configuration node until Node-RED restarts. Put this note in the README of your package. A broken release needs a new version. Do not publish the same version again.

## What core protects, and what it cannot

Core keeps its own promises for each message of your node: each message ends one time with `done()` or `done(err)`, the time limit and a close end a message also when your `run` disregards the signal, an error that your code throws becomes an `AwsNodeError`, and a rejected promise of `run`, `validate`, or `wrapClient` does not stop Node-RED.

Your package runs in the Node-RED process with all its rights. Core cannot stop code that runs a synchronous loop, keeps sockets or timers open after the time limit, reads the credentials that the process can read, or changes shared objects. Users must install only packages that they trust. To isolate a package that you do not trust, run it in another Node-RED process with its own AWS credentials.
