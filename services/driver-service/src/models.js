"use strict";
const mongoose = require("mongoose");
const { outboxField } = require("@logitrack/common");

const Driver = mongoose.model("Driver", new mongoose.Schema({
  driverId: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  vehicleId: { type: String, required: true },
  available: { type: Boolean, default: true },
  lockedUntil: { type: Date, default: () => new Date(0) }, // serialises route planning per driver
}, { timestamps: true }));

const OPEN = ["PENDING", "PICKED_UP", "IN_TRANSIT"];

const deliverySchema = new mongoose.Schema({
  orderId: { type: String, required: true, unique: true },
  driverId: { type: String, required: true },
  clientId: { type: String, required: true },
  packageId: String,
  pickupAddress: String,
  address: { type: String, required: true },
  recipientName: String,
  recipientPhone: String,
  weight: String,
  notes: String,
  priority: { type: String, enum: ["NORMAL", "HIGH"], default: "NORMAL" },
  sequence: { type: Number, default: 0 },
  etaMinutes: Number,
  location: { type: { lat: Number, lng: Number }, _id: false },
  manifestDate: { type: String, required: true },
  status: { type: String, enum: [...OPEN, "DELIVERED", "FAILED"], default: "PENDING" },
  proofType: { type: String, enum: ["signature", "photo"] },
  failureReason: String,
  completedAt: Date,
  outbox: outboxField,
}, { timestamps: true });
deliverySchema.index({ driverId: 1, status: 1 });
deliverySchema.index({ driverId: 1, manifestDate: 1 });
deliverySchema.index({ "outbox.eventId": 1 }, { sparse: true });
const Delivery = mongoose.model("Delivery", deliverySchema);

/** Images live in their own collection so that manifests stay small. */
const Proof = mongoose.model("Proof", new mongoose.Schema({
  orderId: { type: String, required: true, unique: true },
  clientId: { type: String, required: true },
  type: { type: String, enum: ["signature", "photo"], required: true },
  mime: { type: String, required: true },
  data: { type: Buffer, required: true },
}, { timestamps: true }));

/** The current optimised route of each driver. */
const Route = mongoose.model("Route", new mongoose.Schema({
  driverId: { type: String, required: true, unique: true },
  rosRouteId: String,
  totalDistanceKm: Number,
  totalEstimatedMinutes: Number,
  stops: [{ _id: false, orderId: String, address: String, sequence: Number, etaMinutes: Number, lat: Number, lng: Number }],
}, { timestamps: true }));

module.exports = { Driver, Delivery, Proof, Route, OPEN };
