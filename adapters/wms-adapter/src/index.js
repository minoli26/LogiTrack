"use strict";
/**
 * WMS adapter: translates between the proprietary WMS TCP protocol and the platform.
 *
 *   REST request  -> TCP command        (used by the order saga)
 *   TCP event     -> RabbitMQ event     (warehouse progress)
 *   RabbitMQ event -> TCP command       (driver pick-up means "loaded onto vehicle")
 */
const { Broker, EVENTS, buildEvent, createApp, finalize, serve, wrap, requireEnv, HttpError } = require("@logitrack/common");
const { WmsClient } = require("./wmsClient");

const NAME = "wms-adapter";
const broker = new Broker(requireEnv("RABBITMQ_URL"), NAME);

async function publishWarehouseEvent({ packageId, status }) {
  // The fixed event id lets consumers ignore the copies sent by other adapter instances
  const event = buildEvent(EVENTS.WAREHOUSE_RAW, { eventId: `wms:${packageId}:${status}`, packageId, status });
  for (;;) {
    try {
      return await broker.publish(EVENTS.WAREHOUSE_RAW, event);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

const wms = new WmsClient({
  host: requireEnv("WMS_HOST"),
  port: Number(process.env.WMS_PORT || 8003),
  token: requireEnv("WMS_TOKEN"),
  onEvent: publishWarehouseEvent,
});

broker.consume({
  queue: "wms-adapter.package-events",
  bindings: [EVENTS.PACKAGE_STATUS],
  deliveryLimit: 1000, // keep trying through a long warehouse outage
  retryDelayMs: 5000,
  handler: async (event) => {
    if (event.status === "PICKED_UP" && event.packageId) await wms.send("PACKAGE_LOADED", event.packageId);
  },
});

const app = createApp(NAME, { health: () => ({ wmsConnected: wms.ready, brokerConnected: broker.ready }) });
const respond = (res, result) => res.json({ wmsPackageId: result.packageId, status: result.status });

app.post("/wms/packages", wrap(async (req, res) => {
  const { packageId, clientId } = req.body;
  if (!packageId) throw new HttpError(400, "packageId is required");
  respond(res.status(201), await wms.send("PACKAGE_RECEIVED", packageId, clientId));
}));

app.get("/wms/packages/:packageId", wrap(async (req, res) =>
  respond(res, await wms.send("STATUS_QUERY", req.params.packageId))));

app.post("/wms/packages/:packageId/cancel", wrap(async (req, res) =>
  respond(res, await wms.send("PACKAGE_CANCELLED", req.params.packageId))));

wms.connect();
broker.connect();
serve(finalize(app, NAME), process.env.PORT || 9003, NAME, () => broker.close());
