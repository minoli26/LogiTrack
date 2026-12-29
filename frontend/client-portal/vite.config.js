import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The proxies need docker-compose.dev.yml, which exposes the backend locally.
// changeOrigin plus the fixed Origin header match the backend's allowed origins.
const origin = "https://localhost:3443";
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:4000", headers: { origin }, rewrite: (path) => path.replace(/^\/api/, ""),
      },
      "/socket.io": { target: "http://localhost:5002", ws: true, headers: { origin } },
    },
  },
});
