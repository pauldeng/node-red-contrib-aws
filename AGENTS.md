# Agent guide — @pauldeng/node-red-contrib-aws*

npm workspaces monorepo: `packages/core` (config node `aws3-config` + public API `registerService`), and one package per AWS service built only on that API. Follow user instructions and existing authorization. Local completion does not require a commit or release.

Type names (`aws3-*`), persisted fields, message shapes, error codes, and the core public API (`registerService`, `AwsNodeError`, `normalize`, the test kit, the `node-red-aws-check` command) are public contracts. Third-party service packages in other repos depend on them.

## Commands

- `npm run check` — package sanity + editor contract per workspace, async-style gate
- `npm test` — run the checks, the unit tests, and the runtime tests against LocalStack in Docker. Set `LOCALSTACK_AUTH_TOKEN` first. Refer to `mise.local.toml.example`.
- `MISE_ENV=aws-real mise exec -- npm run test:runtime` — run the runtime tests against real AWS. Refer to `mise.aws-real.local.toml.example`.
- `npm run test:unit` / `npm run test:runtime` — focused tiers
- `MISE_ENV=aws-real mise exec -- npm run test:real` — like `test:runtime`, but fails unless `AWS_TEST_REAL=1` (real AWS only).
- `npm run test:e2e` — editor behavior; inspect screenshots for visual claims
- `npm run lint && npm run format:check`

## Contracts

- Node-RED >= 5 on Node.js >= 24. Exact pins; one `@aws-sdk/*` version across workspaces.
- Each input settles once with `done()`/`done(err)`; `done(err)` always gets an `AwsNodeError` so Catch has `msg.error.code`.
- The config node owns SDK clients until close. Service nodes own their in-flight messages; close aborts them without Catch.
- Secrets use Node-RED credentials. Imported flows bypass editor validation: validate at runtime, latch config errors at startup.
- `async`/`await` only: no promise chains, `new Promise`, or `Promise.resolve`, with no exceptions (`npm run check` enforces it).
- Documented Node-RED APIs only. Report passed/failed/not-run checks precisely.
- `docs/DESIGN.md` and `docs/PLAN.md` are local-only; never commit them.
