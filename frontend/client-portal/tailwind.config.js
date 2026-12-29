/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,jsx,ts,tsx}"],
  theme: {
    extend: {
      colors: {
        navy:  { DEFAULT: "#1E3A5F", light: "#2A5080", dark: "#162C48" },
        amber: { DEFAULT: "#F59E0B", light: "#FCD34D", dark: "#D97706" },
        slate: { 50: "#f8fafc", 100: "#f1f5f9", 200: "#e2e8f0", 600: "#475569", 700: "#334155", 800: "#1e293b", 900: "#0f172a" },
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
      },
    },
  },
  plugins: [],
};
