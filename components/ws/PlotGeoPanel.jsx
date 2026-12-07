"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { Alert } from "@/components/ui";
import PasswordConfirmModal from "@/components/ws/PasswordConfirmModal";
import { GEOM_SOURCE_LABELS } from "@/lib/geo";
import { dateTimeFmt } from "@/lib/format";

// What the owner of an erf said they will build, and the mapped shape of the erf,
// for the plot details modal. Staff with plots:manage can unlock the owner's
// details for one more round of changes, or lock them again.

const STATE_LABELS = {
  OPEN: "Not submitted yet — the member can still edit",
  LOCKED: "Submitted and locked — the member cannot change it",
  UNLOCKED: "Opened again by staff — the member can amend and resubmit",
};

export default function PlotGeoPanel({ plot, canManage, onChanged }) {
  const [detail, setDetail] = useState(null);
  const [state, setState] = useState("OPEN");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [pending, setPending] = useState(null); // { kind, payload }

  useEffect(() => {
    let live = true;
    api.get(`/api/plots/${plot.id}/owner-details`).then((res) => {
      if (!live) return;
      setDetail(res.detail);
      setState(res.state);
    }).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [plot.id]);

  const g = plot.geometry;

  async function confirmed(confirmToken) {
    const { kind, payload } = pending;
    setBusy(true);
    setError(null);
    try {
      const res = await api.put(`/api/plots/${plot.id}/owner-details`, { ...payload, confirmToken });
      setState(res.state);
      setNotice(kind === "UNLOCK_DETAILS" ? "The member can now amend their details once more." : "Saved.");
      setPending(null);
      onChanged?.();
    } catch (e) {
      setPending(null);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const b = detail?.building;

  return (
    <div className="space-y-3 border-t border-gray-100 pt-3">
      {error && <Alert type="error" onClose={() => setError(null)}>{error}</Alert>}
      {notice && <Alert type="success" onClose={() => setNotice(null)}>{notice}</Alert>}

      <dl className="space-y-2 text-sm">
        <div className="flex justify-between gap-4">
          <dt className="text-gray-500">Mapped shape</dt>
          <dd className="font-medium text-right">
            {g ? GEOM_SOURCE_LABELS[g.geomSource] : "Not mapped yet"}
            {g && <span className="block text-xs font-normal text-gray-500">{Math.round(g.areaSqmMapped)} m² as mapped{g.geomVerifiedAt ? ` · verified ${dateTimeFmt(g.geomVerifiedAt)}` : ""}</span>}
          </dd>
        </div>
        <div className="flex justify-between gap-4">
          <dt className="text-gray-500">Owner&apos;s details</dt>
          <dd className="font-medium text-right">{STATE_LABELS[state]}</dd>
        </div>
        {b && (
          <div className="flex justify-between gap-4">
            <dt className="text-gray-500">Planned house</dt>
            <dd className="text-right">{b.widthM} × {b.depthM} m · {b.storeys} storey{b.storeys > 1 ? "s" : ""} · {b.roof.toLowerCase()} roof{b.use ? ` · ${b.use}` : ""}</dd>
          </div>
        )}
        {detail?.notes && <p className="rounded-lg bg-gray-50 p-2 text-xs text-gray-600">{detail.notes}</p>}
      </dl>

      {canManage && (
        <div className="flex flex-wrap gap-2">
          {state === "LOCKED" && <button className="btn-outline btn-sm" disabled={busy} onClick={() => setPending({ kind: "UNLOCK_DETAILS", payload: { action: "UNLOCK", note: "" } })}>Let the member amend their details</button>}
          {state === "UNLOCKED" && <button className="btn-outline btn-sm" disabled={busy} onClick={() => setPending({ kind: "LOCK_DETAILS", payload: { action: "LOCK" } })}>Lock the details again</button>}
        </div>
      )}

      <PasswordConfirmModal
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirmed={confirmed}
        title="Confirm this change"
        description={
          pending?.kind === "UNLOCK_DETAILS" ? `This lets the member change their details for plot ${plot.number} once more.`
            : "Re-enter your password to continue."
        }
      />
    </div>
  );
}
