import React from "react";
import clsx from "clsx";
import { STATUS } from "../lib/status";

export default function StatusBadge({ order }) {
  const { label, badge } = STATUS[order.status] ?? { label: order.status, badge: "bg-slate-100 text-slate-600" };
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span className={clsx("text-xs font-semibold px-2.5 py-1 rounded-full", badge)}>{label}</span>
      {order.retrying && <span className="text-xs text-amber-dark">retrying</span>}
    </span>
  );
}
