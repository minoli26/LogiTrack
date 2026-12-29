"use strict";
/**
 * Mock Warehouse Management System: proprietary text protocol over TCP.
 *
 * Fields are separated by "|" and every message ends with a newline.
 *   request   <COMMAND>|<requestId>|<packageId>|<payload>
 *   reply     ACK|<requestId>|<packageId>|<status>
 *             ERR|<requestId>|<packageId>|<code>
 *   event     EVT|-|<packageId>|<status>      (pushed without a request)
 *
 * Commands: AUTH, PACKAGE_RECEIVED, PACKAGE_STAGED, PACKAGE_LOADED,
 *           PACKAGE_CANCELLED, STATUS_QUERY, PING
 * The first message on a connection must be AUTH with the shared token.
 */
const net = require("node:net");

const PORT = process.env.PORT || 8003;
const STAGING_DELAY_MS = Number(process.env.STAGING_DELAY_MS || 4000);
const TOKEN = process.env.WMS_TOKEN;
if (!TOKEN) throw new Error("WMS_TOKEN is required");

const COMMAND_STATUS = {
  PACKAGE_RECEIVED: "RECEIVED",
  PACKAGE_STAGED: "STAGED",
  PACKAGE_LOADED: "LOADED",
  PACKAGE_CANCELLED: "CANCELLED",
};
const packages = new Map();
const clients = new Set();
let undelivered = []; // events raised while no client was connected

function pushEvent(packageId, status) {
  const line = `EVT|-|${packageId}|${status}\n`;
  if (!clients.size) undelivered.push(line);
  for (const socket of clients) socket.write(line);
}

function setStatus(packageId, status) {
  if (packages.get(packageId) === status) return;
  packages.set(packageId, status);
  console.log(`[MOCK-WMS] ${packageId} -> ${status}`);
  if (status === "STAGED" || status === "LOADED") pushEvent(packageId, status);
  if (status === "RECEIVED") {
    // Warehouse staff move the parcel to the loading bay a little later
    setTimeout(() => {
      if (packages.get(packageId) === "RECEIVED") setStatus(packageId, "STAGED");
    }, STAGING_DELAY_MS);
  }
}

function handle(socket, line) {
  const [command, requestId, packageId = "", payload = ""] = line.split("|");
  const reply = (type, value) => socket.write(`${type}|${requestId}|${packageId}|${value}\n`);

  if (command === "AUTH") {
    if (payload !== TOKEN) {
      reply("ERR", "UNAUTHORIZED");
      return socket.end();
    }
    reply("ACK", "AUTHENTICATED");
    clients.add(socket);
    undelivered.forEach((event) => socket.write(event));
    undelivered = [];
    return;
  }
  if (!clients.has(socket)) return reply("ERR", "UNAUTHORIZED");
  if (command === "PING") return reply("ACK", "PONG");
  if (!packageId) return reply("ERR", "MISSING_PACKAGE_ID");
  if (command === "STATUS_QUERY") return reply("ACK", packages.get(packageId) || "UNKNOWN");

  const status = COMMAND_STATUS[command];
  if (!status) return reply("ERR", "UNKNOWN_COMMAND");
  // A repeated PACKAGE_RECEIVED must not move a parcel backwards
  if (!(command === "PACKAGE_RECEIVED" && packages.has(packageId))) setStatus(packageId, status);
  reply("ACK", packages.get(packageId));
}

net
  .createServer((socket) => {
    let buffer = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      buffer += chunk;
      const lines = buffer.split("\n");
      buffer = lines.pop();
      lines.map((l) => l.trim()).filter(Boolean).forEach((l) => handle(socket, l));
    });
    socket.on("close", () => clients.delete(socket));
    socket.on("error", (err) => console.warn(`[MOCK-WMS] socket error: ${err.message}`));
  })
  .listen(PORT, () => console.log(`[MOCK-WMS] TCP server ready on port ${PORT}`));
process.once("SIGTERM", () => process.exit(0));
