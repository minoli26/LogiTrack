import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuthStore } from "../store/authStore";
import toast from "react-hot-toast";
import { Truck } from "lucide-react";
import api, { errorMessage } from "../lib/api";

export default function LoginPage() {
  const [form, setForm]     = useState({ email: "", password: "" });
  const [loading, setLoading] = useState(false);
  const { login } = useAuthStore();
  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    try {
      const { data } = await api.post("/auth/login", form);
      if (data.user.role !== "driver") {
        toast.error("This app is for drivers only. Use the Client Portal.");
        return;
      }
      login(data.token, data.user);
      toast.success(`Ready to deliver, ${data.user.name.split(" ")[0]}!`);
      navigate("/");
    } catch (err) {
      toast.error(errorMessage(err, "Login failed"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-navy flex flex-col items-center justify-center p-6">
      <div className="w-16 h-16 bg-white/10 rounded-3xl flex items-center justify-center mb-4">
        <Truck className="text-white w-8 h-8" />
      </div>
      <h1 className="text-3xl font-bold text-white mb-1">LogiTrack</h1>
      <p className="text-white/50 text-sm mb-10">Driver App</p>

      <div className="w-full max-w-sm bg-white rounded-3xl p-7 shadow-xl">
        <h2 className="text-xl font-semibold text-slate-800 mb-5">Start your shift</h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          <label className="block"><span className="block text-sm font-medium text-slate-600 mb-1.5">Email</span>
            <input type="email" className="input" placeholder="driver@logitrack.example"
              value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
          </label>
          <label className="block"><span className="block text-sm font-medium text-slate-600 mb-1.5">Password</span>
            <input type="password" className="input" placeholder="••••••••"
              value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
          </label>
          <button type="submit" className="btn-primary mt-2" disabled={loading}>
            {loading ? "Logging in…" : "Start Shift"}
          </button>
        </form>
        <p className="text-center text-sm text-slate-600 mt-5">
          New driver? <Link to="/register" className="text-navy font-medium underline">Register with an invite code</Link>
        </p>
      </div>
    </div>
  );
}
