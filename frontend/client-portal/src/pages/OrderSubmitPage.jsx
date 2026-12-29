import React, { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import { CheckCircle, ChevronLeft, ChevronRight } from "lucide-react";
import api, { errorMessage } from "../lib/api";

const STEPS = ["Pickup", "Delivery", "Review"];
const PHONE = "\\+?[0-9 \\(\\)\\-]{7,20}";

function Field({ label, children }) {
  return <label className="block"><span className="label">{label}</span>{children}</label>;
}

export default function OrderSubmitPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [loading, setLoading] = useState(false);
  // One key per form: pressing submit again after a lost reply cannot create a second order
  const idempotencyKey = useRef(crypto.randomUUID());
  const [form, setForm] = useState({
    pickupAddress: "", pickupContact: "", weight: "1kg", priority: "NORMAL",
    deliveryAddress: "", recipientName: "", recipientPhone: "", notes: "",
  });
  const bind = (key) => ({ value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) });

  // The browser checks the visible fields before this runs
  async function handleSubmit(e) {
    e.preventDefault();
    if (step < STEPS.length - 1) return setStep(step + 1);
    setLoading(true);
    try {
      const { data } = await api.post("/portal/orders", form, { headers: { "Idempotency-Key": idempotencyKey.current } });
      toast.success("Order submitted");
      navigate(`/orders/${data.orderId}/track`);
    } catch (err) {
      toast.error(errorMessage(err, "Could not submit the order"));
      setLoading(false);
    }
  }

  const review = [
    ["Pickup", form.pickupAddress], ["Pickup contact", form.pickupContact], ["Weight", form.weight],
    ["Priority", form.priority === "HIGH" ? "High" : "Normal"], ["Recipient", form.recipientName],
    ["Phone", form.recipientPhone], ["Deliver to", form.deliveryAddress], ["Notes", form.notes],
  ].filter(([, value]) => value);

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <h1 className="text-2xl font-bold">New delivery order</h1>
      <ol className="flex gap-6 text-sm font-medium">
        {STEPS.map((label, i) => (
          <li key={label} aria-current={i === step ? "step" : undefined}
            className={`flex items-center gap-2 ${i <= step ? "text-navy" : "text-slate-500"}`}>
            <span className={`w-7 h-7 rounded-full flex items-center justify-center text-xs ${i <= step ? "bg-navy text-white" : "bg-slate-200"}`}>
              {i < step ? <CheckCircle className="w-4 h-4" aria-label="Completed" /> : i + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>

      <form onSubmit={handleSubmit} className="card space-y-4">
        {step === 0 && (
          <>
            <Field label="Pickup address">
              <input className="input" placeholder="123 Main Street, Colombo 7" required minLength={5} maxLength={300} {...bind("pickupAddress")} />
            </Field>
            <Field label="Pickup contact number (optional)">
              <input className="input" type="tel" pattern={PHONE} title="7 to 20 digits" placeholder="077 123 4567" {...bind("pickupContact")} />
            </Field>
            <div className="grid sm:grid-cols-2 gap-4">
              <Field label="Package weight">
                <select className="input" {...bind("weight")}>
                  {["0.5kg", "1kg", "2kg", "5kg", "10kg", "20kg+"].map((w) => <option key={w}>{w}</option>)}
                </select>
              </Field>
              <Field label="Priority">
                <select className="input" {...bind("priority")}>
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">High – delivered first</option>
                </select>
              </Field>
            </div>
          </>
        )}
        {step === 1 && (
          <>
            <Field label="Recipient name">
              <input className="input" placeholder="Nimal Perera" required minLength={2} maxLength={100} {...bind("recipientName")} />
            </Field>
            <Field label="Recipient phone">
              <input className="input" type="tel" required pattern={PHONE} title="7 to 20 digits" placeholder="077 123 4567" {...bind("recipientPhone")} />
            </Field>
            <Field label="Delivery address">
              <input className="input" placeholder="45 Galle Road, Dehiwala" required minLength={5} maxLength={300} {...bind("deliveryAddress")} />
            </Field>
            <Field label="Notes for the driver (optional)">
              <textarea className="input h-24 resize-none" maxLength={500} {...bind("notes")} />
            </Field>
          </>
        )}
        {step === 2 && (
          <dl className="divide-y divide-slate-100 text-sm">
            {review.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-6 py-2.5">
                <dt className="text-slate-600">{label}</dt>
                <dd className="font-medium text-right break-words min-w-0">{value}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="flex justify-between pt-2">
          <button type="button" className="btn-secondary flex items-center gap-2" disabled={step === 0 || loading} onClick={() => setStep(step - 1)}>
            <ChevronLeft className="w-4 h-4" aria-hidden="true" /> Back
          </button>
          <button type="submit" className="btn-primary flex items-center gap-2" disabled={loading}>
            {step < 2 ? "Continue" : loading ? "Submitting…" : "Submit order"} <ChevronRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  );
}
