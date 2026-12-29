import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import clsx from "clsx";
import { CheckCircle, Clock, Package, Plus, Truck, XCircle } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { useSocketEvent } from "../lib/useSocketEvent";
import { STATUS } from "../lib/status";
import StatusBadge from "../components/StatusBadge";

function StatCard({ icon: Icon, label, value, color }) {
  return (
    <div className="card flex items-center gap-4">
      <div className={clsx("w-11 h-11 rounded-xl flex items-center justify-center shrink-0", color)}>
        <Icon className="w-5 h-5" aria-hidden="true" />
      </div>
      <div>
        <p className="text-2xl font-bold">{value}</p>
        <p className="text-sm text-slate-600">{label}</p>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("");
  const requestNo = useRef(0);
  const timer = useRef();

  const load = useCallback(async () => {
    const current = ++requestNo.current;
    try {
      const res = await api.get("/portal/orders", { params: { page, status: status || undefined } });
      if (current !== requestNo.current) return; // a newer request has started
      setData(res.data);
      setError("");
    } catch (err) {
      if (current === requestNo.current) setError(errorMessage(err, "Could not load your orders"));
    }
  }, [page, status]);

  useEffect(() => { load(); }, [load]);

  // Events arrive in bursts, so reload once per burst
  const reloadSoon = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 300);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  useSocketEvent("tracking_event", reloadSoon);
  useSocketEvent("connect", reloadSoon);

  const sum = (...keys) => keys.reduce((total, key) => total + (data?.counts[key] ?? 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Dashboard</h1>
          <p className="text-slate-600 text-sm mt-1">Your orders, updated live</p>
        </div>
        <Link to="/orders/new" className="btn-primary flex items-center gap-2 whitespace-nowrap">
          <Plus className="w-4 h-4" aria-hidden="true" /> New order
        </Link>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={Clock} label="Processing" color="bg-indigo-100 text-indigo-700"
          value={sum("PENDING", "CMS_CONFIRMED", "WMS_RECEIVED", "ROUTE_PLANNED", "COMPENSATING")} />
        <StatCard icon={Truck} label="Out for delivery" value={sum("OUT_FOR_DELIVERY")} color="bg-orange-100 text-orange-700" />
        <StatCard icon={CheckCircle} label="Delivered" value={sum("DELIVERED")} color="bg-green-100 text-green-700" />
        <StatCard icon={XCircle} label="Unsuccessful" value={sum("FAILED", "DELIVERY_FAILED")} color="bg-red-100 text-red-700" />
      </div>

      <div className="card p-0 overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-4">
          <h2 className="font-semibold">Orders</h2>
          <select aria-label="Filter by status" className="input w-auto py-1.5" value={status}
            onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            {Object.entries(STATUS).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        {error && <p role="alert" className="px-6 py-3 text-sm text-red-700 bg-red-50">{error}</p>}
        {!data ? (!error && <p className="p-8 text-center text-slate-500">Loading orders…</p>) : data.orders.length === 0 ? (
          <div className="p-10 text-center text-slate-600">
            <Package className="w-8 h-8 mx-auto mb-3 text-slate-400" aria-hidden="true" />
            {status ? "No orders with this status." : <>No orders yet. <Link to="/orders/new" className="text-navy font-medium underline">Submit your first order</Link></>}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-600 text-left">
                <tr>{["Order", "Submitted", "Recipient", "Destination", "Status"].map((h) => <th key={h} className="px-6 py-3 font-medium">{h}</th>)}</tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.orders.map((order) => (
                  <tr key={order.id} className="hover:bg-slate-50">
                    <td className="px-6 py-3.5 whitespace-nowrap">
                      <Link to={`/orders/${order.id}/track`} className="font-mono text-navy font-medium underline">
                        {order.id.slice(-8).toUpperCase()}
                      </Link>
                      {order.priority === "HIGH" && <span className="ml-2 text-xs font-semibold text-red-700">High</span>}
                    </td>
                    <td className="px-6 py-3.5 text-slate-600 whitespace-nowrap">{new Date(order.createdAt).toLocaleString()}</td>
                    <td className="px-6 py-3.5 font-medium">{order.recipientName}</td>
                    <td className="px-6 py-3.5 text-slate-600 max-w-xs truncate">{order.deliveryAddress}</td>
                    <td className="px-6 py-3.5"><StatusBadge order={order} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data?.pages > 1 && (
          <div className="px-6 py-3 border-t border-slate-100 flex items-center justify-between text-sm">
            <button className="btn-secondary py-1.5" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
            <span className="text-slate-600">Page {data.page} of {data.pages}</span>
            <button className="btn-secondary py-1.5" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Next</button>
          </div>
        )}
      </div>
    </div>
  );
}
