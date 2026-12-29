"use strict";
/**
 * Mock Route Optimisation System: a third-party cloud REST/JSON API.
 * Served over HTTPS and protected by an API key.
 *
 * An address containing "unserviceable" is rejected with 422, which makes it
 * possible to demonstrate saga compensation.
 */
const fs = require("node:fs");
const https = require("node:https");
const { createHash, randomUUID, timingSafeEqual } = require("node:crypto");
const express = require("express");
const { optimize } = require("./optimizer");

const PORT = process.env.PORT || 8002;
const { ROS_API_KEY, TLS_CERT, TLS_KEY } = process.env;
if (!ROS_API_KEY) throw new Error("ROS_API_KEY is required");

const digest = (value) => createHash("sha256").update(value).digest();
const routes = new Map();
const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => res.json({ status: "ok", service: "mock-ros" }));

app.use((req, res, next) => {
  if (timingSafeEqual(digest(req.get("x-api-key") || ""), digest(ROS_API_KEY))) return next();
  res.status(401).json({ error: "Invalid API key" });
});

app.post("/routes/optimize", (req, res) => {
  const { vehicle, deliveries } = req.body;
  if (!Array.isArray(deliveries) || !deliveries.length || deliveries.some((d) => !d.orderId || !d.address)) {
    return res.status(400).json({ error: "deliveries must contain orderId and address" });
  }
  if (vehicle?.available === false) return res.status(409).json({ error: "Vehicle is not available" });
  const rejected = deliveries.find((d) => /unserviceable/i.test(d.address));
  if (rejected) {
    return res.status(422).json({ error: "Address is outside the serviceable area", orderId: rejected.orderId });
  }
  const route = { routeId: `ROUTE-${randomUUID().slice(0, 8).toUpperCase()}`, vehicleId: vehicle?.id, ...optimize(deliveries) };
  routes.set(route.routeId, route);
  if (routes.size > 1000) routes.delete(routes.keys().next().value);
  console.log(`[MOCK-ROS] ${route.routeId}: ${route.stops.length} stop(s)`);
  res.json(route);
});

app.get("/routes/:routeId", (req, res) => {
  const route = routes.get(req.params.routeId);
  route ? res.json(route) : res.status(404).json({ error: "Route not found" });
});

https
  .createServer({ cert: fs.readFileSync(TLS_CERT), key: fs.readFileSync(TLS_KEY) }, app)
  .listen(PORT, () => console.log(`[MOCK-ROS] HTTPS API ready on port ${PORT}`));
process.once("SIGTERM", () => process.exit(0));
