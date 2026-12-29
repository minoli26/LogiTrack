"use strict";
const { buildEvent } = require("./events");

/**
 * Transactional outbox.
 *
 * Events are stored inside the same MongoDB document as the state change that
 * caused them, so both are written atomically. They are published right after
 * the write and, should that fail, by a periodic sweep. Delivery is therefore
 * at-least-once and consumers de-duplicate on eventId.
 */
const outboxField = { type: [{ _id: false, eventId: String, routingKey: String, payload: Object }], default: [], select: false };

const outboxEntry = (routingKey, payload) => {
  const event = buildEvent(routingKey, payload);
  return { eventId: event.eventId, routingKey, payload: event };
};

function createOutbox(Model, broker, name) {
  async function flush(id) {
    const doc = await Model.findById(id).select("+outbox").lean();
    for (const entry of doc?.outbox ?? []) {
      await broker.publish(entry.routingKey, entry.payload);
      await Model.updateOne(
        { _id: id }, { $pull: { outbox: { eventId: entry.eventId } } }, { timestamps: false }
      );
    }
  }

  /** Publish now without making the caller wait; the sweep covers failures. */
  function flushSoon(id) {
    flush(id).catch((err) => console.warn(`[${name}] event publish deferred: ${err.message}`));
  }

  async function sweep() {
    if (!broker.ready) return;
    const stale = await Model.find({
      "outbox.eventId": { $exists: true },
      updatedAt: { $lt: new Date(Date.now() - 5000) },
    }).select("_id").limit(200).lean();
    for (const { _id } of stale) await flush(_id);
  }

  return { flush, flushSoon, sweep };
}

/** Run a task forever with a pause between runs, surviving errors. */
function every(ms, name, task) {
  const tick = async () => {
    try {
      await task();
    } catch (err) {
      console.error(`[${name}] background task failed: ${err.message}`);
    }
    setTimeout(tick, ms).unref();
  };
  setTimeout(tick, ms).unref();
}

module.exports = { outboxField, outboxEntry, createOutbox, every };
