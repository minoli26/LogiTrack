"use strict";
/** Driver service: drivers, assignments, manifests, routes, delivery progress and proof. */
const Joi = require("joi");
const {
  Broker, EVENTS, addEvent, buildEvent, businessDate, createApp, createDb, createOutbox, every, finalize, isUuid, serve,
  wrap, requireEnv, HttpError,
} = require("@logitrack/common");
const SCHEMA = require("./schema");
const { assign, unassign, OPEN } = require("./planner");
const { decodeImage } = require("./images");

const NAME = "driver-service";
const db = createDb(requireEnv("DATABASE_URL"), NAME, { max: 20 });
const broker = new Broker(requireEnv("RABBITMQ_URL"), NAME);
const outbox = createOutbox(db, broker, NAME);
const app = createApp(NAME, { jsonLimit: "10mb", health: () => ({ brokerConnected: broker.ready }) });

function parse(schema, body) {
  const { error, value } = schema.validate(body, { stripUnknown: true });
  if (error) throw new HttpError(400, error.details[0].message);
  return value;
}

/** A driver can only reach their own deliveries. */
async function ownDelivery(req) {
  const delivery = isUuid(req.params.id) && (await db.one(
    "SELECT * FROM deliveries WHERE id = $1 AND driver_id = $2",
    [req.params.id, String(req.body.driverId ?? req.query.driverId)]));
  if (!delivery) throw new HttpError(404, "Delivery not found");
  return delivery;
}

const addPackageEvent = (t, delivery, status, extra = {}) => addEvent(t, EVENTS.PACKAGE_STATUS, {
  deliveryId: delivery.id, orderId: delivery.orderId, packageId: delivery.packageId,
  clientId: delivery.clientId, driverId: delivery.driverId, status, ...extra,
});

// ── Drivers ─────────────────────────────────────────────────────
app.put("/drivers/:driverId", wrap(async (req, res) => {
  const { name, vehicleId } = parse(
    Joi.object({ name: Joi.string().required(), vehicleId: Joi.string().required() }), req.body);
  await db.rows(
    `INSERT INTO drivers (driver_id, name, vehicle_id) VALUES ($1, $2, $3)
     ON CONFLICT (driver_id) DO UPDATE SET name = EXCLUDED.name, vehicle_id = EXCLUDED.vehicle_id`,
    [req.params.driverId, name, vehicleId]);
  res.status(204).end();
}));

app.get("/drivers/:driverId", wrap(async (req, res) => {
  const driver = await db.one("SELECT driver_id, name, vehicle_id, available FROM drivers WHERE driver_id = $1", [req.params.driverId]);
  if (!driver) throw new HttpError(404, "Driver not found");
  res.json(driver);
}));

app.patch("/drivers/:driverId/availability", wrap(async (req, res) => {
  const { available } = parse(Joi.object({ available: Joi.boolean().required() }), req.body);
  const driver = await db.one(
    "UPDATE drivers SET available = $2 WHERE driver_id = $1 RETURNING driver_id", [req.params.driverId, available]);
  if (!driver) throw new HttpError(404, "Driver not found");
  res.json({ available });
}));

/** Relay the position to the clients whose packages are on board. It is not stored. */
app.post("/drivers/:driverId/location", wrap(async (req, res) => {
  const position = parse(Joi.object({
    lat: Joi.number().min(-90).max(90).required(), lng: Joi.number().min(-180).max(180).required(),
  }), req.body);
  const onBoard = await db.rows(
    "SELECT order_id, client_id FROM deliveries WHERE driver_id = $1 AND status IN ('PICKED_UP', 'IN_TRANSIT')",
    [req.params.driverId]);
  await Promise.all(onBoard.map(({ orderId, clientId }) =>
    broker.publish(EVENTS.DRIVER_LOCATION, buildEvent(EVENTS.DRIVER_LOCATION, { orderId, clientId, ...position }))));
  res.status(202).json({ sharedWith: onBoard.length });
}));

/** Today's deliveries, plus unfinished ones from earlier days. */
app.get("/drivers/:driverId/manifest", wrap(async (req, res) => {
  res.json(await db.rows(
    `SELECT * FROM deliveries WHERE driver_id = $1 AND (manifest_date = $2 OR ${OPEN}) ORDER BY sequence, created_at`,
    [req.params.driverId, businessDate()]));
}));

app.get("/drivers/:driverId/route", wrap(async (req, res) => {
  const { driverId } = req.params;
  const route = await db.one("SELECT * FROM routes WHERE driver_id = $1", [driverId]);
  const deliveries = await db.rows(
    `SELECT id, order_id, status, priority, recipient_name FROM deliveries
     WHERE driver_id = $1 AND (manifest_date = $2 OR ${OPEN})`, [driverId, businessDate()]);
  const byOrder = new Map(deliveries.map((d) => [d.orderId, d]));
  const stops = (route?.stops ?? []).filter((s) => byOrder.has(s.orderId)).map((s) => {
    const { id: deliveryId, status, priority, recipientName } = byOrder.get(s.orderId);
    return { ...s, deliveryId, status, priority, recipientName };
  });
  if (!stops.length) throw new HttpError(404, "No route planned for today");
  const { rosRouteId, totalDistanceKm, totalEstimatedMinutes, updatedAt } = route;
  res.json({ rosRouteId, totalDistanceKm, totalEstimatedMinutes, updatedAt, stops });
}));

// ── Assignments (called by the order saga) ──────────────────────
const assignmentSchema = Joi.object({
  orderId: Joi.string().uuid().required(), clientId: Joi.string().required(), packageId: Joi.string().required(),
  address: Joi.string().required(), pickupAddress: Joi.string().allow("").default(""),
  recipientName: Joi.string().required(), recipientPhone: Joi.string().allow("").default(""),
  weight: Joi.string().allow("").default(""), notes: Joi.string().allow("").default(""),
  priority: Joi.string().valid("NORMAL", "HIGH").default("NORMAL"),
});
app.post("/assignments", wrap(async (req, res) => {
  const assignment = await assign(db, parse(assignmentSchema, req.body));
  outbox.flushSoon();
  res.status(201).json(assignment);
}));

app.delete("/assignments/:orderId", wrap(async (req, res) => {
  if (!isUuid(req.params.orderId)) throw new HttpError(404, "Order not found");
  await unassign(db, req.params.orderId);
  outbox.flushSoon();
  res.status(204).end();
}));

// ── Delivery progress ───────────────────────────────────────────
app.get("/deliveries/:id", wrap(async (req, res) => res.json(await ownDelivery(req))));

const ALLOWED_FROM = {
  PICKED_UP: ["PENDING"],
  IN_TRANSIT: ["PICKED_UP"],
  DELIVERED: ["PICKED_UP", "IN_TRANSIT"],
  FAILED: ["PICKED_UP", "IN_TRANSIT"],
};
app.patch("/deliveries/:id/status", wrap(async (req, res) => {
  const { status, failureReason } = parse(Joi.object({
    status: Joi.string().valid(...Object.keys(ALLOWED_FROM)).required(),
    failureReason: Joi.when("status", {
      is: "FAILED", then: Joi.string().trim().min(3).max(300).required(), otherwise: Joi.any().strip(),
    }),
  }), req.body);
  const current = await ownDelivery(req);
  if (status === "DELIVERED" && !current.proofType) throw new HttpError(409, "Capture proof of delivery first");

  // The status is part of the condition, so two simultaneous updates cannot both succeed
  const delivery = await db.tx(async (t) => {
    const updated = await t.one(
      `UPDATE deliveries SET status = $2, failure_reason = $3,
              completed_at = CASE WHEN $2 IN ('DELIVERED', 'FAILED') THEN now() END
       WHERE id = $1 AND status = ANY($4) RETURNING *`,
      [current.id, status, failureReason ?? null, ALLOWED_FROM[status]]);
    if (updated) await addPackageEvent(t, updated, status, failureReason ? { reason: failureReason } : {});
    return updated;
  });
  if (!delivery) throw new HttpError(409, `A delivery that is ${current.status} cannot become ${status}`);
  outbox.flushSoon();
  res.json(delivery);
}));

app.post("/deliveries/:id/proof", wrap(async (req, res) => {
  const { proofType, image } = parse(Joi.object({
    proofType: Joi.string().valid("signature", "photo").required(), image: Joi.string().required(),
  }), req.body);
  const delivery = await ownDelivery(req);
  if (!ALLOWED_FROM.DELIVERED.includes(delivery.status)) {
    throw new HttpError(409, "Proof can only be added while the package is with the driver");
  }
  const { mime, data } = decodeImage(image);
  await db.tx(async (t) => {
    await t.rows(
      `INSERT INTO proofs (order_id, client_id, type, mime, data) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (order_id) DO UPDATE SET type = EXCLUDED.type, mime = EXCLUDED.mime, data = EXCLUDED.data, captured_at = now()`,
      [delivery.orderId, delivery.clientId, proofType, mime, data]);
    await t.rows("UPDATE deliveries SET proof_type = $2 WHERE id = $1", [delivery.id, proofType]);
    await addPackageEvent(t, delivery, "PROOF_SUBMITTED", { proofType });
  });
  outbox.flushSoon();
  res.status(201).json({ message: "Proof of delivery saved", proofType });
}));

app.get("/orders/:orderId/proof", wrap(async (req, res) => {
  const proof = isUuid(req.params.orderId) && (await db.one(
    "SELECT * FROM proofs WHERE order_id = $1 AND client_id = $2", [req.params.orderId, String(req.query.clientId)]));
  if (!proof) throw new HttpError(404, "No proof of delivery yet");
  res.json({
    type: proof.type, capturedAt: proof.capturedAt, image: `data:${proof.mime};base64,${proof.data.toString("base64")}`,
  });
}));

async function main() {
  await db.migrate(SCHEMA);
  broker.connect();
  every(3000, `${NAME} outbox`, outbox.relay);
  serve(finalize(app, NAME), process.env.PORT || 5003, NAME, async () => {
    await broker.close();
    await db.close();
  });
}

main().catch((err) => {
  console.error(`[${NAME}] startup failed: ${err.message}`);
  process.exit(1);
});
