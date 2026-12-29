"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { businessDate, buildEvent, EVENTS, createOutbox } = require("../src");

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

test("outbox keeps an event until the broker confirms it", async () => {
  let stored = [{ eventId: "a", routingKey: "k", payload: { n: 1 } }];
  const Model = {
    findById: () => ({ select: () => ({ lean: async () => ({ outbox: [...stored] }) }) }),
    updateOne: async (_q, u) => { stored = stored.filter((e) => e.eventId !== u.$pull.outbox.eventId); },
  };
  let up = false;
  const sent = [];
  const broker = { publish: async (_k, p) => { if (!up) throw new Error("down"); sent.push(p); } };
  const outbox = createOutbox(Model, broker, "test");

  await assert.rejects(outbox.flush("id"));
  assert.equal(stored.length, 1);
  up = true;
  await outbox.flush("id");
  assert.deepEqual([stored.length, sent.length], [0, 1]);
});
