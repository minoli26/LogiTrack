import React, { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import toast from "react-hot-toast";
import SignatureCanvas from "react-signature-canvas";
import clsx from "clsx";
import { ArrowLeft, Camera, PenLine, X } from "lucide-react";
import api, { errorMessage } from "../lib/api";
import { preparePhoto } from "../lib/photo";
import { STATUS } from "../lib/status";
import { useLocationSharing } from "../lib/useLocationSharing";

const REASONS = ["Recipient not available", "Wrong address", "Access denied", "Package refused", "Other"];

function Sheet({ title, onClose, children }) {
  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-end" role="dialog" aria-modal="true" aria-label={title}>
      <div className="bg-white w-full max-w-xl mx-auto rounded-t-3xl px-5 pt-5 pb-8 space-y-4 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold">{title}</h2>
          <button aria-label="Close" onClick={onClose} className="p-1 text-slate-600"><X className="w-6 h-6" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export default function DeliveryPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [delivery, setDelivery] = useState(null);
  const [error, setError] = useState("");
  const [sheet, setSheet] = useState(null); // "delivered" | "failed"
  const [proofType, setProofType] = useState("signature");
  const [photo, setPhoto] = useState(null);
  const [reason, setReason] = useState(REASONS[0]);
  const [otherReason, setOtherReason] = useState("");
  const [busy, setBusy] = useState(false);
  const signature = useRef(null);

  useEffect(() => {
    api.get(`/driver/deliveries/${id}`).then((res) => setDelivery(res.data))
      .catch((err) => setError(errorMessage(err, "Could not load this delivery")));
  }, [id]);

  const onBoard = ["PICKED_UP", "IN_TRANSIT"].includes(delivery?.status);
  useLocationSharing(onBoard);

  async function run(task) {
    setBusy(true);
    try {
      await task();
    } catch (err) {
      toast.error(errorMessage(err, "Could not save, please try again"));
    } finally {
      setBusy(false);
    }
  }
  const setStatus = async (status, extra = {}) => {
    const { data } = await api.patch(`/driver/deliveries/${id}/status`, { status, ...extra });
    setDelivery(data);
  };

  const confirmDelivery = () => {
    if (proofType === "signature" && signature.current.isEmpty()) return toast.error("Please capture a signature");
    if (proofType === "photo" && !photo) return toast.error("Please take a photo");
    const image = proofType === "photo" ? photo : signature.current.toDataURL("image/png");
    return run(async () => {
      await api.post(`/driver/deliveries/${id}/proof`, { proofType, image });
      await setStatus("DELIVERED");
      toast.success("Delivery confirmed");
      navigate("/");
    });
  };

  const confirmFailure = () => {
    const failureReason = reason === "Other" ? otherReason.trim() : reason;
    if (failureReason.length < 3) return toast.error("Please describe the reason");
    return run(async () => {
      await setStatus("FAILED", { failureReason });
      toast("Marked as failed");
      navigate("/");
    });
  };

  async function choosePhoto(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setPhoto(await preparePhoto(file));
    } catch {
      toast.error("This file is not a readable image");
    }
  }

  if (!delivery) return <p className={clsx("p-8 text-center", error ? "text-red-700" : "text-slate-500")}>{error || "Loading…"}</p>;

  const rows = [
    ["Order", <span className="font-mono">{delivery.orderId.slice(-8).toUpperCase()}</span>],
    ["Collect from", delivery.pickupAddress], ["Weight", delivery.weight],
    ["Phone", delivery.recipientPhone && <a className="text-navy underline" href={`tel:${delivery.recipientPhone}`}>{delivery.recipientPhone}</a>],
    ["Notes", delivery.notes], ["Reason", delivery.failureReason],
  ].filter(([, value]) => value);

  return (
    <div className="min-h-screen max-w-xl mx-auto">
      <header className="bg-navy text-white px-5 pt-8 pb-6">
        <Link to="/" className="inline-flex items-center gap-2 text-white/80 mb-4"><ArrowLeft className="w-5 h-5" aria-hidden="true" /> Manifest</Link>
        <p className="text-white/70 text-sm">Stop {delivery.sequence}{delivery.priority === "HIGH" && ", high priority"}</p>
        <h1 className="text-2xl font-bold mt-1">{delivery.recipientName}</h1>
        <p className="text-white/80 text-sm mt-1">{delivery.address}</p>
      </header>

      <main className="px-4 py-5 space-y-4">
        <div className="card text-sm">
          <span className={clsx("text-xs font-semibold px-2.5 py-1 rounded-full", STATUS[delivery.status].badge)}>{STATUS[delivery.status].label}</span>
          <dl className="mt-3 space-y-2">
            {rows.map(([label, value]) => (
              <div key={label} className="flex justify-between gap-6"><dt className="text-slate-600">{label}</dt><dd className="text-right min-w-0 break-words">{value}</dd></div>
            ))}
          </dl>
        </div>
        {delivery.status === "PENDING" && (
          <button className="btn-primary" disabled={busy} onClick={() => run(() => setStatus("PICKED_UP"))}>Package collected</button>
        )}
        {delivery.status === "PICKED_UP" && (
          <button className="btn-primary" disabled={busy} onClick={() => run(() => setStatus("IN_TRANSIT"))}>Start driving to recipient</button>
        )}
        {onBoard && (
          <div className="grid grid-cols-2 gap-3">
            <button className="btn-danger" disabled={busy} onClick={() => setSheet("failed")}>Failed</button>
            <button className="btn-success" disabled={busy} onClick={() => setSheet("delivered")}>Delivered</button>
          </div>
        )}
      </main>

      {sheet === "delivered" && (
        <Sheet title="Proof of delivery" onClose={() => setSheet(null)}>
          <div className="flex gap-2">
            {[["signature", "Signature", PenLine], ["photo", "Photo", Camera]].map(([type, label, Icon]) => (
              <button key={type} aria-pressed={proofType === type} onClick={() => setProofType(type)}
                className={clsx("flex-1 py-3 rounded-xl text-sm font-semibold", proofType === type ? "bg-navy text-white" : "bg-slate-100 text-slate-700")}>
                <Icon className="w-4 h-4 inline mr-1.5" aria-hidden="true" />{label}
              </button>
            ))}
          </div>
          {proofType === "signature" ? (
            <div className="border-2 border-slate-200 rounded-2xl overflow-hidden">
              <SignatureCanvas ref={signature} backgroundColor="#f8fafc" canvasProps={{ className: "w-full h-52 block touch-none", "aria-label": "Signature area" }} />
              <button onClick={() => signature.current?.clear()} className="w-full text-sm text-slate-600 py-2.5 border-t border-slate-200">Clear</button>
            </div>
          ) : (
            <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 rounded-2xl p-5 min-h-52 cursor-pointer">
              {photo ? <img src={photo} alt="Selected proof" className="max-h-60 rounded-lg" /> : <Camera className="w-10 h-10 text-slate-400" aria-hidden="true" />}
              <span className="text-sm text-slate-600 mt-2">{photo ? "Tap to replace" : "Take or choose a photo"}</span>
              <input type="file" accept="image/*" capture="environment" onChange={choosePhoto} className="sr-only" />
            </label>
          )}
          <button onClick={confirmDelivery} className="btn-success" disabled={busy}>{busy ? "Saving…" : "Confirm delivery"}</button>
        </Sheet>
      )}
      {sheet === "failed" && (
        <Sheet title="Why did the delivery fail?" onClose={() => setSheet(null)}>
          <fieldset className="space-y-2">
            {REASONS.map((r) => (
              <label key={r} className={clsx("flex items-center gap-3 px-4 py-3 rounded-xl text-sm border", reason === r ? "border-red-600 bg-red-50 font-semibold" : "border-slate-200")}>
                <input type="radio" name="reason" checked={reason === r} onChange={() => setReason(r)} /> {r}
              </label>
            ))}
          </fieldset>
          {reason === "Other" && <input className="input" aria-label="Reason" placeholder="Describe the reason" maxLength={300} value={otherReason} onChange={(e) => setOtherReason(e.target.value)} />}
          <button onClick={confirmFailure} className="btn-danger" disabled={busy}>{busy ? "Saving…" : "Submit"}</button>
        </Sheet>
      )}
    </div>
  );
}
