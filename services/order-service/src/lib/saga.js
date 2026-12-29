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
const { intEnv } = require("@logitrack/common");
const { ACTIVE, statusEvent } = require("./store");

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

const EXPIRED = new Date(0);

function createSaga({ store, steps, maxAttempts = intEnv("SAGA_MAX_ATTEMPTS", 30) }) {
  const moveTo = (order, status, { set = {}, eventExtra = {} } = {}) => {
    const active = ACTIVE.includes(status);
    return store.save(order, {
      ...set, status, sagaAttempts: 0, sagaWaitingFor: null,
      sagaNextAttemptAt: active ? fromNow(LEASE_MS) : null,
      sagaLockedUntil: active ? fromNow(LEASE_MS) : EXPIRED,
    }, statusEvent(order, status, eventExtra));
  };

  function retryLater(order, waitingFor) {
    const attempts = order.sagaAttempts + 1;
    const delay = backoffMs(attempts);
    console.warn(`[order-service] ${order.id}: waiting for ${waitingFor}, attempt ${attempts}, retry in ${delay} ms`);
    // Tell the client once per outage rather than on every attempt
    const event = attempts === 1 && order.status !== "COMPENSATING"
      ? statusEvent(order, "RETRY_SCHEDULED", { step: waitingFor }) : null;
    return store.save(order, {
      sagaAttempts: attempts, sagaWaitingFor: waitingFor, sagaNextAttemptAt: fromNow(delay), sagaLockedUntil: EXPIRED,
    }, event);
  }

  async function process(orderId) {
    let order = await store.claim(orderId, randomUUID(), fromNow(LEASE_MS));
    while (order && ACTIVE.includes(order.status)) {
      if (order.status === "COMPENSATING") {
        try {
          await steps.compensate(order);
        } catch (err) {
          console.error(`[order-service] ${order.id}: compensation failed: ${err.message}`);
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
        if (!permanent && order.sagaAttempts + 1 < maxAttempts) return void (await retryLater(order, step.name));
        const reason = permanent
          ? err.response.data?.error || "The request was refused"
          : `The ${PARTNER_NAMES[step.name]} did not become available in time`;
        console.error(`[order-service] ${order.id}: ${step.name} failed, compensating: ${reason}`);
        order = await moveTo(order, "COMPENSATING", {
          set: { failureStep: step.name, failureReason: reason }, eventExtra: { step: step.name, reason },
        });
      }
    }
  }

  return { process };
}

module.exports = { createSaga, isPermanent, backoffMs, fromNow };
