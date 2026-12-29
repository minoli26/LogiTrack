"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createSaga, isPermanent, backoffMs } = require("../src/lib/saga");
const { parsePackageId } = require("../src/lib/steps");

/** Run the saga against one in-memory order instead of PostgreSQL. */
function harness(forward, compensate = async () => {}, initial = {}) {
  const order = { id: "0b8c1f6e-53a4-4a53-9d5e-0f3f4d2a7c11", clientId: "CLI-1", status: "PENDING",
    sagaRun: 1, sagaAttempts: 0, sagaLockedUntil: new Date(0), ...initial };
  const events = [];
  const store = {
    claim: async (_id, sagaLockToken, until) => {
      if (order.sagaLockedUntil >= new Date()) return null;
      return { ...Object.assign(order, { sagaLockToken, sagaLockedUntil: until, sagaNextAttemptAt: until }) };
    },
    save: async (held, set, event) => {
      if (held.status !== order.status || held.sagaLockToken !== order.sagaLockToken) return null;
      if (event) events.push(event[1].status);
      return { ...Object.assign(order, set) };
    },
  };
  const steps = { compensate, forward: {
    PENDING: { name: "CMS", next: "CMS_CONFIRMED", run: async () => ({}) },
    CMS_CONFIRMED: { name: "WMS", next: "WMS_RECEIVED", run: async () => ({}) },
    WMS_RECEIVED: { name: "ROS", next: "ROUTE_PLANNED", run: async () => ({}) },
  } };
  for (const [status, run] of Object.entries(forward)) steps.forward[status].run = run;
  const saga = createSaga({ store, steps, maxAttempts: 3 });
  return { order, events, run: () => saga.process(order.id) };
}
const refused = () => { throw Object.assign(new Error("no"), { response: { status: 422, data: { error: "bad address" } } }); };
const down = () => { throw new Error("ECONNREFUSED"); };

test("a healthy order passes through every step", async () => {
  const h = harness({});
  await h.run();
  assert.deepEqual(h.events, ["CMS_CONFIRMED", "WMS_RECEIVED", "ROUTE_PLANNED"]);
  assert.equal(h.order.sagaNextAttemptAt, null);
});

test("an outage keeps the order and resumes at the same step", async () => {
  let up = false;
  let cmsCalls = 0;
  const h = harness({ PENDING: async () => { cmsCalls++; return {}; }, CMS_CONFIRMED: async () => (up ? {} : down()) });
  await h.run();
  assert.equal(h.order.status, "CMS_CONFIRMED");
  assert.equal(h.order.sagaWaitingFor, "WMS");
  assert.ok(h.order.sagaNextAttemptAt > new Date());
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
    { sagaLockedUntil: new Date(Date.now() + 60000) });
  await h.run();
  assert.equal(h.order.status, "PENDING");
});

test("helpers", () => {
  assert.equal(isPermanent({ response: { status: 422 } }), true);
  assert.equal(isPermanent({ response: { status: 429 } }), false);
  assert.equal(isPermanent({ response: { status: 503 } }), false);
  assert.equal(isPermanent(new Error("timeout")), false);
  assert.deepEqual([1, 2, 3, 9].map((n) => backoffMs(n, 5000, 60000)), [5000, 10000, 20000, 60000]);
  assert.deepEqual(parsePackageId("PKG-0B8C1F6E-53A4-4A53-9D5E-0F3F4D2A7C11-R2"), { orderId: "0b8c1f6e-53a4-4a53-9d5e-0f3f4d2a7c11", run: 2 });
  assert.equal(parsePackageId("PKG-1"), null);
});
