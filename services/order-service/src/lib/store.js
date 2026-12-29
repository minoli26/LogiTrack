"use strict";
/** Persistence of orders and their saga state. */
const { OUTBOX_SCHEMA, EVENTS, addEvent, assignments } = require("@logitrack/common");

const STATUSES = [
  "PENDING", "CMS_CONFIRMED", "WMS_RECEIVED", "ROUTE_PLANNED", "OUT_FOR_DELIVERY",
  "DELIVERED", "DELIVERY_FAILED", "COMPENSATING", "FAILED",
];
/** Statuses in which the saga still has work to do. */
const ACTIVE = ["PENDING", "CMS_CONFIRMED", "WMS_RECEIVED", "COMPENSATING"];

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS orders (
    id                uuid PRIMARY KEY,
    client_id         text NOT NULL,
    client_request_id text,                          -- idempotency key supplied by the portal
    pickup_address    text NOT NULL,
    pickup_contact    text NOT NULL DEFAULT '',
    delivery_address  text NOT NULL,
    recipient_name    text NOT NULL,
    recipient_phone   text NOT NULL,
    weight            text NOT NULL,
    notes             text NOT NULL DEFAULT '',
    priority          text NOT NULL DEFAULT 'NORMAL' CHECK (priority IN ('NORMAL', 'HIGH')),
    status            text NOT NULL DEFAULT 'PENDING' CHECK (status IN (${STATUSES.map((s) => `'${s}'`)})),
    warehouse_status  text,
    -- references returned by the integrated systems
    cms_order_id      text,
    wms_package_id    text,
    ros_route_id      text,
    driver_name       text,
    vehicle_id        text,
    eta_minutes       integer,
    delivery_location jsonb,
    failure_step      text,
    failure_reason    text,
    -- durable saga state: enough to continue after any crash
    saga_run             integer NOT NULL DEFAULT 1, -- increases when a failed order is resubmitted
    saga_attempts        integer NOT NULL DEFAULT 0,
    saga_waiting_for     text,
    saga_next_attempt_at timestamptz,
    saga_locked_until    timestamptz NOT NULL DEFAULT to_timestamp(0),
    saga_lock_token      uuid,
    created_at        timestamptz NOT NULL DEFAULT now(),
    updated_at        timestamptz NOT NULL DEFAULT now(),
    UNIQUE (client_id, client_request_id)
  );
  CREATE INDEX IF NOT EXISTS orders_by_client ON orders (client_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS orders_due ON orders (saga_next_attempt_at) WHERE saga_next_attempt_at IS NOT NULL;
  ${OUTBOX_SCHEMA}`;

const statusEvent = (order, status, extra = {}) =>
  [EVENTS.ORDER_STATUS, { orderId: order.id, clientId: order.clientId, status, ...extra }];

function createStore(db, outbox) {
  /** Run a transaction, then publish the events it produced. */
  async function change(fn) {
    const result = await db.tx(fn);
    if (result) outbox.flushSoon();
    return result;
  }

  return {
    change,

    /** Take the lease on an order that needs work, or return null. */
    claim: (id, token, until) => db.one(
      `UPDATE orders SET saga_lock_token = $2, saga_locked_until = $3, saga_next_attempt_at = $3, updated_at = now()
       WHERE id = $1 AND status = ANY($4) AND saga_locked_until < now() RETURNING *`,
      [id, token, until, ACTIVE]),

    /** Save progress and its event, but only while the lease is still ours. */
    save: (order, set, event) => change(async (t) => {
      const params = [order.id, order.status, order.sagaLockToken];
      const updated = await t.one(
        `UPDATE orders SET ${assignments(set, params)}, updated_at = now()
         WHERE id = $1 AND status = $2 AND saga_lock_token = $3 RETURNING *`, params);
      if (updated && event) await addEvent(t, ...event);
      return updated;
    }),

    /** Reserve orders whose next attempt is due so that only one instance queues them. */
    takeDue: () => db.rows(
      `UPDATE orders SET saga_next_attempt_at = now() + interval '60 seconds'
       WHERE id IN (SELECT id FROM orders WHERE saga_next_attempt_at <= now() AND status = ANY($1)
                    ORDER BY saga_next_attempt_at LIMIT 200 FOR UPDATE SKIP LOCKED)
       RETURNING id`, [ACTIVE]),
  };
}

module.exports = { SCHEMA, STATUSES, ACTIVE, createStore, statusEvent };
