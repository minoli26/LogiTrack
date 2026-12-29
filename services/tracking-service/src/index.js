"use strict";
/** Tracking service: the read side. Builds the delivery timeline from events. */
const mongoose = require("mongoose");
const { Broker, EVENTS, createApp, finalize, serve, wrap, requireEnv } = require("@logitrack/common");
const TrackingEvent = require("./models/TrackingEvent");

const NAME = "tracking-service";
const broker = new Broker(requireEnv("RABBITMQ_URL"), NAME);

broker.consume({
  queue: "tracking-service.events",
  bindings: [EVENTS.ORDER_STATUS, EVENTS.PACKAGE_STATUS, EVENTS.WAREHOUSE_STATUS],
  prefetch: 50,
  handler: async ({ eventId, orderId, clientId, type, status, description, reason, ts }) => {
    await TrackingEvent.updateOne(
      { eventId }, { $setOnInsert: { orderId, clientId, type, status, description, reason, ts } }, { upsert: true });
  },
});

const app = createApp(NAME, { health: () => ({ brokerConnected: broker.ready }) });

app.get("/tracking/:orderId", wrap(async (req, res) => {
  res.json(await TrackingEvent.find({ orderId: req.params.orderId, clientId: String(req.query.clientId) })
    .select("-_id -clientId").sort({ ts: 1 }));
}));

async function main() {
  await mongoose.connect(requireEnv("MONGO_URI"));
  await TrackingEvent.init();
  broker.connect();
  serve(finalize(app, NAME), process.env.PORT || 5004, NAME, () => broker.close());
}

main().catch((err) => {
  console.error(`[${NAME}] startup failed: ${err.message}`);
  process.exit(1);
});
