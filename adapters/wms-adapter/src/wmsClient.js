"use strict";
const net = require("node:net");
const { HttpError } = require("@logitrack/common");
const { encode, Decoder } = require("./protocol");

/**
 * One persistent, authenticated TCP connection to the WMS.
 * Replies are matched to requests by request id; EVT messages go to onEvent.
 */
class WmsClient {
  constructor({ host, port, token, onEvent, timeoutMs = 5000, reconnectMs = 2000 }) {
    Object.assign(this, { host, port, token, onEvent, timeoutMs, reconnectMs });
    this.pending = new Map();
    this.nextId = 1;
    this.ready = false;
  }

  connect() {
    const socket = net.createConnection({ host: this.host, port: this.port });
    const decoder = new Decoder();
    this.socket = socket;
    socket.setEncoding("utf8");
    socket.setKeepAlive(true, 10000);

    socket.on("connect", async () => {
      try {
        await this.#request("AUTH", "wms-adapter", this.token);
        this.ready = true;
        console.log("[wms-adapter] connected to WMS");
      } catch (err) {
        console.error(`[wms-adapter] WMS sign-in failed: ${err.message}`);
        socket.destroy();
      }
    });
    socket.on("data", (chunk) => decoder.push(chunk).forEach((message) => this.#receive(message)));
    socket.on("error", (err) => console.warn(`[wms-adapter] WMS connection error: ${err.code || err.message}`));
    socket.on("close", () => {
      this.ready = false;
      for (const { reject } of this.pending.values()) reject(new HttpError(503, "WMS connection lost", "WMS_UNAVAILABLE"));
      this.pending.clear();
      this.timer = setTimeout(() => this.connect(), this.reconnectMs);
    });
    // Heartbeat: detects a peer that vanished without closing the connection
    clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => {
      if (this.ready) this.#request("PING").catch(() => socket.destroy());
    }, 10000);
  }

  close() {
    clearInterval(this.heartbeat);
    this.socket?.removeAllListeners("close");
    this.socket?.destroy();
    clearTimeout(this.timer);
  }

  #receive({ type, requestId, packageId, value }) {
    if (type === "EVT") return this.onEvent({ packageId, status: value });
    const request = this.pending.get(requestId);
    if (!request) return;
    if (type === "ACK") request.resolve({ packageId, status: value });
    else request.reject(new HttpError(422, `WMS rejected the request: ${value}`, "WMS_REJECTED"));
  }

  #request(command, packageId = "", payload = "") {
    return new Promise((resolve, reject) => {
      const id = String(this.nextId++);
      const timer = setTimeout(
        () => settle(reject)(new HttpError(503, "WMS did not reply in time", "WMS_UNAVAILABLE")), this.timeoutMs);
      const settle = (fn) => (value) => {
        clearTimeout(timer);
        this.pending.delete(id);
        fn(value);
      };
      this.pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
      this.socket.write(encode(command, id, packageId, payload));
    });
  }

  async send(command, packageId, payload) {
    if (!this.ready) throw new HttpError(503, "WMS is not connected", "WMS_UNAVAILABLE");
    return this.#request(command, packageId, payload);
  }
}

module.exports = { WmsClient };
