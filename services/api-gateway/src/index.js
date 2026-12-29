"use strict";
/** API gateway: the only HTTP entry point. Authentication, validation, rate limits, routing. */
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const mongoose = require("mongoose");
const rateLimit = require("express-rate-limit");
const { finalize, intEnv, requireEnv, serve } = require("@logitrack/common");

const NAME = "api-gateway";
if (requireEnv("JWT_SECRET").length < 32) {
  console.error("JWT_SECRET must be at least 32 characters long");
  process.exit(1);
}
const User = require("./models/User");

const app = express();
app.set("trust proxy", 1); // nginx is the one proxy in front of us
app.use(helmet());
app.use(cors({ origin: (process.env.ALLOWED_ORIGINS || "").split(",").filter(Boolean) }));
app.use(morgan(":method :url :status :response-time ms"));

app.get("/health", (_req, res) => {
  const up = mongoose.connection.readyState === 1;
  res.status(up ? 200 : 503).json({ status: up ? "ok" : "degraded", service: NAME });
});

app.use(rateLimit({
  windowMs: 60_000, limit: intEnv("RATE_LIMIT_PER_MINUTE", 300), standardHeaders: true, legacyHeaders: false,
  message: { error: "Too many requests, please slow down" },
}));
app.use(express.json({ limit: "8mb" })); // proof-of-delivery photos
app.use("/auth", require("./routes/auth"));
app.use("/portal", require("./routes/portal"));
app.use("/driver", require("./routes/driver"));

async function main() {
  await mongoose.connect(requireEnv("MONGO_URI"));
  await User.init();
  serve(finalize(app, NAME), process.env.PORT || 4000, NAME);
}

main().catch((err) => {
  console.error(`[${NAME}] startup failed: ${err.message}`);
  process.exit(1);
});
