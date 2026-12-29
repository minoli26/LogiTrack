"use strict";
/**
 * ROS adapter: isolates the platform from the third-party routing API.
 * Adds the API key, verifies the vendor's TLS certificate, retries short
 * glitches and maps failures to 422 (refused) or 503 (try again later).
 */
const axios = require("axios");
const { createApp, finalize, serve, wrap, requireEnv, HttpError } = require("@logitrack/common");

const NAME = "ros-adapter";
const ros = axios.create({
  baseURL: requireEnv("ROS_BASE_URL"),
  timeout: 3000,
  headers: { "x-api-key": requireEnv("ROS_API_KEY") },
});
const ATTEMPTS = 3;

/** Optimising has no side effects, so any request may be repeated after a glitch. */
async function call(request) {
  for (let attempt = 1; ; attempt++) {
    try {
      return (await request()).data;
    } catch (err) {
      const status = err.response?.status;
      const detail = err.response?.data?.error || err.code || err.message;
      if (status === 404) throw new HttpError(404, "Route not found", "ROS_REJECTED");
      if (status === 400 || status === 422) throw new HttpError(422, `ROS rejected the request: ${detail}`, "ROS_REJECTED");
      const glitch = !status || status >= 500;
      if (!glitch || attempt === ATTEMPTS) throw new HttpError(503, `ROS unavailable: ${detail}`, "ROS_UNAVAILABLE");
      await new Promise((resolve) => setTimeout(resolve, 200 * 2 ** (attempt - 1)));
    }
  }
}

const app = createApp(NAME, { jsonLimit: "1mb" });

app.post("/ros/optimize", wrap(async (req, res) => {
  const { vehicle, deliveries } = req.body;
  res.json(await call(() => ros.post("/routes/optimize", { vehicle, deliveries })));
}));

app.get("/ros/routes/:routeId", wrap(async (req, res) => {
  res.json(await call(() => ros.get(`/routes/${encodeURIComponent(req.params.routeId)}`)));
}));

serve(finalize(app, NAME), process.env.PORT || 9002, NAME);
