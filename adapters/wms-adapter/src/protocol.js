"use strict";
/** Encoding and decoding of the WMS "|" separated, newline terminated messages. */

/** Remove the delimiters so user data can never inject extra fields or commands. */
const clean = (value) => String(value ?? "").replace(/[|\r\n]/g, " ").trim();

const encode = (command, requestId, packageId, payload) =>
  `${[command, requestId, packageId, payload].map(clean).join("|")}\n`;

/** Feed it raw TCP chunks; it returns the complete messages they contain. */
class Decoder {
  #buffer = "";

  push(chunk) {
    this.#buffer += chunk;
    const lines = this.#buffer.split("\n");
    this.#buffer = lines.pop();
    return lines.map((line) => line.trim()).filter(Boolean).map((line) => {
      const [type, requestId, packageId, value] = line.split("|");
      return { type, requestId, packageId, value };
    });
  }
}

module.exports = { encode, Decoder };
