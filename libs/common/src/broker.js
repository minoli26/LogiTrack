"use strict";
const amqp = require("amqplib");
const { EXCHANGE } = require("./events");

const DLX = "logitrack.dlx";
const DEAD_LETTERS = "logitrack.dead-letters";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * RabbitMQ client that keeps itself connected.
 *
 * - Every consumer is re-created after a reconnect.
 * - Publishing uses confirms, so a resolved promise means the broker has the message.
 * - Work queues are durable quorum queues with a dead-letter queue.
 */
class Broker {
  constructor(url, name) {
    this.url = url;
    this.name = name;
    this.consumers = [];
    this.channel = null;
    this.connection = null;
    this.closing = false;
  }

  get ready() {
    return this.channel !== null;
  }

  /** Connect in the background, retrying until it succeeds. */
  async connect() {
    while (!this.closing) {
      try {
        await this.#open();
        console.log(`[${this.name}] connected to RabbitMQ`);
        return;
      } catch (err) {
        console.warn(`[${this.name}] RabbitMQ unavailable: ${err.message}`);
        await this.connection?.close().catch(() => {});
        await sleep(3000);
      }
    }
  }

  async #open() {
    const connection = await amqp.connect(this.url, { heartbeat: 15 });
    this.connection = connection;
    connection.on("error", (err) => console.error(`[${this.name}] RabbitMQ error: ${err.message}`));

    const channel = await connection.createConfirmChannel();
    channel.on("error", (err) => {
      console.error(`[${this.name}] RabbitMQ channel error: ${err.message}`);
      connection.close().catch(() => {});
    });
    await channel.assertExchange(EXCHANGE, "topic", { durable: true });
    await channel.assertExchange(DLX, "fanout", { durable: true });
    await channel.assertQueue(DEAD_LETTERS, { durable: true, arguments: { "x-queue-type": "quorum" } });
    await channel.bindQueue(DEAD_LETTERS, DLX, "");
    for (const consumer of this.consumers) await this.#attach(connection, consumer);

    // Registered only once set-up succeeded: failures above are retried by connect().
    connection.on("close", () => {
      this.channel = null;
      if (this.closing) return;
      console.warn(`[${this.name}] RabbitMQ connection lost, reconnecting`);
      setTimeout(() => this.connect(), 1000);
    });
    this.channel = channel;
  }

  /**
   * Register a consumer.
   * @param {string}   options.queue         Queue name; omit for a private per-instance queue.
   * @param {string[]} options.bindings      Routing keys to receive from the event exchange.
   * @param {number}   options.deliveryLimit Redeliveries before a message is dead-lettered.
   * @param {number}   options.retryDelayMs  Pause before a failed message is redelivered.
   * @param {Function} options.handler       async (payload, routingKey) => void
   */
  consume({ queue, bindings = [], prefetch = 10, deliveryLimit = 10, retryDelayMs = 2000, handler }) {
    this.consumers.push({ queue, bindings, prefetch, deliveryLimit, retryDelayMs, handler });
  }

  async #attach(connection, consumer) {
    const { queue, bindings, prefetch, deliveryLimit, retryDelayMs, handler } = consumer;
    const channel = await connection.createChannel();
    channel.on("error", (err) => {
      console.error(`[${this.name}] consumer channel error: ${err.message}`);
      connection.close().catch(() => {});
    });
    await channel.prefetch(prefetch);

    const asserted = queue
      ? await channel.assertQueue(queue, {
          durable: true,
          arguments: {
            "x-queue-type": "quorum",
            "x-dead-letter-exchange": DLX,
            "x-delivery-limit": deliveryLimit,
          },
        })
      : await channel.assertQueue("", { exclusive: true, autoDelete: true });
    for (const key of bindings) await channel.bindQueue(asserted.queue, EXCHANGE, key);

    // The channel may close while a handler is running; the broker then redelivers.
    const settle = (action) => { try { action(); } catch { /* channel already closed */ } };

    await channel.consume(asserted.queue, async (msg) => {
      if (!msg) return connection.close().catch(() => {});
      let payload;
      try {
        payload = JSON.parse(msg.content.toString());
      } catch {
        console.error(`[${this.name}] malformed message dead-lettered`);
        return settle(() => channel.nack(msg, false, false));
      }
      try {
        await handler(payload, msg.fields.routingKey);
        settle(() => channel.ack(msg));
      } catch (err) {
        console.error(`[${this.name}] ${msg.fields.routingKey} handler failed: ${err.message}`);
        await sleep(retryDelayMs);
        settle(() => channel.nack(msg, false, true));
      }
    });
  }

  /** Publish an event. Resolves once the broker has confirmed it. */
  publish(routingKey, payload) {
    return this.#send(EXCHANGE, routingKey, payload);
  }

  /** Put a message directly on one queue. */
  sendToQueue(queue, payload) {
    return this.#send("", queue, payload);
  }

  #send(exchange, routingKey, payload) {
    return new Promise((resolve, reject) => {
      if (!this.channel) return reject(new Error("RabbitMQ is not connected"));
      const timer = setTimeout(() => reject(new Error("RabbitMQ confirm timed out")), 5000);
      const done = (err) => {
        clearTimeout(timer);
        err ? reject(err) : resolve();
      };
      try {
        this.channel.publish(exchange, routingKey, Buffer.from(JSON.stringify(payload)), {
          persistent: true, contentType: "application/json",
        }, done);
      } catch (err) {
        done(err);
      }
    });
  }

  async close() {
    this.closing = true;
    await this.connection?.close();
  }
}

module.exports = { Broker };
