import React from "react";
import ReactDOM from "react-dom/client";
import { Toaster } from "react-hot-toast";
import App from "./App";
import "./index.css";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
    <Toaster
      position="top-right"
      toastOptions={{
        duration: 4000,
        style: { fontFamily: "Inter, sans-serif", fontSize: "14px" },
        success: { style: { background: "#1E3A5F", color: "#fff" } },
        error:   { style: { background: "#DC2626", color: "#fff" } },
      }}
    />
  </React.StrictMode>
);
