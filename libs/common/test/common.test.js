"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { businessDate, buildEvent, EVENTS, createOutbox, assignments } = require("../src");

test("businessDate uses the operating time zone, not UTC", () => {
  // 20:00 UTC is already the next day in Colombo (UTC+5:30)
  assert.equal(businessDate(new Date("2026-02-27T20:00:00Z"), "Asia/Colombo"), "2026-02-28");
});

test("buildEvent adds an id, timestamp and description", () => {
  const event = buildEvent(EVENTS.PACKAGE_STATUS, { status: "DELIVERED", orderId: "1" });
  assert.ok(event.eventId && event.ts);
  assert.match(event.description, /recipient/);
  assert.equal(buildEvent(EVENTS.ORDER_STATUS, { eventId: "fixed" }).eventId, "fixed");
});

test("outbox keeps events until the broker confirms them, in order", async () => {
  let stored = [1, 2].map((id) => ({ id, routingKey: "k", payload: { n: id } }));
  const t = { rows: async (sql, params) => {
    if (sql.startsWith("SELECT")) return [...stored];
    stored = stored.filter((e) => !params[0].includes(e.id));
    return [];
  } };
  const sent = [];
  let confirm = false;
  const broker = { ready: false, publish: async (_k, p) => { if (!confirm) throw new Error("down"); sent.push(p.n); } };
  const outbox = createOutbox({ tx: (fn) => fn(t) }, broker, "test");

  await outbox.relay(); // not connected: must neither fail nor block later runs
  broker.ready = true;
  await assert.rejects(outbox.relay());
  assert.equal(stored.length, 2);
  confirm = true;
  await outbox.relay();
  assert.deepEqual([stored.length, sent], [0, [1, 2]]);
});

test("assignments builds parameters and rejects unsafe column names", () => {
  const params = ["id"];
  assert.equal(assignments({ status: "X", sagaLockedUntil: null }, params), "status = $2, saga_locked_until = $3");
  assert.deepEqual(params, ["id", "X", null]);
  assert.throws(() => assignments({ "a = 1; --": 1 }, []));
});
