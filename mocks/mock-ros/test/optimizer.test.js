"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { geocode, optimize } = require("../src/optimizer");

test("geocoding is deterministic and follows the town in the address", () => {
  assert.deepEqual(geocode("12 Temple St, Kandy"), geocode("12 Temple St, Kandy"));
  assert.ok(Math.abs(geocode("12 Temple St, Kandy").lat - 7.29) < 0.05);
  assert.ok(Math.abs(geocode("45 Kandy Rd, Kelaniya").lat - 6.955) < 0.05, "road names must not win");
});

test("high-priority stops come first, then the nearest stop", () => {
  const { stops } = optimize([
    { orderId: "far", address: "1 Fort, Galle" },
    { orderId: "near", address: "2 Main St, Dehiwala" },
    { orderId: "urgent", address: "3 Beach Rd, Negombo", priority: "HIGH" },
  ]);
  assert.deepEqual(stops.map((s) => s.orderId), ["urgent", "near", "far"]);
  assert.deepEqual(stops.map((s) => s.sequence), [1, 2, 3]);
  assert.ok(stops[0].etaMinutes < stops[1].etaMinutes && stops[1].etaMinutes < stops[2].etaMinutes);
});
