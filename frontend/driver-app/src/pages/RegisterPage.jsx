import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import api, { errorMessage } from "../lib/api";

const FIELDS = [
  { key: "name", label: "Full name", minLength: 2 },
  { key: "email", label: "Email", type: "email" },
  { key: "password", label: "Password (at least 8 characters)", type: "password", minLength: 8, maxLength: 72 },
  { key: "vehicleId", label: "Vehicle number", minLength: 2 },
  { key: "inviteCode", label: "Invite code from your dispatcher" },
];

export default function RegisterPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: "", email: "", password: "", vehicleId: "", inviteCode: "" });
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setLoading(true);
    try {
      await api.post("/auth/register", { ...form, role: "driver" });
      toast.success("Account created. Please sign in.");
      navigate("/login");
    } catch (err) {
      toast.error(errorMessage(err, "Registration failed"));
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-navy flex flex-col items-center justify-center p-6">
      <h1 className="text-3xl font-bold text-white mb-6">LogiTrack</h1>
      <form onSubmit={handleSubmit} className="w-full max-w-sm bg-white rounded-3xl p-7 shadow-xl space-y-4">
        <h2 className="text-xl font-semibold">Driver registration</h2>
        {FIELDS.map(({ key, label, ...input }) => (
          <label key={key} className="block">
            <span className="block text-sm font-medium text-slate-600 mb-1.5">{label}</span>
            <input className="input" required {...input} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
          </label>
        ))}
        <button type="submit" className="btn-primary" disabled={loading}>{loading ? "Creating account…" : "Create account"}</button>
        <p className="text-center text-sm"><Link to="/login" className="text-navy underline">Back to sign in</Link></p>
      </form>
    </div>
  );
}
