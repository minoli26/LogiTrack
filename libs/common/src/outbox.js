"use strict";
const { buildEvent } = require("./events");

/**
 * Transactional outbox.
 *
 * Events are written to a table in the same transaction as the change that
 * caused them, so neither can exist without the other. A relay publishes them
 * right after the commit and also runs periodically, which covers broker
 * outages and crashes. Delivery is at-least-once: consumers skip event ids
 * they have already seen.
 */
const OUTBOX_SCHEMA = `
  CREATE TABLE IF NOT EXISTS outbox (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    routing_key text  NOT NULL,
    payload     jsonb NOT NULL
  );`;

/** Store an event as part of the transaction t. */
async function addEvent(t, routingKey, payload) {
  await t.rows("INSERT INTO outbox (routing_key, payload) VALUES ($1, $2)", [routingKey, buildEvent(routingKey, payload)]);
}

function createOutbox(db, broker, name) {
  /** Publish one batch; the rows are deleted only if the broker confirmed all of them. */
  const relayBatch = () => db.tx(async (t) => {
    const batch = await t.rows("SELECT id, routing_key, payload FROM outbox ORDER BY id LIMIT 100 FOR UPDATE SKIP LOCKED");
    if (!batch.length) return 0;
    await Promise.all(batch.map((e) => broker.publish(e.routingKey, e.payload)));
    await t.rows("DELETE FROM outbox WHERE id = ANY($1)", [batch.map((e) => e.id)]);
    return batch.length;
  });

  let running = null;
  let again = false;
  /** At most one relay per instance; a call during a run makes it look once more. */
  function relay() {
    if (running) {
      again = true;
      return running;
    }
    const run = async () => {
      do {
        again = false;
        if (!broker.ready) return;
        while ((await relayBatch()) === 100);
      } while (again);
    };
    // Cleared in a later step, never while run() is still being started
    running = run().finally(() => { running = null; });
    return running;
  }

  /** Publish without making the caller wait; the periodic run covers failures. */
  const flushSoon = () => void relay().catch((err) => console.warn(`[${name}] event publishing deferred: ${err.message}`));

  return { relay, flushSoon };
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

module.exports = { OUTBOX_SCHEMA, addEvent, createOutbox, every };
