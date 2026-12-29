import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import toast from "react-hot-toast";
import clsx from "clsx";
import { AlertTriangle, LogOut, MapPin, X } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { STATUS } from "../lib/status";
import { useLocationSharing } from "../lib/useLocationSharing";
import { useSocketEvent } from "../lib/useSocketEvent";
import { useAuthStore } from "../store/authStore";

const isOpen = (d) => !["DELIVERED", "FAILED"].includes(d.status);

export default function ManifestPage() {
  const { user, logout } = useAuthStore();
  const [deliveries, setDeliveries] = useState(null);
  const [available, setAvailable] = useState(null);
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState("");
  const timer = useRef();

  const load = useCallback(async () => {
    try {
      const [manifest, profile] = await Promise.all([api.get("/driver/manifest"), api.get("/driver/profile")]);
      setDeliveries(manifest.data);
      setAvailable(profile.data.available);
      setError("");
    } catch (err) {
      setError(errorMessage(err, "Could not load your manifest"));
    }
  }, []);
  const reloadSoon = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(load, 300);
  };
  useEffect(() => {
    load();
    return () => clearTimeout(timer.current);
  }, [load]);

  useSocketEvent("connect", reloadSoon);
  useSocketEvent("route_change", (event) => {
    // An urgent notice stays on screen until dismissed; routine changes are a short toast
    if (event.kind === "HIGH_PRIORITY_DELIVERY") {
      setNotice(event.message);
      navigator.vibrate?.([200, 100, 200]);
    } else {
      toast(event.message, { icon: "🔄", id: "route" });
    }
    reloadSoon();
  });

  const list = deliveries ?? [];
  const open = list.filter(isOpen);
  useLocationSharing(list.some((d) => ["PICKED_UP", "IN_TRANSIT"].includes(d.status)));

  async function toggleAvailability() {
    try {
      const { data } = await api.patch("/driver/availability", { available: !available });
      setAvailable(data.available);
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <div className="min-h-screen max-w-xl mx-auto">
      <header className="bg-navy text-white px-5 pt-8 pb-6">
        {notice && (
          <div role="alert" className="bg-amber text-navy text-sm font-semibold rounded-xl px-4 py-3 flex items-center gap-2 mb-4">
            <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="flex-1">{notice}</span>
            <button aria-label="Dismiss" onClick={() => setNotice(null)}><X className="w-5 h-5" /></button>
          </div>
        )}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">{user?.name}</h1>
            <p className="text-white/70 text-sm">Vehicle {user?.vehicleId}</p>
          </div>
          <button aria-label="Sign out" onClick={logout} className="w-11 h-11 bg-white/10 rounded-xl flex items-center justify-center">
            <LogOut className="w-5 h-5" />
          </button>
        </div>
        <div className="flex items-center gap-3 mt-5">
          <button role="switch" aria-checked={Boolean(available)} disabled={available === null} onClick={toggleAvailability}
            className={clsx("text-sm font-semibold px-4 py-2.5 rounded-xl", available ? "bg-green-600" : "bg-white/15")}>
            {available ? "On shift" : "Off shift"}
          </button>
          <Link to="/route" className="ml-auto bg-amber text-navy text-sm font-semibold px-4 py-2.5 rounded-xl flex items-center gap-2">
            <MapPin className="w-4 h-4" aria-hidden="true" /> Route map
          </Link>
        </div>
      </header>

      <main className="px-4 py-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-600 px-1">
          Today’s manifest: {open.length} to do, {list.length - open.length} finished
        </h2>
        {error && <p role="alert" className="text-red-700 text-sm px-1">{error}</p>}
        {!deliveries ? (!error && <p className="text-center text-slate-500 py-8">Loading deliveries…</p>) : list.length === 0 ? (
          <p className="text-center text-slate-600 py-8">
            {available ? "No deliveries yet. New ones appear here by themselves." : "You are off shift. Switch to “On shift” to receive deliveries."}
          </p>
        ) : [...open, ...list.filter((d) => !isOpen(d))].map((d) => (
          <Link key={d.id} to={`/delivery/${d.id}`} className={clsx("card flex items-center gap-4", !isOpen(d) && "opacity-70")}>
            <span className="w-10 h-10 bg-navy/10 text-navy rounded-xl flex items-center justify-center font-bold shrink-0">{d.sequence}</span>
            <span className="flex-1 min-w-0">
              <span className="block font-semibold truncate">{d.recipientName}</span>
              <span className="block text-sm text-slate-600 truncate">{d.address}</span>
              {d.priority === "HIGH" && isOpen(d) && <span className="text-xs font-semibold text-red-700">High priority</span>}
            </span>
            <span className={clsx("text-xs font-semibold px-2.5 py-1 rounded-full shrink-0", STATUS[d.status].badge)}>{STATUS[d.status].label}</span>
          </Link>
        ))}
      </main>
    </div>
  );
}
