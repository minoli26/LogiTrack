import React from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { useAuthStore } from "./store/authStore";

import LoginPage        from "./pages/LoginPage";
import RegisterPage     from "./pages/RegisterPage";
import ManifestPage     from "./pages/ManifestPage";
import DeliveryPage     from "./pages/DeliveryPage";
import RouteMapPage     from "./pages/RouteMapPage";

function Guard({ children }) {
  const token = useAuthStore((s) => s.token);
  return token ? children : <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/" element={<Guard><ManifestPage /></Guard>} />
        <Route path="/delivery/:id" element={<Guard><DeliveryPage /></Guard>} />
        <Route path="/route" element={<Guard><RouteMapPage /></Guard>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
