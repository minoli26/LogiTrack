import { useEffect } from "react";
import api from "./api";

const INTERVAL_MS = 10000;

/** Share the phone's position with waiting clients, only while packages are on board. */
export function useLocationSharing(active) {
  useEffect(() => {
    if (!active || !navigator.geolocation) return undefined;
    let last = 0;
    const watch = navigator.geolocation.watchPosition(({ coords }) => {
      if (Date.now() - last < INTERVAL_MS) return;
      last = Date.now();
      api.post("/driver/location", { lat: coords.latitude, lng: coords.longitude }).catch(() => {});
    }, () => { /* permission refused: deliveries work without it */ }, { enableHighAccuracy: true });
    return () => navigator.geolocation.clearWatch(watch);
  }, [active]);
}
