export const STATUS = {
  PENDING: { label: "Pending", badge: "bg-yellow-100 text-yellow-800" },
  CMS_CONFIRMED: { label: "Confirmed", badge: "bg-blue-100 text-blue-800" },
  WMS_RECEIVED: { label: "At warehouse", badge: "bg-purple-100 text-purple-800" },
  ROUTE_PLANNED: { label: "Route planned", badge: "bg-indigo-100 text-indigo-800" },
  OUT_FOR_DELIVERY: { label: "Out for delivery", badge: "bg-orange-100 text-orange-800" },
  DELIVERED: { label: "Delivered", badge: "bg-green-100 text-green-800" },
  DELIVERY_FAILED: { label: "Delivery failed", badge: "bg-red-100 text-red-800" },
  COMPENSATING: { label: "Cancelling", badge: "bg-red-50 text-red-700" },
  FAILED: { label: "Not processed", badge: "bg-red-100 text-red-800" },
};

export const PARTNERS = { CMS: "client management system", WMS: "warehouse system", ROS: "route planning service" };
