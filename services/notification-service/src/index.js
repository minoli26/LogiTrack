"use strict";
/**
 * Notification service: pushes events to signed-in browsers over WebSocket.
 *
 * Every instance reads from its own temporary queue, so any number of
 * instances can run and each one serves the users connected to it. Nothing is
 * lost while a user is offline: the apps reload their data on reconnect.
 */
const http = require("node:http");
const jwt = require("jsonwebtoken");
const { Server } = require("socket.io");
const { Broker, EVENTS, createApp, finalize, serve, requireEnv } = require("@logitrack/common");

const NAME = "notification-service";
const JWT_SECRET = requireEnv("JWT_SECRET");
const broker = new Broker(requireEnv("RABBITMQ_URL"), NAME);

const app = createApp(NAME, { health: () => ({ brokerConnected: broker.ready }) });
const server = http.createServer(finalize(app, NAME));
const origins = (process.env.ALLOWED_ORIGINS || "").split(",").filter(Boolean);
const io = new Server(server, {
  transports: ["websocket"], // no sticky sessions needed behind a load balancer
  maxHttpBufferSize: 1e4,
  // Browsers do not apply CORS to WebSockets, so the origin is checked here
  allowRequest: (req, done) => done(null, !req.headers.origin || origins.includes(req.headers.origin)),
});

io.use((socket, next) => {
  try {
    socket.data.user = jwt.verify(socket.handshake.auth?.token, JWT_SECRET, { algorithms: ["HS256"] });
    next();
  } catch {
    next(new Error("Authentication required"));
  }
});

io.on("connection", (socket) => {
  const { role, clientId, driverId, exp } = socket.data.user;
  // The room comes from the signed token, never from anything the browser asks for
  socket.join(role === "driver" ? `driver:${driverId}` : `client:${clientId}`);
  const timer = setTimeout(() => socket.disconnect(true), Math.min(exp * 1000 - Date.now(), 2 ** 31 - 1));
  socket.on("disconnect", () => clearTimeout(timer));
});

const CLIENT_CHANNEL = {
  [EVENTS.ORDER_STATUS]: "tracking_event",
  [EVENTS.PACKAGE_STATUS]: "tracking_event",
  [EVENTS.WAREHOUSE_STATUS]: "tracking_event",
  [EVENTS.DRIVER_LOCATION]: "driver_location",
};
broker.consume({
  bindings: [...Object.keys(CLIENT_CHANNEL), EVENTS.ROUTE_CHANGED],
  prefetch: 100,
  handler: async (event, routingKey) => {
    if (routingKey === EVENTS.ROUTE_CHANGED) io.to(`driver:${event.driverId}`).emit("route_change", event);
    else io.to(`client:${event.clientId}`).emit(CLIENT_CHANNEL[routingKey], event);
  },
});

broker.connect();
serve(server, process.env.PORT || 5002, NAME, async () => {
  io.close();
  await broker.close();
});
