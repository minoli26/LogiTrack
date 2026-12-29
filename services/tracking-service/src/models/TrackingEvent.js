"use strict";
const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true }, // makes redelivered messages harmless
  orderId: { type: String, required: true },
  clientId: { type: String, required: true },
  type: { type: String, required: true },
  status: String,
  description: String,
  reason: String,
  ts: { type: Date, required: true },
}, { versionKey: false });
schema.index({ orderId: 1, clientId: 1, ts: 1 });

module.exports = mongoose.model("TrackingEvent", schema);
