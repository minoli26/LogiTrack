import React from "react";
import { NavLink, Outlet } from "react-router-dom";
import clsx from "clsx";
import { LayoutDashboard, LogOut, Plus, Truck } from "lucide-react";
import { useAuthStore } from "../store/authStore";

const NAV_ITEMS = [
  { label: "Dashboard", path: "/", icon: LayoutDashboard },
  { label: "New order", path: "/orders/new", icon: Plus },
];

export default function Layout() {
  const { user, logout } = useAuthStore();
  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      <aside className="bg-navy text-white flex md:flex-col md:w-60 shrink-0 items-center md:items-stretch md:min-h-screen">
        <div className="flex items-center gap-3 px-4 md:px-6 py-4 md:py-5 md:border-b border-white/10">
          <Truck className="w-5 h-5" aria-hidden="true" />
          <span className="font-bold text-lg tracking-tight hidden sm:inline">LogiTrack</span>
        </div>
        <nav className="flex-1 flex md:flex-col gap-1 px-3 md:py-4">
          {NAV_ITEMS.map(({ label, path, icon: Icon }) => (
            <NavLink key={path} to={path} end className={({ isActive }) => clsx(
              "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors",
              isActive ? "bg-white/15 text-white" : "text-white/70 hover:bg-white/10 hover:text-white")}>
              <Icon className="w-4 h-4" aria-hidden="true" /> {label}
            </NavLink>
          ))}
        </nav>
        <div className="px-4 py-4 md:border-t border-white/10 flex md:block items-center gap-3">
          <div className="hidden md:block mb-3 min-w-0">
            <p className="text-sm font-medium truncate">{user?.name}</p>
            <p className="text-xs text-white/60 truncate">{user?.companyName || user?.email}</p>
          </div>
          <button onClick={logout} className="flex items-center gap-2 text-white/70 hover:text-white text-sm">
            <LogOut className="w-4 h-4" aria-hidden="true" /> Sign out
          </button>
        </div>
      </aside>
      <main className="flex-1 min-w-0">
        <div className="max-w-6xl mx-auto p-4 md:p-8"><Outlet /></div>
      </main>
    </div>
  );
}
