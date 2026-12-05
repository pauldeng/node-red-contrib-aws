## Summary

Describe the change and the packages that it affects.

## Verification

- [ ] `npm run lint && npm run format:check`
- [ ] `npm run check && npm run test:unit`
- [ ] `npm run test:runtime` (LocalStack) for runtime changes
- [ ] `npm run test:e2e` for editor changes
- [ ] `npm run test:release` for packaging changes

## Contracts and docs

- [ ] No change to a public contract (`aws3-*` type names, persisted fields, message shapes, error codes, `registerService`, `API_VERSION`, `AwsNodeError`, `normalize`, `parseNumber`, `@pauldeng/node-red-contrib-aws/test-kit`), or the change is a documented breaking change
- [ ] The CHANGELOG of each changed package, the node help, the examples, and the docs are updated for a change in public behavior
- [ ] The change adds no secret, no access key, and no real AWS resource name
