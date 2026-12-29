"use strict";
/** Driver service: drivers, assignments, manifests, routes, delivery progress and proof. */
const mongoose = require("mongoose");
const Joi = require("joi");
const {
  Broker, EVENTS, buildEvent, businessDate, createApp, createOutbox, every, finalize, serve, wrap, outboxEntry,
  requireEnv, HttpError,
} = require("@logitrack/common");
const { Driver, Delivery, Proof, Route, OPEN } = require("./models");
const { assign, unassign } = require("./planner");
const { decodeImage } = require("./images");

const NAME = "driver-service";
const broker = new Broker(requireEnv("RABBITMQ_URL"), NAME);
const outbox = createOutbox(Delivery, broker, NAME);
const app = createApp(NAME, { jsonLimit: "10mb", health: () => ({ brokerConnected: broker.ready }) });

function parse(schema, body) {
  const { error, value } = schema.validate(body, { stripUnknown: true });
  if (error) throw new HttpError(400, error.details[0].message);
  return value;
}

/** A driver can only reach their own deliveries. */
async function ownDelivery(req) {
  const delivery = mongoose.isValidObjectId(req.params.id) &&
    (await Delivery.findOne({ _id: req.params.id, driverId: String(req.body.driverId ?? req.query.driverId) }));
  if (!delivery) throw new HttpError(404, "Delivery not found");
  return delivery;
}

const packageEvent = (delivery, status, extra = {}) => outboxEntry(EVENTS.PACKAGE_STATUS, {
  deliveryId: String(delivery._id), orderId: delivery.orderId, packageId: delivery.packageId,
  clientId: delivery.clientId, driverId: delivery.driverId, status, ...extra,
});

// ── Drivers ─────────────────────────────────────────────────────
app.put("/drivers/:driverId", wrap(async (req, res) => {
  const { name, vehicleId } = parse(
    Joi.object({ name: Joi.string().required(), vehicleId: Joi.string().required() }), req.body);
  await Driver.updateOne({ driverId: req.params.driverId }, { $set: { name, vehicleId } }, { upsert: true });
  res.status(204).end();
}));

app.get("/drivers/:driverId", wrap(async (req, res) => {
  const driver = await Driver.findOne({ driverId: req.params.driverId }).select("-_id driverId name vehicleId available");
  if (!driver) throw new HttpError(404, "Driver not found");
  res.json(driver);
}));

app.patch("/drivers/:driverId/availability", wrap(async (req, res) => {
  const { available } = parse(Joi.object({ available: Joi.boolean().required() }), req.body);
  const result = await Driver.updateOne({ driverId: req.params.driverId }, { $set: { available } });
  if (!result.matchedCount) throw new HttpError(404, "Driver not found");
  res.json({ available });
}));

/** Relay the position to the clients whose packages are on board. It is not stored. */
app.post("/drivers/:driverId/location", wrap(async (req, res) => {
  const position = parse(Joi.object({
    lat: Joi.number().min(-90).max(90).required(), lng: Joi.number().min(-180).max(180).required(),
  }), req.body);
  const onBoard = await Delivery.find({ driverId: req.params.driverId, status: { $in: ["PICKED_UP", "IN_TRANSIT"] } })
    .select("orderId clientId").lean();
  await Promise.all(onBoard.map(({ orderId, clientId }) =>
    broker.publish(EVENTS.DRIVER_LOCATION, buildEvent(EVENTS.DRIVER_LOCATION, { orderId, clientId, ...position }))));
  res.status(202).json({ sharedWith: onBoard.length });
}));

/** Today's deliveries, plus unfinished ones from earlier days. */
app.get("/drivers/:driverId/manifest", wrap(async (req, res) => {
  const { driverId } = req.params;
  res.json(await Delivery.find({
    driverId, $or: [{ manifestDate: businessDate() }, { status: { $in: OPEN } }],
  }).sort({ sequence: 1, createdAt: 1 }));
}));

app.get("/drivers/:driverId/route", wrap(async (req, res) => {
  const route = await Route.findOne({ driverId: req.params.driverId }).lean();
  const ids = route?.stops.map((s) => s.orderId) ?? [];
  const deliveries = await Delivery.find({
    orderId: { $in: ids }, $or: [{ manifestDate: businessDate() }, { status: { $in: OPEN } }],
  }).select("orderId status priority recipientName").lean();
  const byOrder = new Map(deliveries.map((d) => [d.orderId, d]));
  const stops = (route?.stops ?? []).filter((s) => byOrder.has(s.orderId)).map((s) => {
    const { status, priority, recipientName, _id } = byOrder.get(s.orderId);
    return { ...s, deliveryId: _id, status, priority, recipientName };
  });
  if (!stops.length) throw new HttpError(404, "No route planned for today");
  const { rosRouteId, totalDistanceKm, totalEstimatedMinutes, updatedAt } = route;
  res.json({ rosRouteId, totalDistanceKm, totalEstimatedMinutes, updatedAt, stops });
}));

// ── Assignments (called by the order saga) ──────────────────────
const assignmentSchema = Joi.object({
  orderId: Joi.string().required(), clientId: Joi.string().required(), packageId: Joi.string().required(),
  address: Joi.string().required(), pickupAddress: Joi.string().allow(""),
  recipientName: Joi.string().required(), recipientPhone: Joi.string().allow(""),
  weight: Joi.string().allow(""), notes: Joi.string().allow(""), priority: Joi.string().valid("NORMAL", "HIGH"),
});
app.post("/assignments", wrap(async (req, res) => {
  res.status(201).json(await assign(parse(assignmentSchema, req.body), outbox));
}));

app.delete("/assignments/:orderId", wrap(async (req, res) => {
  await unassign(req.params.orderId, broker);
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

  const finished = status === "DELIVERED" || status === "FAILED";
  // The status is part of the filter, so two simultaneous updates cannot both succeed
  const delivery = await Delivery.findOneAndUpdate(
    { _id: current._id, status: { $in: ALLOWED_FROM[status] } },
    {
      $set: { status, ...(failureReason ? { failureReason } : {}), ...(finished ? { completedAt: new Date() } : {}) },
      $push: { outbox: packageEvent(current, status, failureReason ? { reason: failureReason } : {}) },
    },
    { returnDocument: "after" }
  );
  if (!delivery) throw new HttpError(409, `A delivery that is ${current.status} cannot become ${status}`);
  outbox.flushSoon(delivery._id);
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
  const { orderId, clientId } = delivery;
  await Proof.updateOne({ orderId }, { $set: { clientId, type: proofType, mime, data } }, { upsert: true });
  await Delivery.updateOne({ _id: delivery._id }, {
    $set: { proofType }, $push: { outbox: packageEvent(delivery, "PROOF_SUBMITTED", { proofType }) },
  });
  outbox.flushSoon(delivery._id);
  res.status(201).json({ message: "Proof of delivery saved", proofType });
}));

app.get("/orders/:orderId/proof", wrap(async (req, res) => {
  const proof = await Proof.findOne({ orderId: req.params.orderId, clientId: String(req.query.clientId) });
  if (!proof) throw new HttpError(404, "No proof of delivery yet");
  res.json({
    type: proof.type, capturedAt: proof.updatedAt, image: `data:${proof.mime};base64,${proof.data.toString("base64")}`,
  });
}));

async function main() {
  await mongoose.connect(requireEnv("MONGO_URI"));
  await Promise.all([Driver, Delivery, Proof, Route].map((model) => model.init()));
  broker.connect();
  every(3000, `${NAME} outbox`, outbox.sweep);
  serve(finalize(app, NAME), process.env.PORT || 5003, NAME, () => broker.close());
}

main().catch((err) => {
  console.error(`[${NAME}] startup failed: ${err.message}`);
  process.exit(1);
});
