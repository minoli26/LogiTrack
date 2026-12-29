"use strict";
/** Tracking service: the read side. Builds the delivery timeline from events. */
const { Broker, EVENTS, createApp, createDb, finalize, serve, wrap, requireEnv } = require("@logitrack/common");

const NAME = "tracking-service";
const SCHEMA = `
  CREATE TABLE IF NOT EXISTS tracking_events (
    event_id    text PRIMARY KEY,          -- makes redelivered messages harmless
    order_id    text NOT NULL,
    client_id   text NOT NULL,
    type        text NOT NULL,
    status      text,
    description text,
    reason      text,
    ts          timestamptz NOT NULL
  );
  CREATE INDEX IF NOT EXISTS tracking_by_order ON tracking_events (order_id, client_id, ts);`;

const db = createDb(requireEnv("DATABASE_URL"), NAME);
const broker = new Broker(requireEnv("RABBITMQ_URL"), NAME);

broker.consume({
  queue: "tracking-service.events",
  bindings: [EVENTS.ORDER_STATUS, EVENTS.PACKAGE_STATUS, EVENTS.WAREHOUSE_STATUS],
  prefetch: 50,
  handler: async ({ eventId, orderId, clientId, type, status, description, reason, ts }) => {
    await db.rows(
      `INSERT INTO tracking_events (event_id, order_id, client_id, type, status, description, reason, ts)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT DO NOTHING`,
      [eventId, orderId, clientId, type, status, description, reason, ts]);
  },
});

const app = createApp(NAME, { health: () => ({ brokerConnected: broker.ready }) });

app.get("/tracking/:orderId", wrap(async (req, res) => {
  res.json(await db.rows(
    `SELECT event_id, order_id, type, status, description, reason, ts FROM tracking_events
     WHERE order_id = $1 AND client_id = $2 ORDER BY ts`, [req.params.orderId, String(req.query.clientId)]));
}));

async function main() {
  await db.migrate(SCHEMA);
  broker.connect();
  serve(finalize(app, NAME), process.env.PORT || 5004, NAME, async () => {
    await broker.close();
    await db.close();
  });
}

main().catch((err) => {
  console.error(`[${NAME}] startup failed: ${err.message}`);
  process.exit(1);
});
