import { create } from "zustand";
import { persist } from "zustand/middleware";
import { disconnectSocket } from "../lib/socket";

export const useAuthStore = create(
  persist(
    (set) => ({
      token: null,
      user: null,
      login: (token, user) => set({ token, user }),
      logout: () => {
        disconnectSocket();
        set({ token: null, user: null });
      },
    }),
    // Session storage: the token is gone once the browser tab is closed
    { name: "logitrack-driver", storage: { getItem: (k) => JSON.parse(sessionStorage.getItem(k)), setItem: (k, v) => sessionStorage.setItem(k, JSON.stringify(v)), removeItem: (k) => sessionStorage.removeItem(k) } }
  )
);
