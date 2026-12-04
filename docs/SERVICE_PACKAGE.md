# Service package guide

This guide tells how to write, test, and publish a service package for AWS in your own repository. A service package adds one Node-RED node for one AWS service. The package uses the shared `aws3-config` node of the core package `@pauldeng/node-red-contrib-aws`.

The core package exports four items: `registerService`, `AwsNodeError`, `normalize`, and `parseNumber`. These items, the editor contract, and the error codes are public. All other files of the core package are private and can change. [Architecture](ARCHITECTURE.md) explains the design.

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
  "peerDependencies": { "@pauldeng/node-red-contrib-aws": ">=0.1.0 <1.0.0" },
  "dependencies": { "@aws-sdk/client-sts": "3.1184.0" }
}
```

Obey these rules:

- Put the core package in `peerDependencies`. Do not put it in `dependencies`. A second copy of the core package registers `aws3-config` twice.
- Pin each `@aws-sdk/client-*` package to an exact version. Use the same version as the `@aws-sdk/credential-providers` dependency of the core package. To read it, run `npm view @pauldeng/node-red-contrib-aws dependencies`. A different version installs a second copy of `@aws-sdk/core`.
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
    client: STSClient,
    operations: { getCallerIdentity: { command: GetCallerIdentityCommand } },
  });
};
```

The core package exports `registerService`, `AwsNodeError`, `normalize`, and `parseNumber`. The module is CommonJS.

### The spec

`registerService(RED, spec)` registers the node type. The `spec` object has these keys:

- `type` (string): the node type name.
- `client`: the SDK client class. The configuration node makes one client for each class. It destroys the client when it closes. Do not make or destroy a client yourself.
- `wrapClient(raw)` (optional): returns a wrapper of the raw client, for example a DynamoDB document client. The configuration node keeps the wrapper with the raw client.
- `operations`: an object. Each key is an operation name. The editor `operation` field must use the same names.

The node reads three saved properties: `aws` (the configuration node), `operation`, and `timeout`. The timeout is in seconds, from 1 to 900. The default is 30.

### Operations

Each operation has exactly one of `command` or `run`.

`command` is an SDK command class. The core package sends `new command(input)` and passes a cancel signal. It removes `$metadata` from the response and converts it with `normalize`. The result is `msg.payload`.

`run` is an async function for work that one command cannot do, for example requests for many pages. It receives one object: `{ client, input, config, node, signal }`. Its return value is `msg.payload` as it is. Call `normalize` yourself if you need it. Pass `signal` to every SDK call as `client.send(new Command(input), { abortSignal: signal })`. The SDK option is `abortSignal`. The SDK disregards the key `signal`. A `run` function that disregards `signal` still stops at the time limit, but its work continues in the background.

The `input` is a copy of `msg.payload`. If `msg.payload` is missing or `null`, `input` is `{}`. If `msg.payload` is not a plain object, the message fails with `INVALID_INPUT`. The `config` is the saved properties of the node.

Each operation can also have these keys:

- `fields`: an object that maps a node property to an input key, for example `{ resourceId: "ResourceId" }`. The core package fills the input key from the node property. It fills only a key that is `undefined` in the input. It fills only when the node property is a non-empty string. Fields belong to one operation, so a hidden field never reaches another operation.
- `validate(config)`: runs one time when the node starts. If it throws an `AwsNodeError`, the node latches the error. The node shows the code in a red ring at once. Each message then fails with this error. Use `validate` for checks of your own properties. Imported flows do not run the editor validators, so the runtime must check the values.

### Helpers

- `new AwsNodeError(code, message, options)`: an error with a stable code. It is a class, so use `new`. Throw it from `run` and `validate`. `options` goes to `Error`, for example `{ cause }`. Do not put a secret, a credential, or an endpoint in the message.
- `parseNumber(value, { name, min, max, integer, def })`: converts a number that the editor saved. If the value is `undefined`, `null`, or `""`, it returns `def`. If the value is a number or a numeric string in the range, it returns the number. In all other cases it throws `INVALID_CONFIG`. Use it in `validate` and in `run`.
- `normalize(value)`: removes the top-level `$metadata`, converts `Uint8Array` to `Buffer`, and converts `Set` to an array.

### Errors

Each input message ends one time. If the operation fails, the core package calls `done(err)` with an `AwsNodeError`. A Catch node reads the code in `msg.error.code`. For an error that the core package wraps, the original error is in `msg.error.cause`. These codes belong to the core package:

- `NO_CONFIG`: the node has no `aws3-config` node, or the configuration node is closed.
- `INVALID_CONFIG`: a property is not valid. This includes an operation that has both or neither of `command` and `run`.
- `INVALID_INPUT`: `msg.payload` is not a plain object.
- `TIMEOUT`: the time limit ended.

For an error from AWS, the code is the AWS error name, for example `ResourceNotFoundException`. For a network error, the code is the system code, for example `ECONNREFUSED`. If the error has no code, the code is `AWS_ERROR`. Add your own codes only with `AwsNodeError`. The DynamoDB package uses `PAGE_LIMIT`, and the Secrets Manager package uses `PARSE_ERROR`.

When Node-RED stops the node, the core package cancels the messages that are not complete. Those messages do not go to a Catch node.

## The editor part

Copy `templates/service-node.html` from the core package. It is in the installed package at `node_modules/@pauldeng/node-red-contrib-aws/templates/`. Replace the type name, the operations, and the fields. Remove the first comment line. Look at the operations. If no operation has a field, remove the field rows and the related properties. Remove the code in `oneditprepare` that shows the rows. Change `paletteLabel`, `label`, and `icon` to fit your service. An icon is the name of a file in the icons of Node-RED, for example `white-globe.svg`, or the name of an SVG file in the `nodes/icons/` folder of your package. Node-RED finds the icons in the `icons` folder next to the node file. Obey these rules:

- Keep `defaults.aws = { type: "aws3-config", required: true }`. Keep the property names `aws`, `operation`, and `timeout`.
- Give each operation the form rows that it needs. Show and hide the rows in `oneditprepare`. Use one class for each row.
- Make a validator for an option only when the selected operation uses the option. The runtime does the same. A hidden row must not block a deploy.
- Write each validator for the saved state. Use the open dialog only when it is open, because its controls can differ from `this` until the user saves.
- For a checkbox, set it with `prop("checked", this.option === true)`. Node-RED checks a checkbox for each saved value that is not empty, also for the string `"false"`.
- Write the help text in the same file. List each operation, its input keys, and a link to the AWS API reference. The link has the form `https://docs.aws.amazon.com/<service>/latest/APIReference/API_<Operation>.html`. If an operation has no input key, write "Input: none". List the error codes.
- Use the same rules in the editor and in the runtime. For `timeout`, the range is 1 to 900.

## The example flow

Put one example flow in `examples/`. It is a JSON file with an array of nodes. Use these nodes:

- A `tab` node.
- An `aws3-config` node with the saved properties `region` (necessary), `endpoint` (optional, empty for public AWS), and `credMode` (`chain` or `keys`). Do not put credentials in the file. The default `chain` mode reads them from the environment.
- An Inject node. The payload of an Inject node is a number by default, and a number fails with `INVALID_INPUT`. Set the payload to a JSON object, for example `{}`.
- Your node. The saved properties are `aws` (the id of the `aws3-config` node), `operation`, `timeout`, and your own properties.
- A Debug node.

Give each node `z` with the id of the tab. Do not give the configuration node a `z`.

## Test the package

Use a real Node-RED and a real service. Do not mock the core package.

1. Run `npm pack` in your package and in the core package. Each command makes a `.tgz` file.
2. Make a temporary directory outside every repository. Install Node-RED in it. Node-RED scans all `node_modules` directories above its own install. Inside a repository, it can load packages that you did not install.
3. Make a second temporary directory for the user directory. Put a `package.json` in it.
4. If the core package is not in a registry, add this entry to that `package.json`: `"overrides": { "@pauldeng/node-red-contrib-aws": "file:/path/to/core.tgz" }`.
5. Run `npm install` in the user directory with the path of your tarball. Do not use `--legacy-peer-deps`. Npm installs the core peer.
6. For a local service, set the environment variables `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` to any non-empty value. Then start Node-RED with `red.js -u <user directory>`.
7. Open `/nodes` with the header `Accept: application/json`. Make sure that your type and `aws3-config` are in the list and that the module has no `err`. Open `/nodes` with the header `Accept: text/html`. Make sure that it has `data-template-name="aws3-config"`.
8. Deploy a flow with an Inject node, your node, and a Debug node. Set the `aws3-config` fields: `region`, and `endpoint` for a local service (for example LocalStack).
9. Send a message. Make sure that the Debug node shows the correct `msg.payload`.
10. Send a message that fails. Make sure that a Catch node gets `msg.error.code`.
11. Open the editor. Save the node. Open it again. Make sure that the values remain. Check each validator for the saved state and for the open dialog.

Run `npm ls @aws-sdk/core` in the user directory. The result must show one version.

## Publish the package

1. Run `npm pack --dry-run`. Make sure that the list has only the files that the package needs. It must not have tests or local files.
2. Install the tarball in a clean Node-RED as in "Test the package". Deploy an example flow.
3. Update `CHANGELOG.md`. Set the version. Make sure that the npm registry does not contain this name and version.
4. Run `npm publish --access public` for a scoped package.
5. Install the published package in a clean user directory. Restart Node-RED. Deploy an example flow.

A user installs the package with the Palette Manager or with `npm install` in the user directory. Npm installs the core package as a peer. The user must restart Node-RED after each install and each removal. The Palette Manager loads only the service node when it installs a service package. It does not load `aws3-config`, and it does not show a restart message. The service node cannot select a configuration node until Node-RED restarts. Put this note in the README of your package. A broken release needs a new version. Do not publish the same version again.

## Limits

- After a Palette Manager install or removal, the user must restart Node-RED.
- The core package does not check that its version fits your package.
- If your SDK version differs from the version of the core package, the install can hold more than one copy of `@aws-sdk/core`.
- The core package has no editor API. Copy the template.
