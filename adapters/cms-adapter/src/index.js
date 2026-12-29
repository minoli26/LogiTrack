"use strict";
/**
 * CMS adapter: REST/JSON on the inside, SOAP/XML with WS-Security on the outside.
 *
 * Failures are reported in a uniform way so the saga can choose what to do:
 *   422  the CMS understood the request and refused it (do not retry)
 *   503  the CMS could not be reached or misbehaved     (retry later)
 */
const soap = require("soap");
const { createApp, finalize, serve, wrap, requireEnv, HttpError } = require("@logitrack/common");

const NAME = "cms-adapter";
const CMS_URL = requireEnv("CMS_URL");
const USERNAME = requireEnv("CMS_USERNAME");
const PASSWORD = requireEnv("CMS_PASSWORD");

let clientPromise = null;

function getClient() {
  clientPromise ??= soap
    .createClientAsync(`${CMS_URL}?wsdl`, { wsdl_options: { timeout: 5000 } })
    .then((client) => {
      client.setEndpoint(CMS_URL);
      client.setSecurity(new soap.WSSecurity(USERNAME, PASSWORD, { passwordType: "PasswordDigest", hasNonce: true }));
      return client;
    })
    .catch((err) => {
      clientPromise = null; // allow the next request to try again
      throw err;
    });
  return clientPromise;
}

async function call(operation, args) {
  try {
    const client = await getClient();
    const [result] = await client[`${operation}Async`](args, { timeout: 8000 });
    return result;
  } catch (err) {
    const fault = err.root?.Envelope?.Body?.Fault;
    if (/Client$/.test(fault?.faultcode ?? "")) {
      throw new HttpError(422, `CMS rejected the request: ${fault.faultstring}`, "CMS_REJECTED");
    }
    throw new HttpError(503, `CMS unavailable: ${fault?.faultstring || err.code || err.message}`, "CMS_UNAVAILABLE");
  }
}

const app = createApp(NAME);

app.post("/cms/orders", wrap(async (req, res) => {
  const b = req.body;
  const result = await call("createOrder", {
    externalRef: b.externalRef, clientId: b.clientId, pickupAddress: b.pickupAddress,
    pickupContact: b.pickupContact || "", deliveryAddress: b.deliveryAddress, recipientName: b.recipientName,
    recipientPhone: b.recipientPhone, weight: b.weight, notes: b.notes || "",
  });
  res.status(201).json({ cmsOrderId: result.orderId, status: result.status, message: result.message });
}));

app.get("/cms/orders/:orderId", wrap(async (req, res) => {
  const result = await call("getOrderStatus", { orderId: req.params.orderId });
  res.json({ cmsOrderId: result.orderId, status: result.status, updatedAt: result.updatedAt });
}));

// Compensation: addressed by our own reference, so it works even if the reply to createOrder was lost
app.post("/cms/orders/by-reference/:reference/cancel", wrap(async (req, res) => {
  const result = await call("cancelOrder", { externalRef: req.params.reference, reason: req.body.reason || "Cancelled" });
  res.json({ status: result.status });
}));

serve(finalize(app, NAME), process.env.PORT || 9001, NAME);
