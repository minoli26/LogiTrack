"use strict";
const express = require("express");

/** An error that is safe to report to the caller with the given HTTP status. */
class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Forward rejected promises from async route handlers to the error handler. */
const wrap = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

/** Internal service application with JSON parsing and a health endpoint. */
function createApp(name, { jsonLimit = "200kb", health = () => ({}) } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: jsonLimit }));
  app.get("/health", (_req, res) => res.json({ status: "ok", service: name, ...health() }));
  return app;
}

/** Attach the 404 and error handlers. Call after all routes are registered. */
function finalize(app, name) {
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  app.use((err, _req, res, _next) => {
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(`[${name}]`, err.message);
    res.status(status).json({
      error: status === 500 ? "Internal server error" : err.message,
      ...(err.code && status !== 500 ? { code: err.code } : {}),
    });
  });
  return app;
}

/** Listen, and close cleanly when the container is stopped. */
function serve(server, port, name, onShutdown = async () => {}) {
  const listener = server.listen(port, () => console.log(`[${name}] listening on port ${port}`));
  const stop = async () => {
    console.log(`[${name}] shutting down`);
    setTimeout(() => process.exit(0), 8000).unref();
    listener.close();
    await onShutdown().catch(() => {});
    process.exit(0);
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  return listener;
}

module.exports = { HttpError, wrap, createApp, finalize, serve };
