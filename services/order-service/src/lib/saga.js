"use strict";
/**
 * Order saga (orchestration style).
 *
 *   PENDING -> CMS_CONFIRMED -> WMS_RECEIVED -> ROUTE_PLANNED
 *
 * - Progress is stored after every step, so a crash resumes at the same step.
 * - Temporary failures (partner down, timeout) are retried with back-off.
 * - Refused requests, or too many attempts, trigger compensation:
 *   COMPENSATING -> FAILED, after which the client may resubmit the order.
 * - A lease ensures that only one instance works on an order at a time.
 */
const { randomUUID } = require("node:crypto");
const { EVENTS, outboxEntry, intEnv } = require("@logitrack/common");
const { Order, ACTIVE } = require("../models/Order");

const LEASE_MS = 60_000;
const PARTNER_NAMES = { CMS: "client management system", WMS: "warehouse system", ROS: "route planning" };

const fromNow = (ms) => new Date(Date.now() + ms);

/** A 4xx answer means "will never work"; anything else is worth another try. */
function isPermanent(err) {
  const status = err.response?.status;
  return status >= 400 && status < 500 && ![408, 409, 425, 429].includes(status);
}

function backoffMs(attempts, base = intEnv("SAGA_RETRY_BASE_MS", 5000), max = intEnv("SAGA_RETRY_MAX_MS", 60000)) {
  return Math.min(max, base * 2 ** (attempts - 1));
}

const statusEvent = (order, status, extra = {}) =>
  outboxEntry(EVENTS.ORDER_STATUS, { orderId: String(order._id), clientId: order.clientId, status, ...extra });

function createSaga({ steps, outbox, maxAttempts = intEnv("SAGA_MAX_ATTEMPTS", 30) }) {
  const claim = (orderId) =>
    Order.findOneAndUpdate(
      { _id: orderId, status: { $in: ACTIVE }, "saga.lockedUntil": { $lt: new Date() } },
      { $set: { "saga.lockToken": randomUUID(), "saga.lockedUntil": fromNow(LEASE_MS), "saga.nextAttemptAt": fromNow(LEASE_MS) } },
      { returnDocument: "after" }
    );

  /** Save progress, but only while we still hold the lease. Returns null if it was lost. */
  async function save(order, set, event) {
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, status: order.status, "saga.lockToken": order.saga.lockToken },
      { $set: set, ...(event ? { $push: { outbox: event } } : {}) },
      { returnDocument: "after" }
    );
    if (updated && event) outbox.flushSoon(order._id);
    return updated;
  }

  const moveTo = (order, status, { set = {}, eventExtra = {} } = {}) => {
    const active = ACTIVE.includes(status);
    return save(order, {
      ...set, status,
      "saga.attempts": 0, "saga.waitingFor": null,
      "saga.nextAttemptAt": active ? fromNow(LEASE_MS) : null,
      "saga.lockedUntil": active ? fromNow(LEASE_MS) : new Date(0),
    }, statusEvent(order, status, eventExtra));
  };

  function retryLater(order, waitingFor) {
    const attempts = order.saga.attempts + 1;
    const delay = backoffMs(attempts);
    console.warn(`[order-service] ${order._id}: waiting for ${waitingFor}, attempt ${attempts}, retry in ${delay} ms`);
    // Tell the client once per outage rather than on every attempt
    const event = attempts === 1 && order.status !== "COMPENSATING"
      ? statusEvent(order, "RETRY_SCHEDULED", { step: waitingFor }) : null;
    return save(order, {
      "saga.attempts": attempts, "saga.waitingFor": waitingFor,
      "saga.nextAttemptAt": fromNow(delay), "saga.lockedUntil": new Date(0),
    }, event);
  }

  async function process(orderId) {
    let order = await claim(orderId);
    while (order && ACTIVE.includes(order.status)) {
      if (order.status === "COMPENSATING") {
        try {
          await steps.compensate(order);
        } catch (err) {
          console.error(`[order-service] ${order._id}: compensation failed: ${err.message}`);
          return void (await retryLater(order, "compensation"));
        }
        order = await moveTo(order, "FAILED", { eventExtra: { reason: order.failureReason } });
        continue;
      }

      const step = steps.forward[order.status];
      try {
        const result = await step.run(order);
        order = await moveTo(order, step.next, { set: result });
      } catch (err) {
        const permanent = isPermanent(err);
        if (!permanent && order.saga.attempts + 1 < maxAttempts) return void (await retryLater(order, step.name));
        const reason = permanent
          ? err.response.data?.error || "The request was refused"
          : `The ${PARTNER_NAMES[step.name]} did not become available in time`;
        console.error(`[order-service] ${order._id}: ${step.name} failed, compensating: ${reason}`);
        order = await moveTo(order, "COMPENSATING", {
          set: { failureStep: step.name, failureReason: reason }, eventExtra: { step: step.name, reason },
        });
      }
    }
  }

  return { process };
}

module.exports = { createSaga, isPermanent, backoffMs, statusEvent, fromNow };
