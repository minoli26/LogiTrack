"use strict";
const net = require("node:net");
const { once } = require("node:events");
const test = require("node:test");
const assert = require("node:assert/strict");
const { encode, Decoder } = require("../src/protocol");
const { WmsClient } = require("../src/wmsClient");

test("encode strips delimiters so data cannot inject commands", () => {
  assert.equal(encode("PACKAGE_RECEIVED", 1, "PKG-1", "a|b\nPACKAGE_CANCELLED|2|PKG-9|"),
    "PACKAGE_RECEIVED|1|PKG-1|a b PACKAGE_CANCELLED 2 PKG-9\n");
});

test("decoder reassembles messages split across TCP chunks", () => {
  const decoder = new Decoder();
  assert.deepEqual(decoder.push("ACK|1|PK"), []);
  assert.deepEqual(decoder.push("G-1|RECEIVED\nEVT|-|PKG-2|STAGED\nER"), [
    { type: "ACK", requestId: "1", packageId: "PKG-1", value: "RECEIVED" },
    { type: "EVT", requestId: "-", packageId: "PKG-2", value: "STAGED" },
  ]);
});

test("client matches replies by request id, receives events and reports outages", async (t) => {
  const held = [];
  let peer;
  const server = net.createServer((socket) => {
    peer = socket;
    const decoder = new Decoder();
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => decoder.push(chunk).forEach((m) => {
      if (m.type === "AUTH") return socket.write(`ACK|${m.requestId}||AUTHENTICATED\n`);
      held.push(m);
      if (held.length === 2) { // answer in reverse order
        for (const h of held.reverse()) socket.write(`ACK|${h.requestId}|${h.packageId}|RECEIVED\n`);
        socket.write("EVT|-|PKG-A|STAGED\n");
      }
    }));
  }).listen(0, "127.0.0.1");
  await once(server, "listening");

  const events = [];
  const client = new WmsClient({ host: "127.0.0.1", port: server.address().port, token: "t", onEvent: (e) => events.push(e) });
  t.after(() => { client.close(); peer?.destroy(); server.close(); });

  await assert.rejects(client.send("STATUS_QUERY", "PKG-A"), { status: 503 });
  client.connect();
  while (!client.ready) await new Promise((r) => setTimeout(r, 10));

  const [a, b] = await Promise.all([client.send("PACKAGE_RECEIVED", "PKG-A"), client.send("PACKAGE_RECEIVED", "PKG-B")]);
  assert.deepEqual([a.packageId, b.packageId], ["PKG-A", "PKG-B"]);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(events, [{ packageId: "PKG-A", status: "STAGED" }]);

  const lost = assert.rejects(client.send("STATUS_QUERY", "PKG-C"), { status: 503 });
  peer.destroy();
  await lost;
});
