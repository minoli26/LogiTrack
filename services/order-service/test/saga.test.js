"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { Order } = require("../src/models/Order");
const { createSaga, isPermanent, backoffMs } = require("../src/lib/saga");
const { parsePackageId } = require("../src/lib/steps");

/** Run the saga against one in-memory order instead of MongoDB. */
function harness(forward, compensate = async () => {}, options = {}) {
  const order = { _id: "65f000000000000000000001", clientId: "CLI-1", status: options.status || "PENDING",
    saga: { run: 1, attempts: 0, lockedUntil: new Date(0), ...options.saga } };
  const events = [];
  Order.findOneAndUpdate = async (query, update) => {
    const wanted = query.status?.$in ?? [query.status];
    if (!wanted.includes(order.status)) return null;
    if (query["saga.lockedUntil"] && !(order.saga.lockedUntil < query["saga.lockedUntil"].$lt)) return null;
    if (query["saga.lockToken"] && query["saga.lockToken"] !== order.saga.lockToken) return null;
    for (const [key, value] of Object.entries(update.$set)) {
      key.startsWith("saga.") ? (order.saga[key.slice(5)] = value) : (order[key] = value);
    }
    if (update.$push) events.push(update.$push.outbox.payload.status);
    return structuredClone(order);
  };
  const steps = { compensate, forward: {
    PENDING: { name: "CMS", next: "CMS_CONFIRMED", run: async () => ({}) },
    CMS_CONFIRMED: { name: "WMS", next: "WMS_RECEIVED", run: async () => ({}) },
    WMS_RECEIVED: { name: "ROS", next: "ROUTE_PLANNED", run: async () => ({}) },
  } };
  for (const [status, run] of Object.entries(forward)) steps.forward[status].run = run;
  const saga = createSaga({ steps, outbox: { flushSoon() {} }, maxAttempts: 3 });
  return { order, events, run: () => saga.process(order._id) };
}
const refused = () => { throw Object.assign(new Error("no"), { response: { status: 422, data: { error: "bad address" } } }); };
const down = () => { throw new Error("ECONNREFUSED"); };

test("a healthy order passes through every step", async () => {
  const h = harness({});
  await h.run();
  assert.deepEqual(h.events, ["CMS_CONFIRMED", "WMS_RECEIVED", "ROUTE_PLANNED"]);
  assert.equal(h.order.saga.nextAttemptAt, null);
});

test("an outage keeps the order and resumes at the same step", async () => {
  let up = false;
  let cmsCalls = 0;
  const h = harness({ PENDING: async () => { cmsCalls++; return {}; }, CMS_CONFIRMED: async () => (up ? {} : down()) });
  await h.run();
  assert.equal(h.order.status, "CMS_CONFIRMED");
  assert.equal(h.order.saga.waitingFor, "WMS");
  assert.ok(h.order.saga.nextAttemptAt > new Date());
  up = true;
  await h.run();
  assert.equal(h.order.status, "ROUTE_PLANNED");
  assert.equal(cmsCalls, 1, "completed steps must not be repeated");
});

test("a refused request is compensated at once", async () => {
  let undone = 0;
  const h = harness({ WMS_RECEIVED: refused }, async () => { undone++; });
  await h.run();
  assert.equal(h.order.status, "FAILED");
  assert.equal(h.order.failureReason, "bad address");
  assert.deepEqual([undone, h.events.slice(-2)], [1, ["COMPENSATING", "FAILED"]]);
});

test("compensation starts when attempts run out, and is itself retried", async () => {
  let compensationUp = false;
  const h = harness({ PENDING: down }, async () => { if (!compensationUp) down(); });
  await h.run(); await h.run(); await h.run();
  assert.equal(h.order.status, "COMPENSATING");
  compensationUp = true;
  await h.run();
  assert.equal(h.order.status, "FAILED");
});

test("an order leased by another worker is left alone", async () => {
  const h = harness({ PENDING: () => assert.fail("must not run") }, undefined,
    { saga: { lockedUntil: new Date(Date.now() + 60000) } });
  await h.run();
  assert.equal(h.order.status, "PENDING");
});

test("helpers", () => {
  assert.equal(isPermanent({ response: { status: 422 } }), true);
  assert.equal(isPermanent({ response: { status: 429 } }), false);
  assert.equal(isPermanent({ response: { status: 503 } }), false);
  assert.equal(isPermanent(new Error("timeout")), false);
  assert.deepEqual([1, 2, 3, 9].map((n) => backoffMs(n, 5000, 60000)), [5000, 10000, 20000, 60000]);
  assert.deepEqual(parsePackageId("PKG-65F000000000000000000001-R2"), { orderId: "65f000000000000000000001", run: 2 });
  assert.equal(parsePackageId("PKG-1"), null);
});
