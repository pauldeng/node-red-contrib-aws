# Release

This guide shows how to publish the four packages to npm and to the Node-RED Flow Library.

| Package                                          | Directory                  |
| ------------------------------------------------ | -------------------------- |
| `@pauldeng/node-red-contrib-aws`                 | `packages/core`            |
| `@pauldeng/node-red-contrib-aws-dynamodb`        | `packages/dynamodb`        |
| `@pauldeng/node-red-contrib-aws-secrets-manager` | `packages/secrets-manager` |
| `@pauldeng/node-red-contrib-aws-s3`              | `packages/s3`              |

`packages/example` is a private template. It is not released and is not in this table or in `release.yml`.

The four packages have the same version (lockstep). One GitHub Release `vX.Y.Z` publishes all four. The workflow `.github/workflows/release.yml` publishes core first, then the three service packages.

Releases use npm trusted publishing over OIDC. The workflow uses no npm token. The first version (0.1.0) is the exception: the owner publishes it by hand, because npm can configure trusted publishing only for a package that exists. Steps that only the owner can do are marked "Owner".

## 1. Preflight

1. Make sure the version is the same in the four `package.json` files.
2. Make sure the peer range of each service package accepts the core version. Example: `^0.1.0`.
3. Make sure the repository is `https://github.com/pauldeng/node-red-contrib-aws`.
4. Make sure all `@aws-sdk/*` dependencies have one exact version in all workspaces.
5. Make sure no example, doc, fixture, or log contains a secret.
6. Update the four `packages/*/CHANGELOG.md` files. The heading is `## X.Y.Z - YYYY-MM-DD`. Write the date of the publish.
7. Make sure each service package has `NOTICE.md`. The node icons are [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/). They are not under the MIT license.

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

Do all of this before the first release. If the environment `release` does not exist, the first run of the workflow makes it without a reviewer, and nothing stops the publish.

### npm

- [ ] Turn on 2FA for authorization and writes: `npm profile enable-2fa auth-and-writes`.
- [ ] Make sure that you can publish in the scope `@pauldeng`.

### GitHub

- [ ] Make the environment `release` (Settings, Environments):
  - Required reviewers: yourself. Do not turn on "Prevent self-review", because you are the only reviewer.
  - Deployment branches and tags: "Selected branches and tags". Add a rule of the type **Tag** with the pattern `v*`.
- [ ] Make a tag ruleset (Settings, Rules, Rulesets, New tag ruleset). Target: `v*`. Turn on "Restrict creations", "Restrict updates", and "Restrict deletions". Bypass list: Repository admin. This is the control on who can start a release. The check in the workflow (the commit must be on `main`) only catches mistakes.
- [ ] Make a branch ruleset for `main`. Require a pull request and the CI checks. Block force pushes and deletion.
- [ ] Keep the default `GITHUB_TOKEN` permission read-only (Settings, Actions, General).
- [ ] Keep the repository secret `LOCALSTACK_AUTH_TOKEN`. The release workflow and the CI runtime job need it.
- [ ] Keep "Immutable releases" off (Settings, General, Releases). The workflow attaches the tarballs after the release is published, and an immutable release refuses that.
- [ ] Keep Dependabot alerts, Dependabot security updates, secret scanning, and push protection on.

## 4. First publish of 0.1.0 (Owner, manual)

npm can configure trusted publishing only for a package that exists. Publish the first version of each package by hand. Version 0.1.0 has no provenance.

1. Write the date in the four changelog headings. Make a pull request and merge it.
2. Make a clean checkout of that commit on `main`. Run `npm ci`.
3. Run the local verification in section 2, with `test:release` and `test:real`.
4. Log in: `npm login`. It opens the browser for 2FA.
5. Pack the four packages into one directory and look at the file lists:

   ```
   mkdir -p ../release-0.1.0
   for d in core dynamodb secrets-manager s3; do npm pack -w packages/$d --pack-destination ../release-0.1.0; done
   for f in ../release-0.1.0/*.tgz; do tar -tzf "$f"; done
   ```

6. Publish the tarballs in this order. npm asks for 2FA each time.

   ```
   npm publish ../release-0.1.0/pauldeng-node-red-contrib-aws-0.1.0.tgz --access public
   npm publish ../release-0.1.0/pauldeng-node-red-contrib-aws-dynamodb-0.1.0.tgz --access public
   npm publish ../release-0.1.0/pauldeng-node-red-contrib-aws-secrets-manager-0.1.0.tgz --access public
   npm publish ../release-0.1.0/pauldeng-node-red-contrib-aws-s3-0.1.0.tgz --access public
   ```

   If one fails: stop. Find the cause. Check with `npm view <name>@0.1.0` which packages are on npm. Publish only the missing ones, in the same order, from the same tarballs.

7. If a staged publish made a placeholder version `0.0.0-stage`, deprecate it: `npm deprecate <package>@0.0.0-stage "Placeholder. Use a released version."`. Then log out: `npm logout`. The login stores a token in `~/.npmrc`, and the logout removes it.
8. Open the npm page of each package. Check the README, the license, the repository link, and the files.
9. Make the GitHub Release `v0.1.0` on the same commit. Best practice for the release:
   - Notes: the changelog entries of the four packages, how to install, and links to the four npm pages.
   - Assets: the four tarballs that you published and a `SHA256SUMS` file (`(cd ../release-0.1.0 && sha256sum *.tgz > SHA256SUMS)`, in a subshell, so that you stay in the checkout), so that users can check a download.
   - `gh release create v0.1.0 --target <commit> --title v0.1.0 --notes-file <notes> --latest ../release-0.1.0/*.tgz ../release-0.1.0/SHA256SUMS`

   Approve the run of the workflow Release. It finds the four packages on npm, compares their files with the commit, and publishes nothing. This tests the gates and the compare, not trusted publishing.

## 5. Configure trusted publishing (Owner, at the first CI release)

A new trusted publisher must publish successfully within 2 days, or it expires. So configure it when version 0.1.1 is ready to release, not before.

For each of the four packages, with npm 11.15.0 or newer:

```
npm trust github <package> --file release.yml --repo pauldeng/node-red-contrib-aws --env release --allow-publish
```

On the website (package, Settings, Trusted Publisher) the values are the same: owner `pauldeng`, repository `node-red-contrib-aws`, workflow `release.yml`, environment `release`. Tick "npm publish": a new trusted publisher allows only `npm stage publish` by default.

After the first release from CI succeeds:

- [ ] For each package: Settings, Publishing access, "Require two-factor authentication and disallow tokens". Trusted publishing continues to work.
- [ ] Revoke any npm token that you do not need.
- [ ] Check that each npm page shows the provenance.

## 6. Later releases

1. Change the version in the four `package.json` files to the same new version. Change the peer range in the three service packages if the new core version needs it. `packages/example` is not released. Also change its core peer range and its core devDependency. Otherwise npm installs the old core from the registry for the example, and its tests run against the old core. Update `package-lock.json` with `npm install --package-lock-only`.
2. Update the four CHANGELOG files. Write the date of the release in the headings.
3. Make a pull request. Merge it after CI passes.
4. Run the local verification (section 2) on `main`.
5. Owner: publish a GitHub Release `vX.Y.Z` on the head of `main` (website or `gh release create`). Write the changelog entries of the four packages as the notes. Do not attach files: the workflow attaches them. A release that a workflow makes with `GITHUB_TOKEN` does not start the workflow. Check that the workflow Release has a new run.
6. Owner: approve the `release` environment. The approval comes before the gates of the run. The evidence for the approval is the green CI on `main` and your local verification.
7. The workflow accepts only a published release (not a prerelease) with a tag `vX.Y.Z` on a commit of `main`. It runs the gates: lint, format check, `node scripts/check-workspaces.mjs --release`, the async-style check, unit tests, `npm audit --omit=dev`, runtime tests, editor tests, and `test:release`. It does not run `test:real`. Then `scripts/publish-release.mjs` packs each package once. It stops before the first publish if a version is not the tag, if a registry request fails, if a version on npm has other files than the commit, or if the new version is not newer than `latest`. Then it publishes core, dynamodb, secrets-manager, and s3. Then the job "Attach the tarballs to the release" downloads the four tarballs from npm and attaches them and `SHA256SUMS` to the release. Only this job can write to the repository. Only one release run is active at a time. The other runs wait.
8. Check `npm view <package> version` for the four packages. Check that each npm page shows the provenance.

## 7. Node-RED Flow Library (Owner)

The Flow Library does not publish automatically. Submit each package one time:

1. Open <https://flows.nodered.org/add/node>.
2. Enter the package name.
3. Do this for the four packages.
4. Look at the scorecard of each package. The example flow of the core package has only a configuration node and a comment, because the operations are in the service packages.

For a later version, use the refresh link on the page of the package in the Flow Library. You must be logged in.

## 8. After a failed publish

A re-run publishes only the missing packages. Until then, the four packages do not have the same version on the registry.

1. Read the log of the failed run. Fix the cause. Examples: the trusted publisher is not configured or has expired, or the approval timed out.
2. If only the job "Attach the tarballs to the release" failed, the packages are on npm. npm can serve the tarball of a new version only some minutes after the publish, and the job waits up to 20 minutes. Check that `curl -sI <dist.tarball URL>` gives 200, then re-run that job. It replaces the assets of the release.
3. If the fix needs no code change, re-run the failed job. A re-run uses the same commit and tag. GitHub allows a re-run for 30 days.
4. If the fix needs a code change, or a version on npm has other files than the commit, do not move the tag. npm never accepts a version again. Publish a new patch version for all four packages with a new release.
