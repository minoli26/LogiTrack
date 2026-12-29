"use strict";
/** Assigns orders to drivers and keeps each driver's optimised route current. */
const axios = require("axios");
const { EVENTS, HttpError, addEvent, businessDate, requireEnv } = require("@logitrack/common");

const ros = axios.create({ baseURL: requireEnv("ROS_ADAPTER_URL"), timeout: 12000 });
const OPEN = "status IN ('PENDING', 'PICKED_UP', 'IN_TRANSIT')";

/**
 * Choose the driver on shift with the fewest open deliveries and lock that row.
 * Drivers locked by another assignment are skipped, so simultaneous orders are
 * spread out and only one route per driver is calculated at a time.
 */
const reserveDriver = (t) => t.one(
  `SELECT * FROM drivers d WHERE available
   ORDER BY (SELECT count(*) FROM deliveries WHERE driver_id = d.driver_id AND ${OPEN}), created_at
   LIMIT 1 FOR UPDATE OF d SKIP LOCKED`);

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

async function saveRoute(t, driverId, plan) {
  await t.rows(
    `INSERT INTO routes (driver_id, ros_route_id, total_distance_km, total_estimated_minutes, stops)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (driver_id) DO UPDATE SET ros_route_id = EXCLUDED.ros_route_id, stops = EXCLUDED.stops,
       total_distance_km = EXCLUDED.total_distance_km, total_estimated_minutes = EXCLUDED.total_estimated_minutes,
       updated_at = now()`,
    [driverId, plan.routeId, plan.totalDistanceKm, plan.totalEstimatedMinutes, JSON.stringify(plan.stops)]);
  await t.rows(
    `UPDATE deliveries d SET sequence = s.sequence, eta_minutes = s."etaMinutes"
     FROM jsonb_to_recordset($1::jsonb) AS s("orderId" uuid, sequence int, "etaMinutes" int) WHERE d.order_id = s."orderId"`,
    [JSON.stringify(plan.stops)]);
}

const findAssignment = (t, orderId) => t.one(
  `SELECT r.ros_route_id, d.name AS driver_name, d.vehicle_id, x.eta_minutes, x.location AS delivery_location
   FROM deliveries x JOIN drivers d USING (driver_id) LEFT JOIN routes r USING (driver_id) WHERE x.order_id = $1`, [orderId]);

/** Idempotent: an order that already has a delivery keeps it. */
async function assign(db, order) {
  const deadline = Date.now() + 10_000;
  for (;;) {
    const assignment = (await findAssignment(db, order.orderId)) ?? (await tryAssign(db, order));
    if (assignment) return assignment;
    // 503 makes the saga wait and try again: a driver may start a shift at any moment
    if (!(await db.one("SELECT 1 AS found FROM drivers WHERE available LIMIT 1"))) {
      throw new HttpError(503, "No driver is available yet", "NO_DRIVER");
    }
    if (Date.now() > deadline) throw new HttpError(503, "All drivers are busy", "DRIVERS_BUSY");
    await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 60));
  }
}

/** Returns null if every driver is being assigned another order right now. */
function tryAssign(db, order) {
  // Route, stop order, delivery and driver notice are committed together or not at all
  return db.tx(async (t) => {
    const driver = await reserveDriver(t);
    if (!driver) return null;
    const { driverId } = driver;

    const open = await t.rows(`SELECT order_id, address, priority FROM deliveries WHERE driver_id = $1 AND ${OPEN}`, [driverId]);
    const plan = await optimise(driver.vehicleId, [...open, order]);
    await saveRoute(t, driverId, plan);

    const stop = plan.stops.find((s) => s.orderId === order.orderId);
    await t.rows(
      `INSERT INTO deliveries (order_id, driver_id, client_id, package_id, pickup_address, address, recipient_name,
                               recipient_phone, weight, notes, priority, sequence, eta_minutes, location, manifest_date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
      [order.orderId, driverId, order.clientId, order.packageId, order.pickupAddress, order.address, order.recipientName,
        order.recipientPhone, order.weight, order.notes, order.priority, stop.sequence, stop.etaMinutes,
        { lat: stop.lat, lng: stop.lng }, businessDate()]);

    const urgent = order.priority === "HIGH";
    await addEvent(t, EVENTS.ROUTE_CHANGED, {
      driverId, orderId: order.orderId, routeId: plan.routeId,
      kind: urgent ? "HIGH_PRIORITY_DELIVERY" : "ROUTE_UPDATED",
      message: `${urgent ? "High-priority delivery" : "New stop"} added: ${order.address} (stop ${stop.sequence})`,
    });
    return findAssignment(t, order.orderId);
  });
}

/** Compensation. Removing something that does not exist is a success. */
const unassign = (db, orderId) => db.tx(async (t) => {
  const delivery = await t.one("DELETE FROM deliveries WHERE order_id = $1 AND status = 'PENDING' RETURNING *", [orderId]);
  if (!delivery) return;
  const route = await t.one(
    `UPDATE routes SET updated_at = now(), stops = coalesce(
       (SELECT jsonb_agg(s) FROM jsonb_array_elements(stops) s WHERE s->>'orderId' <> $2), '[]')
     WHERE driver_id = $1 RETURNING ros_route_id`, [delivery.driverId, orderId]);
  await addEvent(t, EVENTS.ROUTE_CHANGED, {
    driverId: delivery.driverId, orderId, routeId: route?.rosRouteId, kind: "ROUTE_UPDATED",
    message: `Stop removed: ${delivery.address}`,
  });
});

module.exports = { assign, unassign, OPEN };
