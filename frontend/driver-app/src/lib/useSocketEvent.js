import { useEffect, useRef } from "react";
import { useAuthStore } from "../store/authStore";
import { getSocket } from "./socket";

/** Call `handler` whenever the server pushes `event` ("connect" fires on every reconnect). */
export function useSocketEvent(event, handler) {
  const token = useAuthStore((s) => s.token);
  const latest = useRef(handler);
  latest.current = handler;

  useEffect(() => {
    if (!token) return undefined;
    const socket = getSocket(token);
    const listener = (payload) => latest.current(payload);
    socket.on(event, listener);
    return () => socket.off(event, listener);
  }, [event, token]);
}
