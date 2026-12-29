import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { Truck } from "lucide-react";
import api, { errorMessage } from "../lib/api";

export default function RegisterPage() {
  const [form, setForm]   = useState({ name: "", email: "", password: "", companyName: "" });
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    try {
      await api.post("/auth/register", { ...form, role: "client" });
      toast.success("Account created! Please sign in.");
      navigate("/login");
    } catch (err) {
      toast.error(errorMessage(err, "Registration failed"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <div className="inline-flex items-center justify-center w-14 h-14 bg-navy rounded-2xl mb-4">
            <Truck className="text-white w-7 h-7" />
          </div>
          <h1 className="text-2xl font-bold text-navy">LogiTrack</h1>
          <p className="text-slate-500 text-sm mt-1">Create your account</p>
        </div>
        <div className="card">
          <h2 className="text-xl font-semibold text-slate-800 mb-6">Register as a client</h2>
          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block"><span className="label">Full name</span>
              <input className="input" placeholder="Jane Doe" value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </label>
            <label className="block"><span className="label">Company name</span>
              <input className="input" placeholder="My Shop (Pvt) Ltd" value={form.companyName}
                onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
            </label>
            <label className="block"><span className="label">Email address</span>
              <input type="email" className="input" placeholder="you@company.com" value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })} required />
            </label>
            <label className="block"><span className="label">Password</span>
              <input type="password" className="input" placeholder="Min 8 characters" value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })} required minLength={8} />
            </label>
            <button type="submit" className="btn-primary w-full mt-2" disabled={loading}>
              {loading ? "Creating account…" : "Create account"}
            </button>
          </form>
          <p className="text-center text-sm text-slate-500 mt-6">
            Already have an account?{" "}
            <Link to="/login" className="text-navy font-medium hover:underline">Sign in</Link>
          </p>
        </div>
      </div>
    </div>
  );
}
