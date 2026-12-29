// End-to-end test against the running stack (run `npm run seed` first).
//   npm run smoke              normal flow, security checks, compensation
//   npm run smoke -- --outage  also stops the WMS, ROS and RabbitMQ containers for a moment
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { io } from "socket.io-client";
import { DEMO, DRIVER_APP, PORTAL, call, login, register } from "./client.mjs";

const cwd = fileURLToPath(new URL("..", import.meta.url));
const compose = (...args) => execFileSync("docker", ["compose", ...args], { cwd, stdio: "pipe" });
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

async function until(what, check, seconds = 40) {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
let passed = 0;
async function test(name, fn) {
  const started = Date.now();
  await fn();
  passed++;
  console.log(`  ok  ${name} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
}
const ok = ({ status, data }, expected = 200) => {
  assert.equal(status, expected, JSON.stringify(data));
  return data;
};

const client = await login(DEMO.client.email);
const driverTokens = await Promise.all(DEMO.drivers.map((d) => login(d.email)));
const listen = (base, token, origin = base) => io(base, { transports: ["websocket"], auth: { token }, rejectUnauthorized: false, extraHeaders: { origin }, reconnection: false });

const order = (extra = {}) => ({
  pickupAddress: "123 Main Street, Colombo 7", deliveryAddress: "45 Galle Road, Dehiwala",
  recipientName: "Nimal Perera", recipientPhone: "0771234567", weight: "2kg", ...extra,
});
const submit = async (extra, headers) =>
  ok(await call(PORTAL, "POST", "/portal/orders", { token: client, body: order(extra), headers }), 202).orderId;
const get = async (id) => ok(await call(PORTAL, "GET", `/portal/orders/${id}`, { token: client }));
const reach = (id, status, seconds) => until(`${id} to become ${status}`, async () => {
  const current = await get(id);
  return current.status === status && current;
}, seconds);
const history = async (id) => ok(await call(PORTAL, "GET", `/portal/orders/${id}/tracking`, { token: client })).map((e) => `${e.type}:${e.status}`);
async function findDelivery(orderId) {
  for (const token of driverTokens) {
    const found = ok(await call(DRIVER_APP, "GET", "/driver/manifest", { token })).find((d) => d.orderId === orderId);
    if (found) return { token, delivery: found };
  }
  throw new Error("The delivery went to a driver other than the two demo drivers");
}
const setStatus = (token, id, body) => call(DRIVER_APP, "PATCH", `/driver/deliveries/${id}/status`, { token, body });

let first;
await test("order passes through CMS, WMS and ROS, with live updates", async () => {
  const socket = listen(PORTAL, client);
  const live = [];
  socket.on("tracking_event", (e) => live.push(e));
  await until("socket connection", () => socket.connected);
  first = await submit();
  const planned = await reach(first, "ROUTE_PLANNED");
  assert.ok(planned.cmsOrderId && planned.wmsPackageId && planned.rosRouteId && planned.driverName && planned.deliveryLocation);
  await until("live events", () => live.some((e) => e.orderId === first && e.status === "ROUTE_PLANNED"));
  await until("warehouse staging event", async () => (await get(first)).warehouseStatus === "STAGED");
  socket.close();
});

await test("driver completes the delivery with proof, client sees it", async () => {
  const { token, delivery } = await findDelivery(first);
  const id = delivery.id;
  assert.equal((await setStatus(token, id, { status: "DELIVERED" })).status, 409, "cannot skip collection");
  ok(await setStatus(token, id, { status: "PICKED_UP" }));
  await reach(first, "OUT_FOR_DELIVERY");
  ok(await setStatus(token, id, { status: "IN_TRANSIT" }));
  const socket = listen(PORTAL, client);
  let position;
  socket.on("driver_location", (e) => { if (e.orderId === first) position = e; });
  await until("socket connection", () => socket.connected);
  ok(await call(DRIVER_APP, "POST", "/driver/location", { token, body: { lat: 6.9, lng: 79.86 } }), 202);
  await until("driver position", () => position);
  socket.close();
  assert.equal((await setStatus(token, id, { status: "DELIVERED" })).status, 409, "proof is mandatory");
  ok(await call(DRIVER_APP, "POST", `/driver/deliveries/${id}/proof`, { token, body: { proofType: "signature", image: PNG } }), 201);
  ok(await setStatus(token, id, { status: "DELIVERED" }));
  await reach(first, "DELIVERED");
  assert.equal(ok(await call(PORTAL, "GET", `/portal/orders/${first}/proof`, { token: client })).image, PNG);
  await until("LOADED in the timeline", async () => (await history(first)).includes("warehouse.status_changed:LOADED"));
  const events = await history(first);
  assert.equal(new Set(events).size, events.length, "no duplicate events");
});

await test("failed delivery needs a reason and reaches the client", async () => {
  const id = await submit();
  await reach(id, "ROUTE_PLANNED");
  const { token, delivery } = await findDelivery(id);
  ok(await setStatus(token, delivery.id, { status: "PICKED_UP" }));
  assert.equal((await setStatus(token, delivery.id, { status: "FAILED" })).status, 400);
  ok(await setStatus(token, delivery.id, { status: "FAILED", failureReason: "Recipient not available" }));
  assert.equal((await reach(id, "DELIVERY_FAILED")).failureReason, "Recipient not available");
});

await test("high-priority order alerts the driver and becomes the first stop", async () => {
  const sockets = driverTokens.map((token) => listen(DRIVER_APP, token));
  const alerts = [];
  sockets.forEach((s) => s.on("route_change", (e) => alerts.push(e)));
  await until("driver sockets", () => sockets.every((s) => s.connected));
  const id = await submit({ priority: "HIGH", deliveryAddress: "9 Beach Road, Negombo" });
  await reach(id, "ROUTE_PLANNED");
  await until("urgent alert", () => alerts.some((e) => e.orderId === id && e.kind === "HIGH_PRIORITY_DELIVERY"));
  const { token } = await findDelivery(id);
  const route = ok(await call(DRIVER_APP, "GET", "/driver/route", { token }));
  const stops = route.stops.filter((s) => s.status === "PENDING");
  const normal = stops.findIndex((s) => s.priority !== "HIGH");
  assert.ok(normal === -1 || stops.slice(normal).every((s) => s.priority !== "HIGH"));
  sockets.forEach((s) => s.close());
});

await test("refused order is compensated and can be resubmitted", async () => {
  const id = await submit({ deliveryAddress: "1 Unserviceable Island" });
  const failed = await reach(id, "FAILED");
  assert.equal(failed.failureStep, "ROS");
  await until("compensation in the timeline", async () => (await history(id)).includes("order.status_updated:COMPENSATING"));
  ok(await call(PORTAL, "POST", `/portal/orders/${id}/retry`, { token: client }), 202);
  await reach(id, "FAILED");
});

await test("repeated submission creates one order", async () => {
  const headers = { "idempotency-key": randomUUID() };
  const ids = await Promise.all([1, 2, 3].map(() => submit({}, headers)));
  assert.equal(new Set(ids).size, 1);
});

await test("access rules", async () => {
  const other = { name: "Other Client", email: "other@logitrack.example", role: "client" };
  await register(other);
  const stranger = await login(other.email);
  for (const path of [`/portal/orders/${first}`, `/portal/orders/${first}/proof`]) {
    assert.equal((await call(PORTAL, "GET", path, { token: stranger })).status, 404, path);
  }
  assert.deepEqual(ok(await call(PORTAL, "GET", `/portal/orders/${first}/tracking`, { token: stranger })), []);
  const { clientId } = JSON.parse(Buffer.from(client.split(".")[1], "base64url"));
  assert.equal(ok(await call(PORTAL, "GET", `/portal/orders?clientId=${clientId}`, { token: stranger })).total, 0);
  const owner = await findDelivery(first);
  const otherDriver = driverTokens.find((t) => t !== owner.token);
  assert.equal((await call(DRIVER_APP, "GET", `/driver/deliveries/${owner.delivery.id}`, { token: otherDriver })).status, 404);
  assert.equal((await call(PORTAL, "GET", "/portal/orders")).status, 401);
  assert.equal((await call(PORTAL, "GET", "/driver/manifest", { token: client })).status, 403);
  assert.equal((await call(PORTAL, "POST", "/auth/register", {
    body: { name: "Mallory", email: "m@logitrack.example", password: "password1", role: "driver", vehicleId: "X1", inviteCode: "guess" },
  })).status, 403);
  assert.equal((await call(PORTAL, "POST", "/portal/orders", { token: client, body: { pickupAddress: "x" } })).status, 400);
  for (const [token, origin] of [["bad-token", PORTAL], [client, "https://evil.example"]]) {
    const socket = listen(PORTAL, token, origin);
    await new Promise((resolve, reject) => {
      socket.on("connect_error", resolve);
      socket.on("connect", () => reject(new Error("socket must be refused")));
    });
    socket.close();
  }
});

await test("burst of 60 orders is accepted at once, processed and shared between drivers", async () => {
  const started = Date.now();
  const openStops = () => Promise.all(driverTokens.map(async (token) =>
    ok(await call(DRIVER_APP, "GET", "/driver/manifest", { token })).filter((d) => d.status === "PENDING").length));
  const ids = await Promise.all(Array.from({ length: 60 }, () => submit()));
  console.log(`      accepted in ${Date.now() - started} ms`);
  await until("all orders planned", async () => {
    const { orders } = ok(await call(PORTAL, "GET", "/portal/orders?limit=100", { token: client }));
    const planned = new Set(orders.filter((o) => o.status === "ROUTE_PLANNED").map((o) => o.id));
    return ids.every((id) => planned.has(id));
  });
  const [a, b] = await openStops();
  assert.ok(Math.abs(a - b) <= 12, `work must be shared between drivers, got ${a} and ${b}`);
});

if (process.argv.includes("--outage")) {
  await test("orders survive WMS and ROS outages and continue where they stopped", async () => {
    compose("stop", "-t", "2", "mock-wms", "mock-ros");
    try {
      const id = await submit();
      const waiting = await until("retry state", async () => {
        const o = await get(id);
        return o.retrying && o;
      });
      assert.equal(waiting.status, "CMS_CONFIRMED");
      assert.equal(waiting.retrying.step, "WMS");
      const { cmsOrderId } = waiting;
      compose("start", "mock-wms");
      await until("ROS to be the blocker", async () => (await get(id)).retrying?.step === "ROS");
      compose("start", "mock-ros");
      assert.equal((await reach(id, "ROUTE_PLANNED", 60)).cmsOrderId, cmsOrderId, "the CMS step was not repeated");
    } finally {
      compose("start", "mock-wms", "mock-ros");
    }
  });

  await test("orders are accepted while the message broker is down", async () => {
    compose("stop", "-t", "5", "rabbitmq");
    let id;
    try {
      id = await submit();
      assert.equal((await get(id)).status, "PENDING");
    } finally {
      compose("start", "rabbitmq");
    }
    await reach(id, "ROUTE_PLANNED", 90);
    await until("complete timeline", async () => (await history(id)).includes("order.status_updated:PENDING"));
  });
}

console.log(`\n${passed} end-to-end checks passed`);
process.exit(0);
