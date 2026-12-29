"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { decodeImage } = require("../src/images");

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

test("accepts a real PNG", () => {
  const { mime, data } = decodeImage(`data:image/png;base64,${PNG}`);
  assert.equal(mime, "image/png");
  assert.ok(data.length > 50);
});

test("rejects missing, disguised and unsupported content", () => {
  assert.throws(() => decodeImage(undefined), { status: 400 });
  assert.throws(() => decodeImage(`data:image/jpeg;base64,${PNG}`), { status: 400 });
  assert.throws(() => decodeImage(`data:image/svg+xml;base64,${PNG}`), { status: 400 });
});
