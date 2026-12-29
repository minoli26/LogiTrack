"use strict";
/** Driver app API. The driver id always comes from the token. */
const router = require("express").Router();
const Joi = require("joi");
const { requireEnv } = require("@logitrack/common");
const validate = require("../middleware/validate");
const { requireRole } = require("../middleware/auth");
const { serviceClient, forward, id } = require("../lib");

const service = serviceClient(requireEnv("DRIVER_SERVICE_URL"));
const self = (req) => `/drivers/${encodeURIComponent(req.user.driverId)}`;
const own = (req) => ({ ...req.body, driverId: req.user.driverId });

router.use(requireRole("driver"));

router.get("/profile", forward((req) => service.get(self(req))));
router.get("/manifest", forward((req) => service.get(`${self(req)}/manifest`)));
router.get("/route", forward((req) => service.get(`${self(req)}/route`)));

router.patch("/availability", validate(Joi.object({ available: Joi.boolean().required() })),
  forward((req) => service.patch(`${self(req)}/availability`, req.body)));

router.post("/location", validate(Joi.object({
  lat: Joi.number().min(-90).max(90).required(), lng: Joi.number().min(-180).max(180).required(),
})), forward((req) => service.post(`${self(req)}/location`, req.body)));

router.get("/deliveries/:id", forward((req) =>
  service.get(`/deliveries/${id(req)}`, { params: { driverId: req.user.driverId } })));

router.patch("/deliveries/:id/status", validate(Joi.object({
  status: Joi.string().valid("PICKED_UP", "IN_TRANSIT", "DELIVERED", "FAILED").required(),
  failureReason: Joi.string().trim().max(300),
})), forward((req) => service.patch(`/deliveries/${id(req)}/status`, own(req))));

router.post("/deliveries/:id/proof", validate(Joi.object({
  proofType: Joi.string().valid("signature", "photo").required(),
  image: Joi.string().max(7_500_000).required(), // about 5 MB once decoded
})), forward((req) => service.post(`/deliveries/${id(req)}/proof`, own(req))));

module.exports = router;
