# Service package guide

This guide tells how to write, test, and publish a service package for AWS. A service package adds one Node-RED node for one AWS service. The package uses the shared `aws3-config` node of the core package `@pauldeng/node-red-contrib-aws`.

The folder of this guide (`packages/example`) is a working service package. It is the reference for this guide. Start with its [README](README.md). This guide is the API reference and the rules. The [checklist](CHECKLIST.md) lists the gates before a release.

The core package exports `registerService`, `API_VERSION`, `AwsNodeError`, `normalize`, and `parseNumber`. It also has a test kit and the checker `node-red-aws-check` (refer to "Test the package"). These items, the editor contract, and the error codes are public. All other files of the core package are private and can change. [Architecture](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/ARCHITECTURE.md) explains the design.

## What you write

A service package has these files. The [README](README.md) of the example has the full file map.

- `package.json`
- `nodes/aws3-<service>.js`: the runtime. It calls `registerService`.
- `nodes/aws3-<service>.html`: the editor part. Start from `nodes/aws3-example.html`. It comes from the template `templates/service-node.html` of the core package.
- `examples/`: one example flow for each node.
- `test/`: the unit, runtime, and editor tests.
- `README.md`, `CHANGELOG.md`, `LICENSE`, `SECURITY.md`

The package does not make a configuration node. The user selects an `aws3-config` node in your node. The configuration node owns the AWS client and the credentials.

## package.json

Start from `package.json` of the example. Remove `"private": true`. Then obey these rules:

- Put the core package in `peerDependencies` with a caret range, for example `^0.1.0`. Do not put it in `dependencies`. With `dependencies`, npm can install a private copy of the core package in your package. Node-RED loads only one `aws3-config` node, from the core package in the user directory. Your node then uses the `registerService` code of its private copy with a configuration node of another version (version skew). The `apiVersion` check of the private copy does not detect this. While core is below 1.0.0, a new minor version of core needs a new release of your package. If your package needs a newer API, `apiVersion` tells the user to update core.
- Put the core package in `devDependencies` too, for the test kit and the checker.
- Do not add a `"node-red": { "dependencies": [...] }` field. Node-RED hides the editor part of a module that another module lists in this field. The `package.json` of the user directory must list the hidden module too. Npm installs the core package as a peer, so the user directory does not list it. The `aws3-config` node then has no editor part. Without the field, npm installs the peer, and Node-RED shows the configuration node. `node-red-aws-check` fails if the field is present.
- Pin the SDK client to an exact version. Refer to "SDK version management".
- Use a `files` list. Put in it only the runtime files, the editor files, the icons, the examples, the README, the changelog, and the license. Do not put tests in it.
- Give the node type the name `aws3-<service>`. The type name must be unique. The runtime and the editor must use the same name.
- Set the `node-red` keyword. Set `node-red.version` to `>=5.0.0` and `node-red.nodes` to the entry files. Set `engines.node` to `>=24`.
- Set `repository`, `bugs`, and `homepage` to your repository. Npm provenance needs `repository`.

## Rename

After the rename, delete `package-lock.json` and run `npm install`. The lockfile keeps the old package name.

## Install the core package

The core package is a peer and a dev dependency. When the core package is in the npm registry, `npm install` installs it.

If the core package is not in the registry (for example, before its first release, or to test a core change), install it from a tarball:

1. In the core repository, run `npm pack -w packages/core`. It makes `pauldeng-node-red-contrib-aws-<version>.tgz`.
2. In your package, set the dev dependency to the file: `npm install --save-dev /path/to/pauldeng-node-red-contrib-aws-<version>.tgz`. `package.json` then has `"@pauldeng/node-red-contrib-aws": "file:/path/to/...tgz"` in `devDependencies`. Keep the caret range in `peerDependencies`.
3. Run `npm install`. It works again and again, and it writes `package-lock.json`. Do not use `npm install --no-save`: the next `npm install` removes the core package.

A `file:` dependency and its lockfile work only on your computer. Before you push to CI or publish, set the dev dependency back to the exact version from the registry. Then delete `package-lock.json` and `node_modules`, and run `npm install`: npm can keep the `file:` entry in an old lockfile. Make sure that `grep -n "\.tgz" package-lock.json` finds nothing.

`npm install` can show advisories for dev dependencies (Node-RED and Playwright). `npm run audit` uses `--omit=dev`, so it checks only the packages that a user installs. Advisories for dev dependencies do not fail the gate. Update the dev dependencies when a fix is available.

## SDK version management

The example has no `@aws-sdk/*` dependency. Its stand-in client `lib/example-client.js` has the shape of an SDK v3 client. When you replace it with `@aws-sdk/client-<service>`, obey these rules.

### Pin one version

Pin each `@aws-sdk/client-*` package to the exact version of the `@aws-sdk/credential-providers` dependency of the core package. Then the install holds one copy of `@aws-sdk/core` and `@smithy/*`.

1. Read the version from the core package that is installed in your project, not from the registry (the registry can give another version):
   `node -p "require('@pauldeng/node-red-contrib-aws/package.json').dependencies['@aws-sdk/credential-providers']"`
2. Add the client with that exact version: `npm install --save-exact @aws-sdk/client-<service>@<version>`. This command needs an installed core package (refer to "Install the core package").
3. Run `npm ls @aws-sdk/core --all --parseable`. Make sure that it shows one path that ends in `node_modules/@aws-sdk/core`. Two paths mean two copies, also when the two copies have the same version.

A different version can cost install size. When the `@aws-sdk/core` range of your client does not accept the `@aws-sdk/core` of core, npm installs a second copy. The client still works with the credentials of the core package, because core never uses `instanceof` on an SDK class.

### When a caret range is acceptable

A caret range, for example `^3.1190.0`, is acceptable only for a package outside this repository that cannot release with each core release. Then the install can have two copies of `@aws-sdk/core`. The packages in this repository use exact pins, with one `@aws-sdk/*` version in all workspaces.

### Upgrade the SDK

Upgrade when core moves to a new SDK version, or for a security fix.

1. Read the new version of core (step 1 above).
2. Set the same exact version for each `@aws-sdk/client-*` package. Run `npm install`.
3. Run `npm ls @aws-sdk/core --all --parseable`. Make sure that it shows one path.
4. Run all test tiers. Run `npm run audit`.
5. Write the change in `CHANGELOG.md`. Release a new version.

### Do not have two copies of core

Run `npm ls @pauldeng/node-red-contrib-aws` in a user directory with your package. It must show one copy. Two copies mean that a `dependencies` entry installed a private copy (version skew). Refer to "package.json".

## The runtime: registerService

The working reference is `nodes/aws3-example.js`. It shows a `command` operation (`echo`), a `command` operation with a resource field and Override allowed (`getItem`), a `command` operation with a locked destination key (`putItem`), and a `run` operation that reads one page or all pages with the signal (`listItems`). It exports its pure helpers (`allPagesOf`, `maxPagesOf`, `requireStore`) and the `run` function (`listItems`), so that unit tests call them without private access. The module is CommonJS.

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

`run` is an async function for work that one command cannot do, for example requests for many pages. It receives one object: `{ client, input, config, node, signal }`. Its return value is the output property (`msg.payload` by default) as it is. Call `normalize` yourself if you need it. Pass `signal` to every SDK call as `client.send(new Command(input), { abortSignal: signal })`. The SDK option is `abortSignal`. The SDK disregards the key `signal`. If a `run` function disregards `signal`, the message still ends at the time limit, but the work continues in the background. The `listItems` operation of the example shows the pattern.

Some responses have a stream, for example `Body` of the S3 `GetObject`. `normalize` does not read streams, and a stream cannot go into a message. Use `run` and read the stream to the end before you return. The whole body goes into memory, so set a size limit: a large object can stop the Node-RED process. A size limit must apply before the data is in memory: refuse a declared size above the limit, and count the bytes while you read and stop at the limit. The declared size can be wrong or absent. The bucket is a destination key, so `validate` locks it (refer to "Destination keys"):

```js
const MAX_BYTES = 10 * 1024 * 1024;
function requireBucket(config) {
  if (typeof config.bucket !== "string" || config.bucket === "")
    throw new AwsNodeError("INVALID_CONFIG", "Bucket is required");
  if (config.allowOverride === true) throw new AwsNodeError("INVALID_CONFIG", "Override is not allowed for the bucket");
}
async function getObject({ client, input, signal }) {
  // Key material is not allowed in a message (SECURITY.md, "Input").
  if (Object.hasOwn(input, "SSECustomerKey")) throw new AwsNodeError("INVALID_INPUT", "SSECustomerKey is not allowed");
  const { Body, ...rest } = await client.send(new GetObjectCommand(input), { abortSignal: signal });
  const tooLarge = new AwsNodeError("TOO_LARGE", `The object is larger than ${MAX_BYTES} bytes`);
  if (rest.ContentLength > MAX_BYTES) {
    Body.destroy(); // an early check: close the connection without reading the body
    throw tooLarge;
  }
  // The declared size can be wrong or absent: count the bytes while you read. A throw in the loop closes the stream.
  const chunks = [];
  let size = 0;
  for await (const chunk of Body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw tooLarge;
    chunks.push(chunk);
  }
  return { ...normalize(rest), Body: Buffer.concat(chunks) };
}
// in spec.operations: getObject: { fields: { bucket: "Bucket", key: "Key" }, validate: requireBucket, run: getObject }
```

Export `getObject` and unit-test the byte count with a fake client whose declared size is too small: the HTTP layer of a real target stops at the declared size.

The `input` is a copy of the input property (`msg.payload` by default). If it is missing or `null`, `input` is `{}`. If it is not a plain object, the message fails with `INVALID_INPUT`. The `config` is the saved properties of the node.

Each operation can also have these keys:

- `fields`: an object that maps a node property to an input key, for example `{ itemId: "ItemId" }` in the example. The core package fills the input key from the node property. It fills only a key that is `undefined` in the input. It fills only when the node property is a non-empty string. A node property that is set and is not a string gives `INVALID_CONFIG` at start, so the editor validator of this property must accept only a string (or an unset value). If the input has another value for the key, the message fails with `INVALID_INPUT` (the resource lock), unless the node has `allowOverride`. Fields belong to one operation, so a hidden field never reaches another operation. Make a field for each input key that names a resource (a table, a secret, a queue name). A key that chooses where the request goes needs more: refer to "Destination keys".
- A boolean option of your own (for example `allPages`) is `true`, `false`, or absent at runtime. Absent means `false`. Anything else, also the string `"true"`, is `INVALID_CONFIG`. An imported flow can hold any value, and Node-RED shows any non-empty string as checked. Copy `allPagesOf` from the example. Validate a dependent option (Max pages) only when the boolean is on, and show its row only then.
- `validate(config)`: synchronous. It runs one time when the node starts. If it returns a promise, the node latches `INVALID_CONFIG`. If it throws an `AwsNodeError`, the node latches the error. The node shows the code in a red ring at once. Each message then fails with this error. Use `validate` for checks of your own properties. Imported flows do not run the editor validators, so the runtime must check the values. The example validates `maxPages` with `parseNumber`.

### Destination keys

Some input keys choose where a request goes. Examples are the SQS `QueueUrl`, an ARN, the S3 `Bucket`, and an input key that holds an account. A bucket is a destination, because a message could write data to a bucket of another account. The SDK can send the request to the host or the account that such a value names. Then a message can send its data to a destination that the user did not configure. The endpoint of `aws3-config` does not prevent this. For each destination key, do one of these:

- Lock it with `fields`, and require the node property. In `validate`, throw `INVALID_CONFIG` when the property is not a non-empty string, and when `allowOverride` is `true`. Then an empty property or Override cannot let a message choose the destination. Do it in `validate`, because an imported flow skips the editor. In the editor, hide the Override row for the operation.
- If the node cannot have a property for the key, reject the key in `run`: throw `INVALID_INPUT` when the input has the key.

`allowOverride` is one switch for all the fields of the node. When an operation locks a destination, Override is off for that node, also for its other fields. A flow with `allowOverride: true` then fails at start with `INVALID_CONFIG`, and the user must clear Override. If the Override row is hidden, the user cannot clear it in the editor: show the row when Override is on (the saved value, or a box that the user ticked for another operation before a switch), or tell the user in the help to edit the flow JSON. If each `fields` key of the node is a destination key, hide the Override row for all operations, and keep `allowOverride` in `defaults` with the default `false`. A key that names a resource and does not choose a destination (for example the S3 `Key` in a locked bucket) stays a normal field. Under a locked destination, a message can give a resource key only when the node property of that key is empty. The `putItem` operation of the example is the pattern: `fields: { storeId: "StoreId" }` and `validate: requireStore`. In the editor, the validator of `allowOverride` rejects a saved `true` for that operation. The Override row shows for it only when Override is on, so the user can see and clear it. The `getItem` operation shows the plain resource field: Override is allowed.

Never let Override apply to a destination key. Write a runtime test that proves that a message cannot change the destination: a message with another value fails, and the request goes only to the destination of the node. For SQS:

```js
sendMessage: {
  command: SendMessageCommand,
  fields: { queueUrl: "QueueUrl" },
  validate: (config) => {
    if (typeof config.queueUrl !== "string" || config.queueUrl === "")
      throw new AwsNodeError("INVALID_CONFIG", "Queue URL is required");
    if (config.allowOverride === true)
      throw new AwsNodeError("INVALID_CONFIG", "Override is not allowed for the queue URL");
  },
},
```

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

For an error from AWS, the code is the AWS error name, for example `ResourceNotFoundException`. For a network error, the code is the system code, for example `ECONNREFUSED`. If the error has no code, the code is `AWS_ERROR`. Add your own codes only with `AwsNodeError`. The example and the DynamoDB package use `PAGE_LIMIT`. The Secrets Manager package uses `PARSE_ERROR`.

If an error can hold secret text (for example a response body), remove that text before you throw. Refer to [Security](SECURITY.md).

When Node-RED stops the node, the core package cancels the messages that are not complete. Those messages do not go to a Catch node.

## The editor part

Start from `nodes/aws3-example.html`. It is the template `templates/service-node.html` of the core package with the example operations. The template is also in the installed package at `node_modules/@pauldeng/node-red-contrib-aws/templates/`. Replace the type name, the `OPERATIONS` table, and the fields. If no operation has a field, remove the field rows, the Override row, the related properties, and the row names in the table. Change `paletteLabel`, `label`, and `icon` to fit your service. An icon is the name of a file in the icons of Node-RED, for example `white-globe.svg`, or the name of an SVG file in the `nodes/icons/` folder of your package. Node-RED finds the icons in the `icons` folder next to the node file. Obey these rules:

- Keep `defaults.aws = { type: "aws3-config", required: true }`. Keep the property names `aws`, `operation`, and `timeout`.
- Write the operations one time, in the `OPERATIONS` table at the top of the editor script. Each key is an operation name (the same keys as `spec.operations`). Each value is the list of the rows that the operation shows. The table drives three things: the validator of `operation`, the options of the Operation `<select>`, and the show and hide of the rows. The template builds the options in `oneditprepare`, so the `<select>` is empty in the HTML. Add an operation in two places only: `spec.operations` and `OPERATIONS`. The `checkService` unit test and the e2e test of the Operation options find a mismatch. `node-red-aws-check` does not compare them.
- Use one class for each row, for example `aws3-example-itemId` for the row `itemId`. Keep the script in a function, so that its variables are not global.
- The saved `operation` stays selected when the dialog opens. If the saved value is not in the table, no option is selected. The validator then shows the error in the open dialog.
- Make a validator for an option only when the selected operation uses the option. The runtime does the same. A hidden row must not block a deploy.
- Write each validator for the saved state. Use the open dialog only when it is open, because its controls can differ from `this` until the user saves.
- For a checkbox, set it with `prop("checked", this.option === true)`. Node-RED checks a checkbox for each saved value that is not empty, also for the string `"false"`.
- Write the help text in the same file. List each operation, its input keys, and a link to the AWS API reference. Most links have the form `https://docs.aws.amazon.com/<service>/latest/APIReference/API_<Operation>.html`, but some services differ (S3: `https://docs.aws.amazon.com/AmazonS3/latest/API/API_<Operation>.html`). Open each link to make sure that it works. If an operation has no input key, write "Input: none". List the error codes.
- Use the same rules in the editor and in the runtime. For `timeout`, the range is 1 to 900.
- Keep the core properties of the template: `maxConcurrent`, `queueLimit`, `inProp`, `outProp`, `allowOverride` (only if an operation has `fields`), `credSource`, and `profile` in `defaults`, with their default values and the same validators. Declare the `credentials` `accessKeyId` (text), `secretAccessKey` (password), and `sessionToken` (password) next to `defaults`. Do not put them in `defaults`.
- `allowOverride` is one switch for the whole node. When any operation has `fields`, keep the row `node-input-allowOverride` (it can be hidden), because `checkService` requires it.
- Keep the rows of the template with these ids: `node-input-maxConcurrent`, `node-input-queueLimit`, `node-input-inProp`, `node-input-outProp`, `node-input-allowOverride` (the row has the class of the resource row, so that it shows with the resource), `node-input-credSource`, `node-input-profile`, `node-input-accessKeyId`, `node-input-secretAccessKey`, and `node-input-sessionToken`. Show the profile row only for `credSource` `profile`, and the three key rows only for `keys`. In `oneditprepare`, make the two property fields `typedInput({ types: ["msg"] })`.
- Keep the two tabs of the template, as in the Node-RED MQTT broker dialog (`RED.tabs.create`). General has the rows that most users change: AWS, Operation, the rows of your operations (for example the resource, All pages, Max pages), Override, and Name. Advanced has the core rows that few users change: Read from, Write to, Timeout, Concurrency, Queue limit, and Credentials with its rows. Keep Override in General, because the Operation select decides if it is valid. Put a new row of an operation in General. The tab ids start with the type (`aws3-example-tabs`, `aws3-example-tab-general`, `aws3-example-tab-advanced`), because the dialog of a configuration node opens on top of the node dialog and both stay in the page. At the end of `oneditprepare`, the template opens Advanced if a saved value there is not valid, so the user sees the error. If you move a row with a validator to Advanced, add its property to that list.
- Write the help for each field, as in the template. If a package has one core property, it must have all of them, because a half update is a mistake.
- Check the dialog in the light theme and in a dark theme of Node-RED. Do not set fixed colors. The styles of Node-RED follow the theme.

## The example flow

The working reference is `examples/01-echo-and-get.json`. Put one example flow for each node in `examples/`. It is a JSON file with an array of nodes. Use these nodes:

- A `tab` node.
- An `aws3-config` node with the saved properties `region` (necessary), `endpoint` (optional, empty for public AWS), and `credMode` (`chain`, `profile`, or `keys`; with `profile`, also `profile`). Read [the contract of the configuration node](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/ARCHITECTURE.md#the-configuration-node-and-client-ownership) for the other fields. Do not put credentials in the file. The default `chain` mode reads them from the environment.
- An Inject node. The payload of an Inject node is a number by default, and a number fails with `INVALID_INPUT`. Set the payload to a JSON object, for example `{}`.
- Your node. The saved properties are `aws` (the id of the `aws3-config` node), `operation`, `timeout`, and your own properties.
- A Debug node for the result. Do not add a Catch node. Without one, a node that fails shows its code in its status, and Node-RED shows the error in the Debug sidebar from that node. A Catch node takes the error away from the sidebar, so the user sees the Catch node and not the node that failed. Tell the user in the comment node to add a Catch node to handle errors in the flow.

Give each node `z` with the id of the tab. Do not give the configuration node a `z`. Do not use a real resource name or an account ID.

## Test the package

Use a real Node-RED. Do not mock the core package. The test kit of the core package starts Node-RED and loads your package.

### Test tiers

| Tier    | Folder                      | Checks                                                       | Needs                                            | Command                 |
| ------- | --------------------------- | ------------------------------------------------------------ | ------------------------------------------------ | ----------------------- |
| check   | none                        | Package metadata, the tarball, editor contract, async style  | Nothing                                          | `npm run check`         |
| unit    | `test/unit`                 | Pure logic: editor validators, helpers, sanitizers           | Nothing                                          | `npm run test:unit`     |
| runtime | `test/runtime`              | Node behavior in a real Node-RED with the test kit           | The example: nothing. A real package: LocalStack | `npm run test:runtime`  |
| e2e     | `test/e2e`                  | The editor dialog, the validators, the help in a real editor | Playwright Chromium                              | `npm run test:e2e`      |
| cover   | `test/unit`, `test/runtime` | The unit and the runtime tiers with coverage limits          | Same as runtime                                  | `npm run test:coverage` |

The unit tests of a real package test the editor validators with `loadEditorDef` and a fake `$`, and the helpers that your node file exports (for example a sanitizer). Export them like this: `module.exports.allPagesOf = allPagesOf;` after the `module.exports = function (RED) {...}` line. Do not reach into `registerService` or `ctor.spec` to test a `run` function: export it as a named function and call it with a fake client (refer to `test/unit/aws3-example.test.js`). The runtime tests test the operations.

Prefer runtime tests against LocalStack. Use a unit test with a fake client only for a branch that the service cannot produce, and test it through the exported functions.

What a test gets from the test kit:

- `waitForDebug` returns the data that the Debug node sent to the editor, decoded: `{ id, z, path, topic, msg, format, ... }`. `msg` depends on the `complete` setting of the Debug node. With `complete: "payload"`, `msg` is the payload alone: an object or an array as a value (`format: "Object"`), and a string, a number, or a boolean as a string (`"hi"`, `"5"`, `"true"`), with `property: "payload"`. With `complete: "true"`, `msg` is the whole message as an object (`msg.payload`, `msg.topic`, `msg.error`), and there is no `property`. Use `complete: "true"` to check more than the payload, for example `msg.error.code`.
- A Buffer reaches the test through the Debug node as `{ type: "Buffer", data: [...] }` with `complete: "true"` (with `complete: "payload"` it is a hex string and `format: "buffer[n]"`). To check a real Buffer, put a Function node before the Debug node (for example `msg.payload = Buffer.isBuffer(msg.payload)`), or compare `data`.
- `deploy` replaces the whole flow. A later deploy removes the nodes of the earlier one. Put every node that a test needs in the flow of its deploy.
- Build the flow after `before` has started the target, because the endpoint is known only then.
- Node-RED takes a node without `x` and `y` for a config node: such a node can fail to start (the log has "Circular config node dependency detected"), and the editor does not show it on the canvas. `deploy` gives each flow node (a node with `wires`) that has no position one: each path from a start node on its own row, left to right, and the Catch, Status, and Complete paths below. Leave `x` and `y` out, unless a test needs a node at a given place.

The runtime tests of the example use the stand-in client, so they need no AWS. A real package adds runtime tests against the AWS service:

- Use LocalStack for development and CI. Run the same tests against real AWS as a release gate (refer to "Run tests against real AWS").
- Send a message that fails, and check `msg.error.code`. Test the time limit, a close during a call, and the resource lock.
- Wait for events. Do not wait for a fixed time.

### Run tests against LocalStack

The test kit selects the target of the runtime tests: LocalStack or real AWS. `selectMode(env)` returns `{ mode, region }`. The mode is `real` when `AWS_TEST_REAL=1` (with `AWS_REGION`, and access keys or `AWS_PROFILE`), `local` when `LOCALSTACK_AUTH_TOKEN` is set, and `none` when neither is set. In CI, `none` throws, so a CI run never skips. `startLocalStack` starts a LocalStack container with Docker, waits until the services are available, and gives the endpoint. Do not print the token or write it in a file. Pass it from the environment.

```js
const { test, before, after } = require("node:test");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const {
  selectMode,
  childEnv,
  skipReason,
  startLocalStack,
  startNodeRed,
} = require("@pauldeng/node-red-contrib-aws/test-kit");

const root = path.join(__dirname, "../..");
const { mode, region } = selectMode(process.env); // throws on a bad real request, and on no target in CI
const prefix = `nrtest-${randomBytes(4).toString("hex")}-`; // one fixed prefix for each run, for the IAM policy
const skip = skipReason(); // false, or the reason to skip: no target

const stack = new AsyncDisposableStack();
let endpoint = ""; // "" for real AWS: aws3-config then uses the endpoint of the region
let nr;
before(async () => {
  if (mode === "local") {
    const ls = await startLocalStack(process.env.LOCALSTACK_AUTH_TOKEN, { services: ["s3"] });
    stack.defer(ls.stop); // removes the container, also when a test fails
    endpoint = ls.endpoint;
  }
  // Node-RED starts in each mode: the tests that need no AWS (skipReason({ aws: false })) run also in mode none.
  // The child process never gets the token or the other variables of your shell.
  nr = await startNodeRed({ packageDir: root, env: childEnv(mode, process.env) });
  stack.defer(nr.stop);
  if (skip) return;
  // Make the resources here. Register the delete of each one with stack.defer right after the create: the stack
  // runs in reverse order, so the deletes run before Node-RED and LocalStack stop, also after a failure.
});
after(() => stack.disposeAsync());

test("putObject then getObject", { skip }, async () => {
  const CONFIG = { id: "cfg", type: "aws3-config", region, endpoint, credMode: "chain" };
  // ... register the wait for the Debug node, deploy a flow with CONFIG, inject, then await the wait
});
```

- `childEnv(mode, env)` gives the child process the AWS variables only. For `local` and `none`, these are dummy keys (LocalStack accepts any key). For `real`, they are the region and the keys, or `AWS_PROFILE`. It never gives the LocalStack token.
- `skipReason({ aws = true, localOnly } = {}, env)` is for `{ skip }` of each test. It returns `false`, or the reason to skip. A test that needs no AWS (for example the blackhole test below) uses `skipReason({ aws: false })`: it runs also in mode `none`. A test that cannot run against real AWS uses `skipReason({ localOnly: "<why>" })`.
- Set `endpoint` of the `aws3-config` node to `ls.endpoint` in mode `local`, and to `""` in mode `real`. The LocalStack endpoint is `http://127.0.0.1:<port>`. For S3, use this IP address, not `localhost`: with a host name, the SDK puts the bucket in the host name, and LocalStack cannot route the request. Core has no path-style option.
- Give each resource a name with the prefix of the run: `nrtest-<runId>-<name>`. The prefix is fixed, so an IAM policy can limit the test account to it. Make the resource in the region of the target (`region` of `selectMode`). Some services need the region in the create call.
- Delete each resource that your tests make in `after`, also when a test fails. Register each delete with `stack.defer`. Do not delete in a `finally` of a test: an error of the delete hides the error of the test. LocalStack removes the container, and real AWS keeps the resource.
- To run one file, run `node --test test/runtime/<file>.test.js` with the token in the environment. Each file starts its own container.
- To deploy the example flow against the target, read the file, set `endpoint` and `region` of its `aws3-config` node to the values of the target, and deploy it. Do not change the file.

### Run tests against real AWS

LocalStack is not enough before a release. It does not copy all of AWS: IAM, limits, regions, error names, and eventual consistency can differ. A real AWS run finds these gaps.

Gate: a real AWS run must pass before the first release, after each SDK upgrade, and after each new or changed operation. A real AWS run is never part of CI. It creates resources and can cost money. Run it only when the gate needs it.

1. Use a separate test account. Do not use a production account.
2. Make an IAM policy. Allow only the actions that the tests and the cleanup call, on resources with the test prefix. Replace the placeholders:

   The form of an ARN differs for each service. Some ARNs have no region or account, some use `:` and not `/` before the name, and some resources need two ARNs (for example a container and the items in it). Find the form of each resource in the "Service Authorization Reference" of AWS. This skeleton shows the common form:

   ```json
   {
     "Version": "2012-10-17",
     "Statement": [
       {
         "Effect": "Allow",
         "Action": ["<service>:<ActionCalledByTests>", "<service>:<ActionCalledByCleanup>"],
         "Resource": "arn:aws:<service>:<region>:<account-id>:<resource-type>/nrtest-*"
       }
     ]
   }
   ```

   Some actions (for example a list action) do not support a resource limit. Put them in a separate statement with `"Resource": "*"`, and allow only that action.

3. Use short-lived credentials: an SSO profile or an assumed role. Do not use a long-lived access key. For an SSO profile, run `aws sso login --profile <profile>` first: the SDK reads only the cached SSO token. Unset `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` in the shell: with a profile, `selectMode` refuses them, because keys would replace the profile.
4. Run the tests: `AWS_TEST_REAL=1 AWS_REGION=<region> AWS_PROFILE=<profile> npm run test:runtime`. Do not set `AWS_ENDPOINT_URL` or `AWS_ENDPOINT_URL_<SERVICE>`: with `AWS_TEST_REAL=1` they are an error. With `CI=true`, `AWS_TEST_REAL=1` is an error too.
5. Make sure that no resource with the test prefix remains. List the resources in the console or with the AWS CLI. Delete each leftover.
6. Record the date, the commit, the region, and the result in `CHANGELOG.md` or in the release notes.

Rules for an AI assistant: the developer approves each real AWS run, each time. The assistant never asks for an access key, and never prints or writes one: not in a prompt, a file, or a log. It uses the profile that the developer names. It reports the resources that it created and deleted.

### Test the time limit and a close with an AWS client

The example uses `DelayMs` of its stand-in client for a slow call. A real client has no delay. Point an `aws3-config` node at a local server that accepts connections and never answers. Close the sockets in `after`:

```js
const net = require("node:net");
const { once } = require("node:events");

const sockets = new Set();
const hole = net.createServer((socket) => {
  sockets.add(socket);
  socket.on("close", () => sockets.delete(socket));
});
let endpoint;
before(async () => {
  hole.listen(0, "127.0.0.1");
  await once(hole, "listening");
  endpoint = `http://127.0.0.1:${hole.address().port}`;
});
after(async () => {
  for (const socket of sockets) socket.destroy();
  hole.close();
  await once(hole, "close");
});
```

Start Node-RED with `childEnv`, as in the LocalStack example. The test kit removes the AWS keys of your shell. Without keys, the SDK fails with `CredentialsProviderError` before it connects, and the test gets no `TIMEOUT`. A node with `timeout: 1` on this endpoint fails with `TIMEOUT`. For the close test, wait until the server gets the connection (the `connection` event), then deploy a flow without the node. This test needs no AWS, so it runs in mode `none` too. It must not get real credentials for a local server, so do not run it in mode `real`: use `{ skip: skipReason({ aws: false, localOnly: "a local server, not AWS" }) }`.

The e2e tests need Chromium one time: `npx playwright install chromium`. They have their own `playwright.config.js`. Look at the screenshots before you claim a visual result.

### Coverage targets

Prefer runtime tests against LocalStack for coverage. A fake client in a unit test is for a branch that the service cannot produce.

The `test:coverage` script of the example measures `nodes/` and `lib/`. It fails below 98 % lines, 96 % branches, and 98 % functions. Keep the limits of a real package at the measured values minus 2 points. Do not write a guard for a value that the SDK always gives (for example `Body` of a successful `GetObject`): the guard adds a branch that no test can reach. Cover each branch that the service can give, for example an empty list. The editor scripts in the HTML files are not in the report. The e2e tests gate them.

### The test kit

The kit is the subpath `@pauldeng/node-red-contrib-aws/test-kit`. The tests of the example use it. It has these functions:

- `checkService({ nodeFile, htmlFile })`: loads the runtime file and the editor file, and fails if they disagree. It checks that the type names are equal, that the editor `operation` validator accepts each key of `spec.operations` and rejects an unknown key, and that `name`, `aws`, `operation`, `timeout`, and each `fields` property are in `defaults`. If the package has one core property, it must have all of them (with the default values, the credentials outside `defaults`, and the row ids of the template). A relative path is relative to the current directory.
- `loadEditorDef(htmlFile, $)`: runs the editor script with a fake `RED` and returns the node definition. `$` is an optional fake jQuery. Use it to test your own validators and `oneditprepare`.
- `startNodeRed({ packageDir, settings, env, redJs, userDir })`: starts a real Node-RED with a temporary user directory and a free port. It returns helpers, for example `deploy`, `inject`, `waitForDebug`, `waitForStatus`, `api`, and `stop`. Set `packageDir` to the root of your package (the directory of your `package.json`). Your package is not in `node_modules`, so Node-RED loads it with its `nodesDir` setting, with its icons and examples. Node-RED loads `aws3-config` from the core package in your `node_modules`. `startNodeRed` finds `node-red/red.js` in your project (the current directory), not in the core package. Give `redJs` to use another Node-RED. Register `waitForDebug` and `waitForStatus` before you deploy or inject, because they do not replay earlier messages.
- `startLocalStack(token, { services, timeoutMs, signal })`: starts a LocalStack container on a free port of `127.0.0.1` and waits until each service of `services` (for example `["s3"]`) is available. It returns `{ container, endpoint, stop }`. Call `stop` in `after`: it removes the container. The token goes to Docker in the environment, never in the arguments, and the logs hide it. `LOCALSTACK_IMAGE` is the image name, for `docker pull`. Refer to "Run tests against LocalStack".
- `selectMode(env)`, `childEnv(mode, env)`, `skipReason(options, env)`, and `SKIP_MESSAGE`: choose the test target, build the environment of the child process, and skip a test with a reason. Refer to "Run tests against LocalStack".
- `isolatedEnv(extra)`: the environment of the child process. It is the environment of your shell without the `AWS_*` variables and `LOCALSTACK_AUTH_TOKEN`, with the AWS configuration files and the metadata service turned off. The test of your package does not use credentials of the host. Exception: when `env` has `AWS_PROFILE` (mode `real` with a profile), the child keeps the normal paths of the AWS configuration files, so that it can read the profile. Pass what the child process needs in `env` of `startNodeRed`.

### The checker

The core package has the command `node-red-aws-check [--release] [package-dir]`. The `check` script runs it. It runs three checks on the package folder:

- The package check: the metadata of `package.json` and the files of the tarball. It fails when the core package is in `dependencies` or not in `peerDependencies`, and when `engines.node` is not `>=24`.
- The editor contract check: the editor file has a template, a help, `defaults`, unique ids, and no secret in `defaults`. It does not compare the operations or the credentials of the runtime and the editor. `checkService` in a unit test does that.
- The async-style check on `nodes/`, `lib/`, and `test/`: `async` and `await` only, no promise chains, no `new Promise`, `Promise.resolve`, or `Promise.withResolvers`, and no wait for a fixed time. There is no exception for promises: a wait uses an event (`await once(emitter, name)`). Do not wait for a fixed time. The checker accepts a timer only on a line with the comment `// allow-timer: <reason>`, for a deadline. A service package does not need one: `startLocalStack` waits for LocalStack, and the test kit waits for Node-RED.

With `--release`, a private package fails. Use it before you publish.

The kit does not test the tarball. Do that in "Publish the package".

## CI

`.github/workflows/ci.yml` of the example is the workflow for your repository. It works only when the package folder is the root of the repository. It runs on `push` and `pull_request`. Do not add a `schedule` trigger.

- Keep `permissions: { contents: read }`.
- Pin each action to a commit SHA, with the version in a comment.
- Run the check, the tests, the coverage, the e2e tests, and the audit.
- For LocalStack tests, add the repository secret `LOCALSTACK_AUTH_TOKEN`. The workflow gives it to the runtime and the coverage steps. A pull request from a fork has no secret, so the workflow does not run those steps for it. In all other runs, a missing secret fails the tests. The GitHub runners have Docker, so no service container is necessary.
- Do not run tests against real AWS in CI.

## Publish the package

1. Run `npm pack --dry-run`. Make sure that the list has only the files that the package needs. It must not have tests or local files.
2. Run `npx node-red-aws-check --release .`.
3. Install the tarball in a clean Node-RED:
   1. Run `npm pack` in your package and in the core package. Each command makes a `.tgz` file.
   2. Make a temporary directory outside every repository. Install Node-RED in it. Node-RED scans all `node_modules` directories above its own install. Inside a repository, it can load packages that you did not install.
   3. Make a second temporary directory for the user directory. Put a `package.json` in it. If the core package is not in a registry, add this entry: `"overrides": { "@pauldeng/node-red-contrib-aws": "file:/path/to/core.tgz" }`.
   4. Run `npm install` in the user directory with the path of your tarball. Do not use `--legacy-peer-deps`. Npm installs the core peer.
   5. Start Node-RED with `red.js -u <user directory>`. Open `/nodes` with the header `Accept: application/json`. Make sure that your type and `aws3-config` are in the list and that the module has no `err`. Open `/nodes` with the header `Accept: text/html`. Make sure that it has `data-template-name="aws3-config"`.
   6. Deploy the example flow. Make sure that the Debug node shows the correct `msg.payload`.
   7. Open the editor. Save the node. Open it again. Make sure that the values remain.
   8. Run `npm ls @aws-sdk/core --all --parseable` and `npm ls @pauldeng/node-red-contrib-aws --all --parseable`. Each must show one path of the package.
4. Update `CHANGELOG.md`. Set the version. Make sure that the npm registry does not contain this name and version.
5. Publish with provenance. Publish the first version by hand: `npm publish --access public`. Then configure npm trusted publishing for your release workflow, and publish later versions from it with `--provenance`. The workflow needs no npm token. [Release](https://github.com/pauldeng/node-red-contrib-aws/blob/main/docs/RELEASE.md) shows how this repository does it.
6. Install the published package in a clean user directory. Restart Node-RED. Deploy an example flow.

A user installs the package with the Palette Manager or with `npm install` in the user directory. Npm installs the core package as a peer. The user must restart Node-RED after each install and each removal. The Palette Manager loads only the service node when it installs a service package. It does not load `aws3-config`, and it does not show a restart message. The service node cannot select a configuration node until Node-RED restarts. Put this note in the README of your package. State clearly that the package requires the core package `@pauldeng/node-red-contrib-aws`: at the top of the README, in the install command (install both packages), in the `description` of `package.json`, and in the first lines of the node help. A broken release needs a new version. Do not publish the same version again.

## What core protects, and what it cannot

Core keeps its own promises for each message of your node: each message ends one time with `done()` or `done(err)`, the time limit and a close end a message also when your `run` disregards the signal, an error that your code throws becomes an `AwsNodeError`, and a rejected promise of `run`, `validate`, or `wrapClient` does not stop Node-RED.

Your package runs in the Node-RED process with all its rights. Core cannot stop code that runs a synchronous loop, keeps sockets or timers open after the time limit, reads the credentials that the process can read, or changes shared objects. Users must install only packages that they trust. To isolate a package that you do not trust, run it in another Node-RED process with its own AWS credentials.
