"use strict";
const mongoose = require("mongoose");
const { outboxField } = require("@logitrack/common");

const STATUSES = [
  "PENDING", "CMS_CONFIRMED", "WMS_RECEIVED", "ROUTE_PLANNED", "OUT_FOR_DELIVERY",
  "DELIVERED", "DELIVERY_FAILED", "COMPENSATING", "FAILED",
];
/** Statuses in which the saga still has work to do. */
const ACTIVE = ["PENDING", "CMS_CONFIRMED", "WMS_RECEIVED", "COMPENSATING"];

const orderSchema = new mongoose.Schema(
  {
    clientId: { type: String, required: true },
    clientRequestId: { type: String }, // idempotency key supplied by the portal
    pickupAddress: { type: String, required: true },
    pickupContact: { type: String, default: "" },
    deliveryAddress: { type: String, required: true },
    recipientName: { type: String, required: true },
    recipientPhone: { type: String, required: true },
    weight: { type: String, required: true },
    notes: { type: String, default: "" },
    priority: { type: String, enum: ["NORMAL", "HIGH"], default: "NORMAL" },
    status: { type: String, enum: STATUSES, default: "PENDING" },
    warehouseStatus: { type: String },

    // References returned by the integrated systems
    cmsOrderId: String,
    wmsPackageId: String,
    rosRouteId: String,
    driverName: String,
    vehicleId: String,
    etaMinutes: Number,
    deliveryLocation: { type: { lat: Number, lng: Number }, _id: false, default: undefined },

    failureStep: String,
    failureReason: String,

    // Durable saga state: enough to continue after any crash
    saga: {
      run: { type: Number, default: 1 }, // increases when a failed order is resubmitted
      attempts: { type: Number, default: 0 },
      waitingFor: String,
      nextAttemptAt: Date,
      lockedUntil: { type: Date, default: () => new Date(0) },
      lockToken: String,
    },
    outbox: outboxField,
  },
  { timestamps: true }
);

orderSchema.index({ clientId: 1, createdAt: -1 });
orderSchema.index({ status: 1, "saga.nextAttemptAt": 1 });
orderSchema.index({ "outbox.eventId": 1 }, { sparse: true });
orderSchema.index(
  { clientId: 1, clientRequestId: 1 },
  { unique: true, partialFilterExpression: { clientRequestId: { $exists: true } } }
);

module.exports = { Order: mongoose.model("Order", orderSchema), STATUSES, ACTIVE };
