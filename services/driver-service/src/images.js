"use strict";
const { HttpError } = require("@logitrack/common");

const MAX_BYTES = 5 * 1024 * 1024;
const SIGNATURES = {
  "image/png": (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP",
};

/** Decode an image data URL, checking that the content really is that image type. */
function decodeImage(dataUrl) {
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl ?? "");
  if (!match) throw new HttpError(400, "Proof must be a PNG, JPEG or WebP image");
  const data = Buffer.from(match[2], "base64");
  if (data.length > MAX_BYTES) throw new HttpError(413, "Image is larger than 5 MB");
  if (!SIGNATURES[match[1]](data)) throw new HttpError(400, "Image content does not match its type");
  return { mime: match[1], data };
}

module.exports = { decodeImage };
