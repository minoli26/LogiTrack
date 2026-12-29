"use strict";
/**
 * Mock Client Management System: a legacy SOAP 1.1 / XML service.
 * Every call must carry a WS-Security UsernameToken with a password digest.
 */
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const express = require("express");
const soap = require("soap");

const PORT = process.env.PORT || 8001;
const { CMS_USERNAME, CMS_PASSWORD } = process.env;
if (!CMS_USERNAME || !CMS_PASSWORD) throw new Error("CMS_USERNAME and CMS_PASSWORD are required");

const orders = new Map(); // CMS order id -> order
const byReference = new Map(); // caller's reference -> CMS order id

const text = (value) => (value && typeof value === "object" ? value.$value : value);
const fault = (message) => ({ Fault: { faultcode: "soap:Client", faultstring: message } });

const service = {
  CMSService: {
    CMSPort: {
      // Idempotent: repeating a request with the same reference returns the same order.
      createOrder(args) {
        const reference = text(args.externalRef);
        if (!reference || !text(args.clientId)) throw fault("externalRef and clientId are required");
        let order = orders.get(byReference.get(reference));
        if (!order) {
          const orderId = `CMS-${randomUUID().slice(0, 13).toUpperCase()}`;
          order = { orderId, clientId: text(args.clientId), status: "CONFIRMED", updatedAt: new Date().toISOString() };
          orders.set(orderId, order);
          byReference.set(reference, orderId);
          console.log(`[MOCK-CMS] created ${orderId}`);
        }
        return { orderId: order.orderId, status: order.status, message: "Order registered in CMS" };
      },

      getOrderStatus(args) {
        const order = orders.get(text(args.orderId));
        if (!order) throw fault("Order not found");
        return { orderId: order.orderId, status: order.status, updatedAt: order.updatedAt };
      },

      cancelOrder(args) {
        const reference = text(args.externalRef);
        const order = orders.get(byReference.get(reference));
        if (order) {
          order.status = "CANCELLED";
          order.updatedAt = new Date().toISOString();
          console.log(`[MOCK-CMS] cancelled ${order.orderId}`);
        }
        return { externalRef: reference, status: order ? "CANCELLED" : "NOT_FOUND" };
      },
    },
  },
};

const app = express();
app.get("/health", (_req, res) => res.json({ status: "ok", service: "mock-cms" }));

const server = http.createServer(app);
server.listen(PORT, () => {
  const wsdl = fs.readFileSync(path.join(__dirname, "cms.wsdl"), "utf8");
  const endpoint = soap.listen(server, "/cms", service, wsdl, () =>
    console.log(`[MOCK-CMS] SOAP endpoint ready on port ${PORT}`));
  endpoint.authenticate = (security) => {
    const token = security?.UsernameToken;
    if (!token) return false;
    const expected = soap.passwordDigest(text(token.Nonce), text(token.Created), CMS_PASSWORD);
    return text(token.Username) === CMS_USERNAME && text(token.Password) === expected;
  };
});
process.once("SIGTERM", () => process.exit(0));
