"use strict";
// readBody of aws3-s3: one Buffer of the object size; a body that does not match the size fails.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Readable } = require("node:stream");
const { readBody } = require("../../packages/s3/nodes/aws3-s3.js");

const body = (...chunks) => Readable.from(chunks.map((c) => Buffer.from(c)));

test("readBody: the chunks in order, as one Buffer of the size; an empty body is an empty Buffer", async () => {
  const out = await readBody(body("ab", "cde", "f"), 6);
  assert.ok(Buffer.isBuffer(out));
  assert.equal(out.toString(), "abcdef");
  assert.equal((await readBody(body(), 0)).length, 0);
});

test("readBody: a longer or a shorter body than the size is AWS_ERROR; a longer one is destroyed", async () => {
  const long = body("abc", "def");
  await assert.rejects(readBody(long, 4), { code: "AWS_ERROR", message: /longer/ });
  assert.equal(long.destroyed, true);
  await assert.rejects(readBody(body("abc"), 4), { code: "AWS_ERROR", message: /shorter/ });
});

test("readBody: a stream error is passed on", async () => {
  const failing = new Readable({
    read() {
      this.destroy(Object.assign(new Error("reset"), { code: "ECONNRESET" }));
    },
  });
  await assert.rejects(readBody(failing, 4), { code: "ECONNRESET" });
});
