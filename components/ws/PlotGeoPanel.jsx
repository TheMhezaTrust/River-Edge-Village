"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { Alert, Field } from "@/components/ui";
import PasswordConfirmModal from "@/components/ws/PasswordConfirmModal";
import { GEOM_SOURCE_LABELS } from "@/lib/geo";
import { dateTimeFmt } from "@/lib/format";

// Everything about where an erf is and what its owner said they will build, for
// the plot details modal. Staff with plots:manage can lock corner coordinates
// (which re-fits the whole map), undo a lock, enter or correct corners themselves,
// and unlock the owner's details for one more round of changes.

const STATE_LABELS = {
  OPEN: "Not submitted yet — the member can still edit",
  LOCKED: "Submitted and locked — the member cannot change it",
  UNLOCKED: "Opened again by staff — the member can amend and resubmit",
};

// "A, -33.066435, 27.772097, 3" per line; the accuracy is optional. Several lines
// with the same label are several readings of that corner.
function parseCornerText(text) {
  const by = new Map();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const parts = line.split(/[,\s]+/).filter(Boolean);
    if (parts.length < 3) throw new Error(`Line "${line}" needs a corner label, latitude and longitude.`);
    const [label, lat, lng, acc] = parts;
    const L = label.toUpperCase();
    if (!by.has(L)) by.set(L, []);
    by.get(L).push({ lat: Number(lat), lng: Number(lng), accuracyM: acc != null ? Number(acc) : null, at: new Date().toISOString() });
  }
  return [...by].map(([label, readings]) => ({ label, readings }));
}

function cornersToText(corners) {
  return (corners || []).flatMap((c) => c.readings.map((r) => `${c.label}, ${r.lat}, ${r.lng}${r.accuracyM != null ? `, ${r.accuracyM}` : ""}`)).join("\n");
}

export default function PlotGeoPanel({ plot, canManage, onChanged }) {
  const [detail, setDetail] = useState(null);
  const [state, setState] = useState("OPEN");
  const [cornerText, setCornerText] = useState("");
  const [check, setCheck] = useState(null);
  const [override, setOverride] = useState("");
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
      setCornerText(cornersToText(res.detail?.corners));
    }).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [plot.id]);

  const g = plot.geometry;
  const coordsLocked = Boolean(detail?.coordsLockedAt);

  async function runCheck() {
    setBusy(true);
    setError(null);
    try {
      const corners = cornerText.trim() ? parseCornerText(cornerText) : undefined;
      const res = await api.post(`/api/plots/${plot.id}/coordinates`, { check: true, corners });
      setCheck(res.check);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function confirmed(confirmToken) {
    const { kind, payload } = pending;
    setError(null);
    try {
      if (kind === "LOCK_COORDS") {
        const res = await api.post(`/api/plots/${plot.id}/coordinates`, { ...payload, confirmToken });
        if (!res.locked) {
          setCheck(res.check);
          throw new Error(res.error);
        }
        setNotice(`Corners locked. The map was re-fitted to ${res.fit.plotsUsed} locked plot${res.fit.plotsUsed === 1 ? "" : "s"} (RMS ${res.fit.rmsM} m).`);
      } else if (kind === "UNLOCK_COORDS") {
        await api.del(`/api/plots/${plot.id}/coordinates?confirmToken=${encodeURIComponent(confirmToken)}`);
        setNotice("Lock undone. The plot is back to its derived shape and the map was re-fitted.");
      } else {
        const res = await api.put(`/api/plots/${plot.id}/owner-details`, { ...payload, confirmToken });
        setState(res.state);
        setNotice(kind === "UNLOCK_DETAILS" ? "The member can now amend their details once more." : "Saved.");
      }
      setPending(null);
      onChanged?.();
    } catch (e) {
      setPending(null);
      setError(e.message);
    }
  }

  function lockCorners() {
    let corners;
    try {
      corners = cornerText.trim() ? parseCornerText(cornerText) : undefined;
    } catch (e) {
      setError(e.message);
      return;
    }
    const payload = { corners };
    if (check && !check.passes) {
      if (!override.trim()) {
        setError("These corners miss the GPS standard. Give the reason for locking them anyway, or take more readings.");
        return;
      }
      payload.override = override.trim();
    }
    setPending({ kind: "LOCK_COORDS", payload });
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
            {g && <span className="block text-xs font-normal text-gray-500">{Math.round(g.areaSqmMapped)} m² as mapped{g.geomVerifiedAt ? ` · locked ${dateTimeFmt(g.geomVerifiedAt)}` : ""}</span>}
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

      <div className="rounded-lg border border-gray-200 p-3 space-y-2">
        <p className="text-sm font-semibold text-gray-800">Corner coordinates {coordsLocked ? "· locked" : detail?.corners?.length ? "· entered, awaiting lock" : ""}</p>
        <p className="text-xs text-gray-500">
          One reading per line: corner label, latitude, longitude, and the phone&apos;s accuracy in metres. The standard is three readings per corner that agree within 5 m, at 5 m accuracy or better.
          {coordsLocked ? " These corners are locked: the member can no longer change them; locking new ones here replaces them and re-fits the map." : ""}
        </p>
        {canManage ? (
          <>
            <Field label="Readings">
              <textarea className="input font-mono text-xs" rows={6} value={cornerText} onChange={(e) => { setCornerText(e.target.value); setCheck(null); }} placeholder={"A, -33.066435, 27.772097, 3\nA, -33.066437, 27.772095, 4"} />
            </Field>
            {check && (
              <div className="text-xs space-y-1">
                <table className="table-base text-xs">
                  <thead><tr><th>Corner</th><th>Readings</th><th>Spread</th><th>Worst accuracy</th><th></th></tr></thead>
                  <tbody>
                    {check.stats.map((s) => (
                      <tr key={s.label}>
                        <td>{s.label}</td><td>{s.n}</td>
                        <td>{s.spreadM != null ? `${s.spreadM.toFixed(1)} m` : "-"}</td>
                        <td>{s.worstAccuracyM != null ? `${s.worstAccuracyM} m` : "not recorded"}</td>
                        <td>{s.ok ? "✓" : "✗"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {check.areaSqm != null && <p className="text-gray-600">Area from these corners: {check.areaSqm} m²{check.areaChangePct != null ? ` (${check.areaChangePct > 0 ? "+" : ""}${check.areaChangePct} % against the mapped shape)` : ""}.</p>}
                {check.problems.map((p) => <p key={p} className="text-red-700">{p}</p>)}
                {!check.passes && (
                  <Field label="Reason for locking below the standard (e.g. surveyor's peg, fence corner)">
                    <input className="input" value={override} onChange={(e) => setOverride(e.target.value)} />
                  </Field>
                )}
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <button className="btn-outline btn-sm" disabled={busy || !cornerText.trim()} onClick={runCheck}>Check corners</button>
              <button className="btn-primary btn-sm" disabled={busy || !check || !g} onClick={lockCorners}>Lock corners and re-fit the map</button>
              {g?.geomSource === "GPS" && <button className="btn-ghost btn-sm text-red-600" disabled={busy} onClick={() => setPending({ kind: "UNLOCK_COORDS", payload: {} })}>Undo the lock</button>}
            </div>
          </>
        ) : (
          <pre className="rounded bg-gray-50 p-2 text-xs whitespace-pre-wrap">{cornerText || "No readings entered."}</pre>
        )}
      </div>

      <PasswordConfirmModal
        open={!!pending}
        onClose={() => setPending(null)}
        onConfirmed={confirmed}
        title="Confirm this change"
        description={
          pending?.kind === "LOCK_COORDS" ? `Locking these corners makes them plot ${plot.number}'s shape on every map and re-fits the rest of the estate to them. The member will not be able to change them.`
            : pending?.kind === "UNLOCK_COORDS" ? `This returns plot ${plot.number} to its derived shape and re-fits the map without it.`
              : pending?.kind === "UNLOCK_DETAILS" ? `This lets the member change their details for plot ${plot.number} once more. Their corner coordinates stay locked if they already are.`
                : "Re-enter your password to continue."
        }
      />
    </div>
  );
}
