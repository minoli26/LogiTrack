"use strict";
/** Order service: accepts orders and runs the order saga. */
const mongoose = require("mongoose");
const Joi = require("joi");
const {
  Broker, EVENTS, createApp, createOutbox, every, finalize, serve, wrap, requireEnv, HttpError,
} = require("@logitrack/common");
const { Order, STATUSES, ACTIVE } = require("./models/Order");
const { createSteps } = require("./lib/steps");
const { createSaga, statusEvent, fromNow } = require("./lib/saga");
const { createReactions } = require("./lib/reactions");

const NAME = "order-service";
const PROCESS_QUEUE = "order.process";
const broker = new Broker(requireEnv("RABBITMQ_URL"), NAME);
const outbox = createOutbox(Order, broker, NAME);
const saga = createSaga({ steps: createSteps(), outbox });

broker.consume({ queue: PROCESS_QUEUE, prefetch: 10, handler: ({ orderId }) => saga.process(orderId) });
broker.consume({
  queue: "order-service.events",
  bindings: [EVENTS.PACKAGE_STATUS, EVENTS.WAREHOUSE_RAW],
  handler: createReactions(outbox),
});

/** Queue an order. If that fails, the scheduler below finds the stored order and queues it. */
function enqueue(orderId) {
  broker.sendToQueue(PROCESS_QUEUE, { orderId: String(orderId) })
    .catch((err) => console.warn(`[${NAME}] ${orderId}: queueing deferred: ${err.message}`));
}

/** Queue every order whose next attempt is due: retries, crashed workers, broker outages. */
async function scheduleDueOrders() {
  for (let i = 0; i < 500 && broker.ready; i++) {
    const order = await Order.findOneAndUpdate(
      { status: { $in: ACTIVE }, "saga.nextAttemptAt": { $lte: new Date() } },
      { $set: { "saga.nextAttemptAt": fromNow(60_000) } },
      { sort: { "saga.nextAttemptAt": 1 } }
    );
    if (!order) return;
    await broker.sendToQueue(PROCESS_QUEUE, { orderId: String(order._id) });
  }
}

const createSchema = Joi.object({
  clientId: Joi.string().required(),
  clientRequestId: Joi.string().max(100),
  pickupAddress: Joi.string().trim().min(5).max(300).required(),
  pickupContact: Joi.string().trim().max(20).allow("").default(""),
  deliveryAddress: Joi.string().trim().min(5).max(300).required(),
  recipientName: Joi.string().trim().min(2).max(100).required(),
  recipientPhone: Joi.string().trim().min(7).max(20).required(),
  weight: Joi.string().trim().max(20).default("1kg"),
  notes: Joi.string().trim().max(500).allow("").default(""),
  priority: Joi.string().valid("NORMAL", "HIGH").default("NORMAL"),
});

/** Orders are always looked up together with their owner. */
function ownedBy(req) {
  const clientId = req.query.clientId || req.body?.clientId;
  if (!clientId) throw new HttpError(400, "clientId is required");
  if (!mongoose.isValidObjectId(req.params.id)) throw new HttpError(404, "Order not found");
  return { _id: req.params.id, clientId: String(clientId) };
}

/** Hide saga internals; expose only what the portal needs to explain a delay. */
function toView(order) {
  const { saga: state, outbox: _outbox, clientRequestId: _key, __v, ...view } = order.toObject();
  if (state?.waitingFor && ACTIVE.includes(order.status)) {
    view.retrying = { step: state.waitingFor, attempts: state.attempts, nextAttemptAt: state.nextAttemptAt };
  }
  return view;
}

const app = createApp(NAME, { health: () => ({ brokerConnected: broker.ready }) });

app.post("/orders", wrap(async (req, res) => {
  const { error, value } = createSchema.validate(req.body, { stripUnknown: true });
  if (error) throw new HttpError(400, error.details[0].message);

  const _id = new mongoose.Types.ObjectId();
  let order;
  try {
    order = await Order.create({
      _id, ...value,
      saga: { nextAttemptAt: fromNow(10_000) },
      outbox: [statusEvent({ _id, clientId: value.clientId }, "PENDING")],
    });
    enqueue(_id);
    outbox.flushSoon(_id);
  } catch (err) {
    if (err.code !== 11000) throw err;
    // The same submission was sent twice: answer with the order that already exists
    order = await Order.findOne({ clientId: value.clientId, clientRequestId: value.clientRequestId });
  }
  res.status(202).json({ orderId: order._id, status: order.status, message: "Order accepted for processing" });
}));

app.get("/orders", wrap(async (req, res) => {
  const clientId = String(req.query.clientId || "");
  if (!clientId) throw new HttpError(400, "clientId is required");
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const filter = { clientId };
  if (STATUSES.includes(req.query.status)) filter.status = req.query.status;

  const [orders, total, grouped] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
    Order.countDocuments(filter),
    Order.aggregate([{ $match: { clientId } }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
  ]);
  res.json({
    orders: orders.map(toView), total, page, pages: Math.max(1, Math.ceil(total / limit)),
    counts: Object.fromEntries(grouped.map((g) => [g._id, g.count])),
  });
}));

app.get("/orders/:id", wrap(async (req, res) => {
  const order = await Order.findOne(ownedBy(req));
  if (!order) throw new HttpError(404, "Order not found");
  res.json(toView(order));
}));

// Start again with new external references after a failed (and compensated) order
app.post("/orders/:id/retry", wrap(async (req, res) => {
  const owner = ownedBy(req);
  const order = await Order.findOneAndUpdate(
    { ...owner, status: "FAILED" },
    {
      $set: { status: "PENDING", "saga.attempts": 0, "saga.nextAttemptAt": fromNow(10_000), "saga.lockedUntil": new Date(0) },
      $inc: { "saga.run": 1 },
      $unset: { failureStep: "", failureReason: "", cmsOrderId: "", wmsPackageId: "", warehouseStatus: "" },
      $push: { outbox: statusEvent(owner, "PENDING") },
    },
    { returnDocument: "after" }
  );
  if (!order) throw new HttpError(409, "Only failed orders can be resubmitted");
  enqueue(order._id);
  outbox.flushSoon(order._id);
  res.status(202).json({ orderId: order._id, status: order.status, message: "Order resubmitted" });
}));

async function main() {
  await mongoose.connect(requireEnv("MONGO_URI"));
  await Order.init();
  broker.connect();
  every(2000, `${NAME} scheduler`, scheduleDueOrders);
  every(3000, `${NAME} outbox`, outbox.sweep);
  serve(finalize(app, NAME), process.env.PORT || 5001, NAME, () => broker.close());
}

main().catch((err) => {
  console.error(`[${NAME}] startup failed: ${err.message}`);
  process.exit(1);
});
