"use strict";
const jwt = require("jsonwebtoken");
const { HttpError } = require("@logitrack/common");

/** Accept requests that carry a valid token for the given role. */
const requireRole = (role) => (req, _res, next) => {
  const [scheme, token] = (req.get("authorization") || "").split(" ");
  try {
    if (scheme !== "Bearer") throw new Error("no token");
    req.user = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return next(new HttpError(401, "Please sign in again"));
  }
  next(req.user.role === role ? undefined : new HttpError(403, "Insufficient permissions"));
};

module.exports = { requireRole };
