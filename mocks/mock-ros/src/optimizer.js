"use strict";
/** Deterministic geocoding and nearest-neighbour routing used by the mock ROS. */

const DEPOT = { lat: 6.9344, lng: 79.8428 }; // Colombo Fort
const PLACES = {
  "mount lavinia": [6.839, 79.8653], dehiwala: [6.8511, 79.866], kelaniya: [6.9553, 79.922],
  negombo: [7.2083, 79.8358], gampaha: [7.0917, 79.9999], moratuwa: [6.773, 79.8816],
  panadura: [6.7133, 79.9042], kalutara: [6.5854, 79.9607], nugegoda: [6.8649, 79.8997],
  maharagama: [6.848, 79.9265], battaramulla: [6.898, 79.9181], malabe: [6.9061, 79.9696],
  rajagiriya: [6.9094, 79.8943], kotte: [6.8868, 79.9187], wattala: [6.9896, 79.891],
  "ja-ela": [7.0744, 79.8919], kandy: [7.2906, 80.6337], galle: [6.0535, 80.221],
  matara: [5.9549, 80.555], jaffna: [9.6615, 80.0255], kurunegala: [7.4863, 80.3647],
  colombo: [6.9147, 79.8612],
};
const AVERAGE_KMH = 28;
const SERVICE_MINUTES = 6;

function hash(text) {
  let value = 2166136261;
  for (const char of text) value = Math.imul(value ^ char.codePointAt(0), 16777619) >>> 0;
  return value;
}

/** Same address, same coordinates. Uses the last town named in the address. */
function geocode(address) {
  const key = address.toLowerCase();
  let best = { index: -1, at: PLACES.colombo };
  for (const [name, at] of Object.entries(PLACES)) {
    const index = key.lastIndexOf(name);
    if (index > best.index) best = { index, at };
  }
  const h = hash(key);
  return {
    lat: +(best.at[0] + ((h % 1000) / 1000 - 0.5) * 0.02).toFixed(6),
    lng: +(best.at[1] + (((h >>> 10) % 1000) / 1000) * 0.02).toFixed(6), // east only: the sea is west
  };
}

function distanceKm(a, b) {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6371;
}

/** Visit high-priority stops first, always choosing the nearest remaining stop. */
function optimize(deliveries) {
  const located = deliveries.map((d) => ({ ...d, ...geocode(d.address) }));
  const groups = [located.filter((d) => d.priority === "HIGH"), located.filter((d) => d.priority !== "HIGH")];
  const stops = [];
  let position = DEPOT;
  let km = 0;
  for (const remaining of groups) {
    while (remaining.length) {
      remaining.sort((a, b) => distanceKm(position, a) - distanceKm(position, b));
      const next = remaining.shift();
      km += distanceKm(position, next);
      position = next;
      stops.push({
        sequence: stops.length + 1,
        orderId: next.orderId,
        address: next.address,
        lat: next.lat,
        lng: next.lng,
        etaMinutes: Math.round((km / AVERAGE_KMH) * 60 + stops.length * SERVICE_MINUTES),
      });
    }
  }
  return { stops, totalDistanceKm: +km.toFixed(1), totalEstimatedMinutes: stops.at(-1)?.etaMinutes ?? 0 };
}

module.exports = { geocode, optimize };
