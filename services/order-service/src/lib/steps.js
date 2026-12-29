"use strict";
/** The external actions of the order saga and the actions that undo them. */
const axios = require("axios");
const { requireEnv } = require("@logitrack/common");

const http = axios.create({ timeout: 15000 });

/** Both references are derived from the order, which makes every call repeatable. */
const cmsReference = (order) => `${order.id}-R${order.sagaRun}`;
const packageId = (order) => `PKG-${order.id.toUpperCase()}-R${order.sagaRun}`;

/** Inverse of packageId; returns null for anything else. */
function parsePackageId(value) {
  const match = /^PKG-([0-9A-F-]{36})-R(\d+)$/.exec(value ?? "");
  return match && { orderId: match[1].toLowerCase(), run: Number(match[2]) };
}

function createSteps({ cms, wms, driver } = {
  cms: requireEnv("CMS_ADAPTER_URL"),
  wms: requireEnv("WMS_ADAPTER_URL"),
  driver: requireEnv("DRIVER_SERVICE_URL"),
}) {
  /** Keyed by the status an order has before the step runs. */
  const forward = {
    PENDING: {
      name: "CMS",
      next: "CMS_CONFIRMED",
      async run(order) {
        const { data } = await http.post(`${cms}/cms/orders`, {
          externalRef: cmsReference(order), clientId: order.clientId,
          pickupAddress: order.pickupAddress, pickupContact: order.pickupContact,
          deliveryAddress: order.deliveryAddress, recipientName: order.recipientName,
          recipientPhone: order.recipientPhone, weight: order.weight, notes: order.notes,
        });
        return { cmsOrderId: data.cmsOrderId };
      },
    },
    CMS_CONFIRMED: {
      name: "WMS",
      next: "WMS_RECEIVED",
      async run(order) {
        const { data } = await http.post(`${wms}/wms/packages`, { packageId: packageId(order), clientId: order.clientId });
        return { wmsPackageId: data.wmsPackageId };
      },
    },
    WMS_RECEIVED: {
      name: "ROS",
      next: "ROUTE_PLANNED",
      // The driver service picks a driver and has ROS re-plan that driver's route
      async run(order) {
        const { data } = await http.post(`${driver}/assignments`, {
          orderId: order.id, clientId: order.clientId, packageId: order.wmsPackageId,
          address: order.deliveryAddress, pickupAddress: order.pickupAddress,
          recipientName: order.recipientName, recipientPhone: order.recipientPhone,
          weight: order.weight, notes: order.notes, priority: order.priority,
        });
        const { rosRouteId, driverName, vehicleId, etaMinutes, deliveryLocation } = data;
        return { rosRouteId, driverName, vehicleId, etaMinutes, deliveryLocation };
      },
    },
  };

  /** Undo in reverse order. Each call succeeds even if there is nothing to undo. */
  async function compensate(order) {
    await http.delete(`${driver}/assignments/${order.id}`);
    await http.post(`${wms}/wms/packages/${packageId(order)}/cancel`, {});
    await http.post(`${cms}/cms/orders/by-reference/${cmsReference(order)}/cancel`, { reason: "Order processing failed" });
  }

  return { forward, compensate };
}

module.exports = { createSteps, parsePackageId };
