import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { MapContainer, Marker, Popup, TileLayer } from "react-leaflet";
import clsx from "clsx";
import toast from "react-hot-toast";
import { ArrowLeft } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { TILE_CREDIT, TILE_URL, badge } from "../lib/leaflet";
import { PARTNERS } from "../lib/status";
import { useSocketEvent } from "../lib/useSocketEvent";
import FitToContainer from "../components/FitToContainer";
import StatusBadge from "../components/StatusBadge";

const TRUCK = badge("🚚", "#D97706");
const COLOMBO = [6.9271, 79.8612];

function eventColor(status) {
  if (["FAILED", "DELIVERY_FAILED", "COMPENSATING"].includes(status)) return "bg-red-500";
  if (["DELIVERED", "PROOF_SUBMITTED"].includes(status)) return "bg-green-500";
  return status === "RETRY_SCHEDULED" ? "bg-amber" : "bg-navy";
}

/** Combine stored and live events; the same event may arrive both ways. */
const merge = (a, b) => [...new Map([...a, ...b].map((e) => [e.eventId, e])).values()]
  .sort((x, y) => new Date(x.ts) - new Date(y.ts));

export default function TrackingPage() {
  const { id } = useParams();
  const [order, setOrder] = useState(null);
  const [events, setEvents] = useState([]);
  const [proof, setProof] = useState(null);
  const [driver, setDriver] = useState(null);
  const [error, setError] = useState("");
  const [resubmitting, setResubmitting] = useState(false);
  const timer = useRef();

  const load = useCallback(async () => {
    try {
      const [orderRes, eventsRes] = await Promise.all([api.get(`/portal/orders/${id}`), api.get(`/portal/orders/${id}/tracking`)]);
      setOrder(orderRes.data);
      setEvents((current) => merge(current, eventsRes.data));
      setError("");
      if (orderRes.data.status === "DELIVERED") {
        setDriver(null);
        api.get(`/portal/orders/${id}/proof`).then((res) => setProof(res.data)).catch(() => {});
      }
    } catch (err) {
      setError(errorMessage(err, "Could not load this order"));
    }
  }, [id]);

  useEffect(() => {
    setOrder(null); setEvents([]); setProof(null); setDriver(null);
    load();
    return () => clearTimeout(timer.current);
  }, [load]);

  const reloadSoon = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 300);
  };
  useSocketEvent("connect", reloadSoon);
  useSocketEvent("tracking_event", (event) => {
    if (event.orderId !== id) return;
    setEvents((current) => merge(current, [event])); // show at once, then refresh the order itself
    reloadSoon();
  });
  useSocketEvent("driver_location", (event) => { if (event.orderId === id) setDriver([event.lat, event.lng]); });

  async function resubmit() {
    setResubmitting(true);
    try {
      await api.post(`/portal/orders/${id}/retry`);
      toast.success("Order resubmitted");
      await load();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setResubmitting(false);
    }
  }

  if (!order) return <p className={clsx("p-8 text-center", error ? "text-red-700" : "text-slate-500")}>{error || "Loading order…"}</p>;

  const destination = order.deliveryLocation && [order.deliveryLocation.lat, order.deliveryLocation.lng];
  const details = [
    ["Recipient", order.recipientName], ["Phone", order.recipientPhone], ["Pickup", order.pickupAddress],
    ["Delivery", order.deliveryAddress], ["Weight", order.weight], ["Priority", order.priority === "HIGH" ? "High" : "Normal"],
    ["Driver", order.driverName && `${order.driverName} (${order.vehicleId})`],
    ["Planned drive time", order.etaMinutes != null && `about ${order.etaMinutes} min from depot`],
    ["Notes", order.notes],
  ].filter(([, value]) => value);

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4 flex-wrap">
        <Link to="/" aria-label="Back to dashboard" className="text-slate-500 hover:text-navy"><ArrowLeft className="w-5 h-5" /></Link>
        <h1 className="text-xl font-bold">Order <span className="font-mono">{id.slice(-8).toUpperCase()}</span></h1>
        <StatusBadge order={order} />
      </div>

      {error && <p role="alert" className="rounded-lg bg-red-50 text-red-700 px-4 py-3 text-sm">{error}</p>}
      {order.retrying && (
        <p className="rounded-lg bg-yellow-50 text-yellow-900 px-4 py-3 text-sm">
          Waiting for the {PARTNERS[order.retrying.step] ?? "partner system"}. Your order is safe and will continue automatically.
        </p>
      )}
      {["FAILED", "DELIVERY_FAILED"].includes(order.status) && (
        <div className="rounded-lg bg-red-50 text-red-800 px-4 py-3 text-sm flex items-center justify-between gap-4">
          <span>{order.failureReason}</span>
          {order.status === "FAILED" && (
            <button className="btn-secondary py-1.5 whitespace-nowrap" onClick={resubmit} disabled={resubmitting}>Try again</button>
          )}
        </div>
      )}

      <div className="grid lg:grid-cols-2 gap-6">
        <div className="card">
          <h2 className="font-semibold mb-4">Timeline</h2>
          {events.length === 0 ? <p className="text-slate-500 text-sm">Waiting for the first update…</p> : (
            <ol aria-live="polite" className="border-l-2 border-slate-200 space-y-5 ml-1.5">
              {events.map((event) => (
                <li key={event.eventId} className="relative pl-5">
                  <span className={clsx("absolute -left-[7px] top-1.5 w-3 h-3 rounded-full ring-2 ring-white", eventColor(event.status))} />
                  <p className="text-sm font-medium">{event.description || event.status}</p>
                  {event.reason && <p className="text-sm text-slate-600">{event.reason}</p>}
                  <p className="text-xs text-slate-500 mt-0.5">{new Date(event.ts).toLocaleString()}</p>
                </li>
              ))}
            </ol>
          )}
        </div>
        <div className="card p-0 overflow-hidden h-96 lg:h-auto lg:min-h-96 isolate">
          <MapContainer key={destination ? "planned" : "waiting"} center={destination ?? COLOMBO} zoom={12} className="h-full w-full">
            <FitToContainer />
            <TileLayer url={TILE_URL} attribution={TILE_CREDIT} />
            {destination && <Marker position={destination}><Popup>{order.recipientName}<br />{order.deliveryAddress}</Popup></Marker>}
            {driver && <Marker position={driver} icon={TRUCK}><Popup>Driver’s live position</Popup></Marker>}
          </MapContainer>
        </div>
      </div>

      <div className="card">
        <h2 className="font-semibold mb-4">Details</h2>
        <dl className="grid sm:grid-cols-2 gap-x-8 gap-y-3 text-sm">
          {details.map(([label, value]) => (
            <div key={label}><dt className="text-slate-600">{label}</dt><dd className="font-medium break-words">{value}</dd></div>
          ))}
        </dl>
      </div>

      {proof && (
        <div className="card">
          <h2 className="font-semibold mb-1">Proof of delivery</h2>
          <p className="text-sm text-slate-600 mb-3">{proof.type === "photo" ? "Photo" : "Signature"} captured {new Date(proof.capturedAt).toLocaleString()}</p>
          <img src={proof.image} alt={`Proof of delivery: ${proof.type}`} className="max-h-72 rounded-lg border border-slate-200" />
        </div>
      )}
    </div>
  );
}
