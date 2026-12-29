"use strict";
const router = require("express").Router();
const { randomUUID, createHash, timingSafeEqual } = require("node:crypto");
const bcrypt = require("bcryptjs");
const Joi = require("joi");
const jwt = require("jsonwebtoken");
const rateLimit = require("express-rate-limit");
const { HttpError, requireEnv, wrap } = require("@logitrack/common");
const validate = require("../middleware/validate");
const User = require("../models/User");
const { serviceClient } = require("../lib");

const JWT_SECRET = requireEnv("JWT_SECRET");
const INVITE_CODE = requireEnv("DRIVER_INVITE_CODE");
const drivers = serviceClient(requireEnv("DRIVER_SERVICE_URL"));
const UNKNOWN_USER_HASH = bcrypt.hashSync(randomUUID(), 12);

const digest = (value) => createHash("sha256").update(String(value ?? "")).digest();

// Slow down password and invite-code guessing; successful calls are not counted
router.use(rateLimit({
  windowMs: 15 * 60_000, limit: 20, skipSuccessfulRequests: true, standardHeaders: true, legacyHeaders: false,
  message: { error: "Too many attempts, please try again later" },
}));

const registerSchema = Joi.object({
  name: Joi.string().trim().min(2).max(100).required(),
  email: Joi.string().trim().email({ tlds: false }).lowercase().max(200).required(),
  password: Joi.string().min(8).max(72).required(), // bcrypt ignores everything after 72 bytes
  role: Joi.string().valid("client", "driver").required(),
  companyName: Joi.string().trim().max(200).allow(""),
  vehicleId: Joi.when("role", { is: "driver", then: Joi.string().trim().min(2).max(50).required(), otherwise: Joi.any().strip() }),
  inviteCode: Joi.when("role", { is: "driver", then: Joi.string().required(), otherwise: Joi.any().strip() }),
});

router.post("/register", validate(registerSchema), wrap(async (req, res) => {
  const { name, email, password, role, companyName, vehicleId, inviteCode } = req.body;
  // Drivers see recipient addresses and phone numbers, so they cannot simply sign up
  if (role === "driver" && !timingSafeEqual(digest(inviteCode), digest(INVITE_CODE))) {
    throw new HttpError(403, "The driver invite code is not valid");
  }
  const identity = role === "client"
    ? { clientId: `CLI-${randomUUID()}`, companyName }
    : { driverId: `DRV-${randomUUID()}`, vehicleId };

  let user;
  try {
    user = await User.create({ name, email, passwordHash: await bcrypt.hash(password, 12), role, ...identity });
  } catch (err) {
    if (err.code === 11000) throw new HttpError(409, "Email is already registered");
    throw err;
  }
  if (role === "driver") {
    try {
      await drivers.put(`/drivers/${identity.driverId}`, { name, vehicleId });
    } catch (err) {
      await User.deleteOne({ _id: user._id }); // no account without a driver profile
      throw err;
    }
  }
  res.status(201).json({ message: "Account created", role });
}));

const loginSchema = Joi.object({
  email: Joi.string().trim().email({ tlds: false }).lowercase().required(),
  password: Joi.string().max(200).required(),
});

router.post("/login", validate(loginSchema), wrap(async (req, res) => {
  const user = await User.findOne({ email: req.body.email }).select("+passwordHash");
  // Compare even for unknown users so response time does not reveal who has an account
  const valid = await bcrypt.compare(req.body.password, user?.passwordHash ?? UNKNOWN_USER_HASH);
  if (!user || !valid) throw new HttpError(401, "Invalid email or password");

  const claims = { role: user.role, name: user.name, clientId: user.clientId, driverId: user.driverId };
  const token = jwt.sign(claims, JWT_SECRET, {
    subject: String(user._id), expiresIn: process.env.JWT_EXPIRES_IN || "12h", algorithm: "HS256",
  });
  res.json({ token, user: { ...claims, email: user.email, companyName: user.companyName, vehicleId: user.vehicleId } });
}));

module.exports = router;
