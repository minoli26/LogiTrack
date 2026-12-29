"use strict";
/** Keeps orders in step with what drivers and the warehouse report. */
const { EVENTS, addEvent } = require("@logitrack/common");
const { statusEvent } = require("./store");
const { parsePackageId } = require("./steps");

const PACKAGE_TO_ORDER = {
  PICKED_UP: "OUT_FOR_DELIVERY",
  IN_TRANSIT: "OUT_FOR_DELIVERY",
  DELIVERED: "DELIVERED",
  FAILED: "DELIVERY_FAILED",
};

function createReactions({ change }) {
  const onPackageEvent = (event) => change(async (t) => {
    const status = PACKAGE_TO_ORDER[event.status];
    if (!status) return null;
    // The condition also turns a repeated or late event into a no-op
    const order = await t.one(
      `UPDATE orders SET status = $2, failure_reason = $3, saga_next_attempt_at = NULL, updated_at = now()
       WHERE id = $1 AND status NOT IN ($2, 'DELIVERED', 'DELIVERY_FAILED') RETURNING *`,
      [event.orderId, status, event.reason ?? null]);
    if (order) await addEvent(t, ...statusEvent(order, status, event.reason ? { reason: event.reason } : {}));
    return order;
  });

  const onWarehouseEvent = ({ eventId, packageId, status }) => change(async (t) => {
    const reference = parsePackageId(packageId);
    if (!reference) return null;
    const order = await t.one(
      `UPDATE orders SET warehouse_status = $3, updated_at = now()
       WHERE id = $1 AND saga_run = $2 AND coalesce(warehouse_status, '') NOT IN ($3, 'LOADED') RETURNING *`,
      [reference.orderId, reference.run, status]);
    if (order) {
      await addEvent(t, EVENTS.WAREHOUSE_STATUS, {
        eventId: `${eventId}:order`, orderId: order.id, clientId: order.clientId, packageId, status,
      });
    }
    return order;
  });

  return (event, routingKey) =>
    routingKey === EVENTS.PACKAGE_STATUS ? onPackageEvent(event) : onWarehouseEvent(event);
}

module.exports = { createReactions };
