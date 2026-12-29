import { useEffect } from "react";
import { useMap } from "react-leaflet";

/** Redraws the map when its card changes size, for example as the timeline grows. */
export default function FitToContainer() {
  const map = useMap();
  useEffect(() => {
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);
  return null;
}
