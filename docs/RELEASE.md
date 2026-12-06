# Release

This guide shows how to publish the four packages to npm and to the Node-RED Flow Library.

| Package                                          | Directory                  |
| ------------------------------------------------ | -------------------------- |
| `@pauldeng/node-red-contrib-aws`                 | `packages/core`            |
| `@pauldeng/node-red-contrib-aws-dynamodb`        | `packages/dynamodb`        |
| `@pauldeng/node-red-contrib-aws-secrets-manager` | `packages/secrets-manager` |
| `@pauldeng/node-red-contrib-aws-s3`              | `packages/s3`              |

`packages/example` is a private template. It is not released and is not in this table or in `release.yml`.

The four packages have the same version (lockstep). One tag `vX.Y.Z` publishes all four. The workflow `.github/workflows/release.yml` publishes core first, then the three service packages.

Releases use npm trusted publishing over OIDC. The workflow uses no npm token. Steps that only the owner can do are marked "Owner".

## 1. Preflight

1. Make sure the version is the same in the four `package.json` files.
2. Make sure the peer range of each service package accepts the core version. Example: `^0.1.0`.
3. Make sure the repository is `https://github.com/pauldeng/node-red-contrib-aws`.
4. Make sure all `@aws-sdk/*` dependencies have one exact version in all workspaces.
5. Make sure no example, doc, fixture, or log contains a secret.
6. Update the four `packages/*/CHANGELOG.md` files.
7. Open item: check the terms of use of the [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/) before the first publish. The packages contain these icons.

## 2. Local verification

Run these commands on a clean checkout:

```
npm ci
npm run lint && npm run format:check
npm run check && node scripts/check-workspaces.mjs --release
npm run test:unit
npm audit --omit=dev
mise exec -- npm run test:pull
mise exec -- npm run test:runtime
npm run test:e2e
mise exec -- npm run test:release
```

`npm run test:runtime` and `npm run test:release` use LocalStack. They need Docker and the LocalStack token in `mise.local.toml`. Read [Testing](TESTING.md).

Before a release, also run the runtime tests against real AWS. Do this from a developer PC only:

```
MISE_ENV=aws-real mise exec -- npm run test:real
```

This command needs `mise.aws-real.local.toml`. It creates and deletes tables, secrets, and buckets in your AWS account. Read "Real AWS" in [Testing](TESTING.md).

## 3. One-time setup (Owner)

### npm

- [ ] Turn on 2FA for authorization and writes: `npm profile enable-2fa auth-and-writes`.
- [ ] Make sure that the scope `@pauldeng` exists and that you can publish in it.

### GitHub

- [ ] Make the environment `release` (Settings, Environments). Add yourself as a required reviewer. The release workflow then waits for your approval.
- [ ] Add the repository secret `LOCALSTACK_AUTH_TOKEN` (Settings, Secrets and variables, Actions). The release workflow and the CI runtime job need it.
- [ ] Make a ruleset for `main` (Settings, Rules). Require a pull request and the CI checks. Block force pushes and deletion.
- [ ] Set the default `GITHUB_TOKEN` permission to read-only (Settings, Actions, General).
- [ ] Turn on Dependabot alerts and Dependabot security updates. `.github/dependabot.yml` configures the version updates.
- [ ] Optional: add `LOCALSTACK_AUTH_TOKEN` as a Dependabot secret. Without it, the CI runtime job does not run for Dependabot pull requests.

## 4. First publish (Owner, manual)

npm can configure trusted publishing only for a package that exists. Publish the first version of each package by hand. Publish core first.

1. Log in: `npm login`.
2. Run the local verification in section 2.
3. Publish the packages in this order:

   ```
   npm publish --access public -w packages/core
   npm publish --access public -w packages/dynamodb
   npm publish --access public -w packages/secrets-manager
   npm publish --access public -w packages/s3
   ```

4. Open the npm page of each package. Check the README, the license, the repository link, and the files.

## 5. Configure trusted publishing (Owner)

Do this for each of the four packages. On npmjs.com, open the package, then Settings, then Trusted Publisher.

- [ ] Add a GitHub Actions publisher.
- [ ] Owner: `pauldeng`. Repository: `node-red-contrib-aws`.
- [ ] Workflow filename: `release.yml`.
- [ ] Environment: `release`.

## 6. Later releases

1. Change the version in the four `package.json` files to the same new version. Change the peer range in the three service packages if the new core version needs it. Also change the core peer range and the core devDependency of `packages/example`, which is not released. Otherwise npm installs the old core from the registry for the example, and its tests run against the old core. Update `package-lock.json` with `npm install --package-lock-only`.
2. Update the four CHANGELOG files.
3. Make a pull request. Merge it after CI passes.
4. Run the local verification (section 2) on `main`.
5. Make the tag and push it:

   ```
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

6. Owner: approve the `release` environment in the run of the workflow Release.
7. The workflow accepts only a tag of the form `vX.Y.Z`. It checks that the tag equals the version of all four packages. Then it runs the gates: lint, format check, `node scripts/check-workspaces.mjs --release` (the checker in release mode packs each published package and checks its tarball; the private workspaces must be exactly `packages/example`), the async-style check, unit tests, `npm audit --omit=dev`, runtime tests, and editor tests. It does not run `test:release` or `test:real`. Then it publishes core, dynamodb, secrets-manager, and s3 with provenance. Only one release run is active at a time.
8. Check `npm view <package> version` for the four packages. Check that each npm page shows the provenance.

## 7. Node-RED Flow Library (Owner)

The Flow Library does not publish automatically. Submit each package one time:

1. Open <https://flows.nodered.org/add/node>.
2. Enter the package name.
3. Do this for the four packages.

For a later version, use the refresh link on the page of the package in the Flow Library. You must be logged in.

## 8. After a failed publish

The Publish step skips a package when `name@version` is on the registry. A re-run publishes only the missing packages. Until then, the four packages do not have the same version on the registry.

1. Read the log of the failed run. Fix the cause. Examples: the trusted publisher is not configured, or the approval timed out.
2. If the fix needs no code change, re-run the failed workflow run.
3. If the fix needs a code change, do not move the tag. npm never accepts a version again. Publish a new patch version for all four packages. Use a new tag.
