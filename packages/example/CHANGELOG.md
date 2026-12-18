# Changelog

## Unreleased

- The dialog: with putItem, the Override hint says "Turn off Override. The store is fixed." Before, it said that a message can use a different item.
- The dialog: the Operation select has the width of the other fields, and the ports have the labels request and response.
- Node-RED 5.0.12 and Playwright 1.66.1 for the tests.
- Example: `listItems` has an All pages option (off: one page with its next token; on: up to Max pages). Added `putItem`, an operation with a locked destination key (`StoreId`, no Override). The node file exports its pure helpers and `listItems`, with unit tests. The guide, the agent guide, and the prompts list the owner decisions, and the guide has more facts about tests.
- Added the example template: the `aws3-example` node on a stand-in client, its editor part, an example flow, unit, runtime, and editor tests, a CI workflow, and the guide, checklist, security checks, and agent guide for authors of service packages.
