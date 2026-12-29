"use strict";
/** Assigns orders to drivers and keeps each driver's optimised route current. */
const axios = require("axios");
const { EVENTS, HttpError, buildEvent, businessDate, outboxEntry, requireEnv } = require("@logitrack/common");
const { Driver, Delivery, Route, OPEN } = require("./models");

const ros = axios.create({ baseURL: requireEnv("ROS_ADAPTER_URL"), timeout: 12000 });
const LOCK_MS = 20_000;

/** The available driver with the fewest open deliveries. */
async function pickDriver() {
  const [drivers, load] = await Promise.all([
    Driver.find({ available: true }).sort({ createdAt: 1 }).lean(),
    Delivery.aggregate([{ $match: { status: { $in: OPEN } } }, { $group: { _id: "$driverId", open: { $sum: 1 } } }]),
  ]);
  // 503 makes the saga wait and try again: a driver may start a shift at any moment
  if (!drivers.length) throw new HttpError(503, "No driver is available yet", "NO_DRIVER");
  const open = new Map(load.map((l) => [l._id, l.open]));
  return drivers.reduce((best, d) => ((open.get(d.driverId) || 0) < (open.get(best.driverId) || 0) ? d : best));
}

/** Only one route calculation per driver at a time, across all service instances. */
async function withDriverLock(driverId, task) {
  const deadline = Date.now() + 10_000;
  let until;
  for (;;) {
    until = new Date(Date.now() + LOCK_MS);
    const locked = await Driver.updateOne({ driverId, lockedUntil: { $lt: new Date() } }, { $set: { lockedUntil: until } });
    if (locked.modifiedCount) break;
    if (Date.now() > deadline) throw new HttpError(503, "Driver route is busy", "ROUTE_BUSY");
    await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 100));
  }
  try {
    return await task();
  } finally {
    await Driver.updateOne({ driverId, lockedUntil: until }, { $set: { lockedUntil: new Date(0) } });
  }
}

async function optimise(vehicleId, deliveries) {
  try {
    const { data } = await ros.post("/ros/optimize", {
      vehicle: { id: vehicleId, available: true },
      deliveries: deliveries.map(({ orderId, address, priority }) => ({ orderId, address, priority })),
    });
    return data;
  } catch (err) {
    const status = err.response?.status === 422 ? 422 : 503;
    throw new HttpError(status, err.response?.data?.error || "Route planning is unavailable", "ROUTE_PLANNING");
  }
}

async function saveRoute(driverId, plan) {
  await Route.updateOne({ driverId }, {
    $set: {
      rosRouteId: plan.routeId, stops: plan.stops,
      totalDistanceKm: plan.totalDistanceKm, totalEstimatedMinutes: plan.totalEstimatedMinutes,
    },
  }, { upsert: true });
  if (plan.stops.length) {
    await Delivery.bulkWrite(plan.stops.map((s) => ({
      updateOne: { filter: { orderId: s.orderId }, update: { $set: { sequence: s.sequence, etaMinutes: s.etaMinutes } } },
    })));
  }
}

const describe = async (delivery) => {
  const [driver, route] = await Promise.all([
    Driver.findOne({ driverId: delivery.driverId }).lean(), Route.findOne({ driverId: delivery.driverId }).lean(),
  ]);
  return {
    rosRouteId: route?.rosRouteId, driverName: driver?.name, vehicleId: driver?.vehicleId,
    etaMinutes: delivery.etaMinutes, deliveryLocation: delivery.location,
  };
};

/** Idempotent: an order that already has a delivery keeps it. */
async function assign(order, outbox) {
  const existing = await Delivery.findOne({ orderId: order.orderId });
  if (existing) return describe(existing);

  const driver = await pickDriver();
  const delivery = await withDriverLock(driver.driverId, async () => {
    const already = await Delivery.findOne({ orderId: order.orderId });
    if (already) return already;
    const open = await Delivery.find({ driverId: driver.driverId, status: { $in: OPEN } }).lean();
    const plan = await optimise(driver.vehicleId, [...open, order]);
    const stop = plan.stops.find((s) => s.orderId === order.orderId);

    // The delivery is written last: once it exists, the whole assignment is complete
    await saveRoute(driver.driverId, plan);
    const urgent = order.priority === "HIGH";
    return Delivery.create({
      ...order,
      driverId: driver.driverId,
      sequence: stop.sequence,
      etaMinutes: stop.etaMinutes,
      location: { lat: stop.lat, lng: stop.lng },
      manifestDate: businessDate(),
      outbox: [outboxEntry(EVENTS.ROUTE_CHANGED, {
        driverId: driver.driverId, orderId: order.orderId, routeId: plan.routeId,
        kind: urgent ? "HIGH_PRIORITY_DELIVERY" : "ROUTE_UPDATED",
        message: `${urgent ? "High-priority delivery" : "New stop"} added: ${order.address} (stop ${stop.sequence})`,
      })],
    });
  });
  outbox.flushSoon(delivery._id);
  return describe(delivery);
}

/** Compensation. Removing something that does not exist is a success. */
async function unassign(orderId, broker) {
  const delivery = await Delivery.findOneAndDelete({ orderId, status: "PENDING" });
  if (!delivery) return;
  const { driverId } = delivery;
  const route = await Route.findOneAndUpdate({ driverId }, { $pull: { stops: { orderId } } }, { returnDocument: "after" });
  broker.publish(EVENTS.ROUTE_CHANGED, buildEvent(EVENTS.ROUTE_CHANGED, {
    driverId, orderId, routeId: route?.rosRouteId, kind: "ROUTE_UPDATED", message: `Stop removed: ${delivery.address}`,
  })).catch((err) => console.warn(`[driver-service] route notice not sent: ${err.message}`));
}

module.exports = { assign, unassign };
