"use strict";
const axios = require("axios");
const { HttpError, wrap } = require("@logitrack/common");

/** Client for an internal service. Its errors are passed on in one consistent shape. */
function serviceClient(baseURL) {
  const http = axios.create({ baseURL, timeout: 10000, maxBodyLength: 12 * 1024 * 1024 });
  http.interceptors.response.use(undefined, (err) => {
    const status = err.response?.status;
    if (status >= 400 && status < 500) throw new HttpError(status, err.response.data?.error || "Request failed");
    console.error(`[api-gateway] ${err.config?.method} ${baseURL}${err.config?.url}: ${err.message}`);
    throw new HttpError(503, "The service is temporarily unavailable, please try again");
  });
  return http;
}

/** Route handler that answers with whatever the internal service returned. */
const forward = (request) => wrap(async (req, res) => {
  const { status, data } = await request(req);
  res.status(status).json(data);
});

/** Encode a path parameter so it cannot reach a different internal route. */
const id = (req) => encodeURIComponent(req.params.id);

module.exports = { serviceClient, forward, id };
