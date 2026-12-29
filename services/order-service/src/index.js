"use strict";
/** Order service: accepts orders and runs the order saga. */
const { randomUUID } = require("node:crypto");
const Joi = require("joi");
const {
  Broker, EVENTS, addEvent, createApp, createDb, createOutbox, every, finalize, isUuid, serve, wrap, requireEnv, HttpError,
} = require("@logitrack/common");
const { SCHEMA, STATUSES, ACTIVE, createStore, statusEvent } = require("./lib/store");
const { createSteps } = require("./lib/steps");
const { createSaga } = require("./lib/saga");
const { createReactions } = require("./lib/reactions");

const NAME = "order-service";
const PROCESS_QUEUE = "order.process";
const db = createDb(requireEnv("DATABASE_URL"), NAME);
const broker = new Broker(requireEnv("RABBITMQ_URL"), NAME);
const outbox = createOutbox(db, broker, NAME);
const store = createStore(db, outbox);
const saga = createSaga({ store, steps: createSteps() });

broker.consume({ queue: PROCESS_QUEUE, prefetch: 10, handler: ({ orderId }) => saga.process(orderId) });
broker.consume({
  queue: "order-service.events",
  bindings: [EVENTS.PACKAGE_STATUS, EVENTS.WAREHOUSE_RAW],
  handler: createReactions(store),
});

/** Queue an order. If that fails, the scheduler below finds the stored order and queues it. */
function enqueue(orderId) {
  broker.sendToQueue(PROCESS_QUEUE, { orderId })
    .catch((err) => console.warn(`[${NAME}] ${orderId}: queueing deferred: ${err.message}`));
}

/** Queue every order whose next attempt is due: retries, crashed workers, broker outages. */
async function scheduleDueOrders() {
  if (broker.ready) (await store.takeDue()).forEach(({ id }) => enqueue(id));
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

/** Orders are always looked up together with their owner: [order id, client id]. */
function ownedBy(req) {
  const clientId = req.query.clientId || req.body?.clientId;
  if (!clientId) throw new HttpError(400, "clientId is required");
  if (!isUuid(req.params.id)) throw new HttpError(404, "Order not found");
  return [req.params.id, String(clientId)];
}

/** Hide saga internals; expose only what the portal needs to explain a delay. */
function toView(order) {
  const view = Object.fromEntries(Object.entries(order)
    .filter(([key, value]) => value !== null && !key.startsWith("saga") && key !== "clientRequestId"));
  if (order.sagaWaitingFor && ACTIVE.includes(order.status)) {
    view.retrying = { step: order.sagaWaitingFor, attempts: order.sagaAttempts, nextAttemptAt: order.sagaNextAttemptAt };
  }
  return view;
}

const app = createApp(NAME, { health: () => ({ brokerConnected: broker.ready }) });

app.post("/orders", wrap(async (req, res) => {
  const { error, value } = createSchema.validate(req.body, { stripUnknown: true });
  if (error) throw new HttpError(400, error.details[0].message);

  const o = { id: randomUUID(), ...value };
  let order = await store.change(async (t) => {
    const created = await t.one(
      `INSERT INTO orders (id, client_id, client_request_id, pickup_address, pickup_contact, delivery_address,
                           recipient_name, recipient_phone, weight, notes, priority, saga_next_attempt_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now() + interval '10 seconds')
       ON CONFLICT (client_id, client_request_id) DO NOTHING RETURNING *`,
      [o.id, o.clientId, o.clientRequestId ?? null, o.pickupAddress, o.pickupContact, o.deliveryAddress,
        o.recipientName, o.recipientPhone, o.weight, o.notes, o.priority]);
    if (created) await addEvent(t, ...statusEvent(created, "PENDING"));
    return created;
  });
  if (order) {
    enqueue(order.id);
  } else {
    // The same submission was sent twice: answer with the order that already exists
    order = await db.one("SELECT * FROM orders WHERE client_id = $1 AND client_request_id = $2", [o.clientId, o.clientRequestId]);
  }
  res.status(202).json({ orderId: order.id, status: order.status, message: "Order accepted for processing" });
}));

app.get("/orders", wrap(async (req, res) => {
  const clientId = String(req.query.clientId || "");
  if (!clientId) throw new HttpError(400, "clientId is required");
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const status = STATUSES.includes(req.query.status) ? req.query.status : null;

  const [orders, grouped] = await Promise.all([
    db.rows(
      `SELECT * FROM orders WHERE client_id = $1 AND ($2::text IS NULL OR status = $2)
       ORDER BY created_at DESC, id LIMIT $3 OFFSET $4`, [clientId, status, limit, (page - 1) * limit]),
    db.rows("SELECT status, count(*)::int AS count FROM orders WHERE client_id = $1 GROUP BY status", [clientId]),
  ]);
  const counts = Object.fromEntries(grouped.map((g) => [g.status, g.count]));
  const total = status ? counts[status] ?? 0 : grouped.reduce((sum, g) => sum + g.count, 0);
  res.json({
    orders: orders.map(toView), total, page, pages: Math.max(1, Math.ceil(total / limit)),
    counts,
  });
}));

app.get("/orders/:id", wrap(async (req, res) => {
  const order = await db.one("SELECT * FROM orders WHERE id = $1 AND client_id = $2", ownedBy(req));
  if (!order) throw new HttpError(404, "Order not found");
  res.json(toView(order));
}));

// Start again with new external references after a failed (and compensated) order
app.post("/orders/:id/retry", wrap(async (req, res) => {
  const owner = ownedBy(req);
  const order = await store.change(async (t) => {
    const reset = await t.one(
      `UPDATE orders SET status = 'PENDING', saga_run = saga_run + 1, saga_attempts = 0, saga_waiting_for = NULL,
              saga_locked_until = to_timestamp(0), saga_next_attempt_at = now() + interval '10 seconds',
              failure_step = NULL, failure_reason = NULL, cms_order_id = NULL, wms_package_id = NULL,
              warehouse_status = NULL, updated_at = now()
       WHERE id = $1 AND client_id = $2 AND status = 'FAILED' RETURNING *`, owner);
    if (reset) await addEvent(t, ...statusEvent(reset, "PENDING"));
    return reset;
  });
  if (!order) throw new HttpError(409, "Only failed orders can be resubmitted");
  enqueue(order.id);
  res.status(202).json({ orderId: order.id, status: order.status, message: "Order resubmitted" });
}));

async function main() {
  await db.migrate(SCHEMA);
  broker.connect();
  every(2000, `${NAME} scheduler`, scheduleDueOrders);
  every(3000, `${NAME} outbox`, outbox.relay);
  serve(finalize(app, NAME), process.env.PORT || 5001, NAME, async () => {
    await broker.close();
    await db.close();
  });
}

main().catch((err) => {
  console.error(`[${NAME}] startup failed: ${err.message}`);
  process.exit(1);
});
