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
