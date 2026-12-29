import { io } from "socket.io-client";

let socket = null;

/** One shared connection per signed-in session. */
export function getSocket(token) {
  socket ??= io({ transports: ["websocket"], auth: { token } });
  return socket;
}

export function disconnectSocket() {
  socket?.disconnect();
  socket = null;
}
