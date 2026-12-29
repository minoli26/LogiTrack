"use strict";
/** Keeps orders in step with what drivers and the warehouse report. */
const { EVENTS, outboxEntry } = require("@logitrack/common");
const { Order } = require("../models/Order");
const { statusEvent } = require("./saga");
const { parsePackageId } = require("./steps");

const FINAL = ["DELIVERED", "DELIVERY_FAILED"];
const PACKAGE_TO_ORDER = {
  PICKED_UP: "OUT_FOR_DELIVERY",
  IN_TRANSIT: "OUT_FOR_DELIVERY",
  DELIVERED: "DELIVERED",
  FAILED: "DELIVERY_FAILED",
};

function createReactions(outbox) {
  async function onPackageEvent(event) {
    const status = PACKAGE_TO_ORDER[event.status];
    if (!status) return;
    const extra = event.reason ? { reason: event.reason } : {};
    // "nin" also makes a repeated or late event a no-op
    const order = await Order.findOneAndUpdate(
      { _id: event.orderId, status: { $nin: [status, ...FINAL] } },
      {
        $set: { status, "saga.nextAttemptAt": null, ...(event.reason ? { failureReason: event.reason } : {}) },
        $push: { outbox: statusEvent({ _id: event.orderId, clientId: event.clientId }, status, extra) },
      }
    );
    if (order) outbox.flushSoon(order._id);
  }

  async function onWarehouseEvent({ eventId, packageId, status }) {
    const reference = parsePackageId(packageId);
    if (!reference) return;
    const order = await Order.findOne({ _id: reference.orderId, "saga.run": reference.run });
    if (!order || order.warehouseStatus === status || order.warehouseStatus === "LOADED") return;
    await Order.updateOne({ _id: order._id }, {
      $set: { warehouseStatus: status },
      $push: {
        outbox: outboxEntry(EVENTS.WAREHOUSE_STATUS, {
          eventId: `${eventId}:order`, orderId: reference.orderId, clientId: order.clientId, packageId, status,
        }),
      },
    });
    outbox.flushSoon(order._id);
  }

  return (event, routingKey) =>
    routingKey === EVENTS.PACKAGE_STATUS ? onPackageEvent(event) : onWarehouseEvent(event);
}

module.exports = { createReactions };
