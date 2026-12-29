"use strict";
const mongoose = require("mongoose");

module.exports = mongoose.model("User", new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ["client", "driver"], required: true },
  clientId: String,
  companyName: String,
  driverId: String,
  vehicleId: String,
}, { timestamps: true }));
