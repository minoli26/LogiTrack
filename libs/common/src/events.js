"use strict";
const { randomUUID } = require("node:crypto");

const EXCHANGE = "logitrack.events";

/** Routing keys published on the topic exchange. */
const EVENTS = {
  ORDER_STATUS: "order.status_updated",
  PACKAGE_STATUS: "package.status_changed",
  WAREHOUSE_RAW: "wms.package_event",
  WAREHOUSE_STATUS: "warehouse.status_changed",
  ROUTE_CHANGED: "route.changed",
  DRIVER_LOCATION: "driver.location_updated",
};

const DESCRIPTIONS = {
  [EVENTS.ORDER_STATUS]: {
    PENDING: "Order received and queued for processing",
    CMS_CONFIRMED: "Order confirmed by the client management system",
    WMS_RECEIVED: "Package registered at the warehouse",
    ROUTE_PLANNED: "Route optimised and driver assigned",
    OUT_FOR_DELIVERY: "Package is out for delivery",
    DELIVERED: "Order completed",
    DELIVERY_FAILED: "Delivery attempt was unsuccessful",
    RETRY_SCHEDULED: "A partner system is unavailable - the order is safe and will be retried",
    COMPENSATING: "Processing could not be completed - reversing earlier steps",
    FAILED: "Order could not be processed",
  },
  [EVENTS.PACKAGE_STATUS]: {
    PICKED_UP: "Driver collected the package",
    IN_TRANSIT: "Driver is on the way",
    DELIVERED: "Package handed over to the recipient",
    FAILED: "Driver could not deliver the package",
    PROOF_SUBMITTED: "Proof of delivery captured",
  },
  [EVENTS.WAREHOUSE_STATUS]: {
    STAGED: "Package staged for loading at the warehouse",
    LOADED: "Package loaded onto the vehicle",
  },
};

/** Build an event envelope. The eventId lets consumers discard duplicates. */
function buildEvent(routingKey, payload) {
  return {
    eventId: payload.eventId || randomUUID(),
    type: routingKey,
    ts: new Date().toISOString(),
    description: DESCRIPTIONS[routingKey]?.[payload.status],
    ...payload,
  };
}

module.exports = { EXCHANGE, EVENTS, buildEvent };
