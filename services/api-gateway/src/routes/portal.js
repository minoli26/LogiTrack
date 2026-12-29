"use strict";
/** Client portal API. The client id always comes from the token. */
const router = require("express").Router();
const Joi = require("joi");
const { requireEnv } = require("@logitrack/common");
const validate = require("../middleware/validate");
const { requireRole } = require("../middleware/auth");
const { serviceClient, forward, id } = require("../lib");

const orders = serviceClient(requireEnv("ORDER_SERVICE_URL"));
const tracking = serviceClient(requireEnv("TRACKING_SERVICE_URL"));
const drivers = serviceClient(requireEnv("DRIVER_SERVICE_URL"));
const owner = (req) => ({ params: { clientId: req.user.clientId } });
const phone = Joi.string().trim().pattern(/^\+?[0-9 ()-]{7,20}$/).messages({ "string.pattern.base": "{#label} must be a phone number" });

const orderSchema = Joi.object({
  pickupAddress: Joi.string().trim().min(5).max(300).required(),
  pickupContact: phone.allow(""),
  deliveryAddress: Joi.string().trim().min(5).max(300).required(),
  recipientName: Joi.string().trim().min(2).max(100).required(),
  recipientPhone: phone.required(),
  weight: Joi.string().valid("0.5kg", "1kg", "2kg", "5kg", "10kg", "20kg+").default("1kg"),
  notes: Joi.string().trim().max(500).allow(""),
  priority: Joi.string().valid("NORMAL", "HIGH").default("NORMAL"),
});

router.use(requireRole("client"));

router.post("/orders", validate(orderSchema), forward((req) => {
  const key = req.get("idempotency-key")?.slice(0, 100);
  return orders.post("/orders", { ...req.body, clientId: req.user.clientId, ...(key ? { clientRequestId: key } : {}) });
}));

router.get("/orders", forward((req) => {
  const { page, limit, status } = req.query;
  return orders.get("/orders", { params: { page, limit, status, clientId: req.user.clientId } });
}));

router.get("/orders/:id", forward((req) => orders.get(`/orders/${id(req)}`, owner(req))));
router.post("/orders/:id/retry", forward((req) => orders.post(`/orders/${id(req)}/retry`, { clientId: req.user.clientId })));
router.get("/orders/:id/tracking", forward((req) => tracking.get(`/tracking/${id(req)}`, owner(req))));
router.get("/orders/:id/proof", forward((req) => drivers.get(`/orders/${id(req)}/proof`, owner(req))));

module.exports = router;
