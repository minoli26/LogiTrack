import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { MapContainer, Marker, Polyline, Popup, TileLayer } from "react-leaflet";
import { ArrowLeft } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { TILE_CREDIT, TILE_URL, badge } from "../lib/leaflet";
import { STATUS } from "../lib/status";
import { useSocketEvent } from "../lib/useSocketEvent";

export default function RouteMapPage() {
  const [route, setRoute] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    api.get("/driver/route")
      .then(({ data }) => { setRoute(data); setError(""); })
      .catch((err) => { setRoute(null); setError(errorMessage(err, "Could not load the route")); });
  }, []);
  useEffect(load, [load]);
  useSocketEvent("route_change", load);
  useSocketEvent("connect", load);

  const points = route?.stops.map((s) => [s.lat, s.lng]) ?? [];

  return (
    <div className="h-screen flex flex-col">
      <header className="bg-navy text-white px-5 pt-8 pb-5">
        <Link to="/" className="inline-flex items-center gap-2 text-white/80 mb-3"><ArrowLeft className="w-5 h-5" aria-hidden="true" /> Manifest</Link>
        <h1 className="text-xl font-bold">Today’s route</h1>
        {route && <p className="text-white/70 text-sm mt-1">{route.stops.length} stops, {route.totalDistanceKm} km, about {route.totalEstimatedMinutes} min</p>}
      </header>
      {!route ? <p className="p-8 text-center text-slate-600">{error || "Loading route…"}</p> : (
        <MapContainer key={route.rosRouteId} className="flex-1 isolate"
          {...(points.length > 1 ? { bounds: points, boundsOptions: { padding: [40, 40] } } : { center: points[0], zoom: 14 })}>
          <TileLayer url={TILE_URL} attribution={TILE_CREDIT} />
          <Polyline positions={points} color="#1E3A5F" weight={3} dashArray="6 4" />
          {route.stops.map((s) => (
            <Marker key={s.orderId} position={[s.lat, s.lng]} icon={badge(s.sequence, s.priority === "HIGH" ? "#B91C1C" : STATUS[s.status].color)}>
              <Popup>
                <strong>{s.recipientName}</strong><br />{s.address}<br />{STATUS[s.status].label}, about {s.etaMinutes} min from depot<br />
                <Link to={`/delivery/${s.deliveryId}`}>Open delivery</Link>
              </Popup>
            </Marker>
          ))}
        </MapContainer>
      )}
    </div>
  );
}
