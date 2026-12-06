# Contributing

## Setup

1. Install [mise](https://mise.jdx.dev). `mise.toml` pins the Node.js version. The minimum is 24.
2. Install from the lockfile: `mise exec -- npm ci`.
3. For the runtime tests, set up LocalStack. Read "Local setup (LocalStack)" in [Testing](docs/TESTING.md).

## Commands

- `npm run check`: package sanity, editor contract, and async style.
- `npm test`: the checks, the unit tests, and the runtime tests against LocalStack in Docker. Set `LOCALSTACK_AUTH_TOKEN` first.
- `npm run test:unit` and `npm run test:runtime`: one tier.
- `npm run test:coverage`: the unit and runtime tiers with coverage of `packages/`.
- `npm run test:e2e`: editor behavior in Chromium.
- `npm run test:release`: the `npm pack` tarballs in a clean Node-RED install.
- `MISE_ENV=aws-real mise exec -- npm run test:real`: the runtime tests against real AWS. Run this from your own PC only.
- `npm run lint && npm run format:check`.

The tiers are in [Testing](docs/TESTING.md).

## Rules that you must not break

These are public contracts. Service packages in other repositories depend on them.

- The type names (`aws3-*`), the persisted fields, the message shapes, and the error codes.
- The core API: `registerService`, `API_VERSION`, `AwsNodeError`, `normalize`, `parseNumber`, the subpath `@pauldeng/node-red-contrib-aws/test-kit`, and the command `node-red-aws-check`.
- Each input settles one time with `done()` or `done(err)`. `done(err)` always gets an `AwsNodeError`, so a Catch node has `msg.error.code`.
- The config node owns the SDK clients until close. Service nodes own their messages in flight.
- Secrets use Node-RED credentials. Validate at runtime, because an imported flow skips the editor checks.
- Use `async` and `await`. Do not use promise chains, `new Promise`, `Promise.resolve`, or `Promise.withResolvers`. To wait, use an event. `npm run check` enforces this, with no exception.
- Use documented Node-RED APIs only.
- Use exact versions for dependencies. Use one `@aws-sdk/*` version in all workspaces.

A change to a contract is a breaking change. Describe it in the CHANGELOG.

## Documentation style

Write docs in ASD-STE100 Simplified Technical English. Use short sentences and the active voice. Use the same word for the same thing.

## Add a service package

- In this repository: add a directory in `packages/` and build it only on the public core API. Start from the template [packages/example](packages/example/README.md) and follow its [service package guide](packages/example/GUIDE.md). Add tests, examples, and help text. Add the package to `workspaces` in the root `package.json`, to the package lists in `.github/workflows/release.yml`, and to [Release](docs/RELEASE.md).
- In your own repository: copy `packages/example` and follow the same guide. You do not need our approval. You can ask us to link your package in the README.

## Pull requests

- Keep each pull request small and about one subject.
- Run the commands that apply to your change. The template lists them.
- Update the CHANGELOG, the node help, the examples, and the docs when public behavior changes.
- Do not add a secret, an access key, or a real resource name.
- Report security problems in private. Read [Security](SECURITY.md).
