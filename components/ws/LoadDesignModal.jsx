"use client";

import { useState } from "react";
import { api } from "@/lib/api-client";
import { Modal, Alert } from "@/components/ui";
import PasswordConfirmModal from "@/components/ws/PasswordConfirmModal";

// One press loads the layout traced from the hand-drawn survey plan. The shapes ship
// with the app, so there is nothing to upload; the first press is a dry run that
// reports what will change, and writing needs a password confirmation.
export default function LoadDesignModal({ open, onClose, onDone }) {
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState(null);

  async function dryRun() {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const res = await api.post("/api/geo/load-design", { write: false });
      setReport(res.report);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function write(confirmToken) {
    setError(null);
    try {
      const res = await api.post("/api/geo/load-design", { write: true, confirmToken });
      setDone(res.report);
      setConfirming(false);
      onDone?.();
    } catch (e) {
      setConfirming(false);
      setError(e.message);
    }
  }

  const r = report || done;

  return (
    <Modal open={open} onClose={onClose} title="Load the traced site design" wide>
      <div className="space-y-4">
        {error && <Alert type="error" onClose={() => setError(null)}>{error}</Alert>}
        {done && <Alert type="success">Loaded {done.erven} unnumbered erven, {done.roads} roads and the site outline.</Alert>}
        <p className="text-sm text-gray-600">
          This lays the traced layout plan over the map: every erf arrives as a blank shape with no number, plus the roads,
          free space, the dam and the farm outline. No plot is created, deleted or resized, and an erf that already has a
          shape keeps it. Click each blank shape on the map afterwards to type in its plot number.
        </p>
        {r && (
          <div className="rounded-lg border border-gray-200 p-3 text-sm space-y-2">
            <p><strong>{r.erven}</strong> traced erven · {r.standardPlots} of them measure close to 800 m² · the rest run {r.smallest}–{r.largest} m².</p>
            <p><strong>{r.roads}</strong> roads ({r.roadWidthsM?.length ? `${r.roadWidthsM[0]}–${r.roadWidthsM[1]} m` : "—"} wide) · {r.openSpaces} free space · {r.dams} dam.</p>
            {r.boundaryHa != null && <p>Farm outline: {r.boundarySides} sides, about {r.boundaryHa} ha.</p>}
            <p className="text-gray-600">
              Replaces {r.replacesUnnumbered} unnumbered shape{r.replacesUnnumbered === 1 ? "" : "s"} still waiting to be labelled and {r.replacesDesignElements} element{r.replacesDesignElements === 1 ? "" : "s"} from an earlier design load.
              Roads, dams and free space drawn by hand are kept. {r.mappedErvenKept} mapped erf shape{r.mappedErvenKept === 1 ? "" : "s"} untouched.
            </p>
            {r.boundaryWritten && <p className="text-forest-800">The farm outline will be replaced with the traced one.</p>}
            {r.boundarySkipped && <p className="text-amber-800">The farm outline will not be changed — only the Main Administrator may move it.</p>}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Close</button>
          <button type="button" className="btn-outline" disabled={busy} onClick={dryRun}>{busy ? "Checking…" : r ? "Check again" : "See what it will do"}</button>
          <button type="button" className="btn-primary" disabled={!report || busy} onClick={() => setConfirming(true)}>Load the design</button>
        </div>
      </div>
      <PasswordConfirmModal
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirmed={write}
        title="Confirm loading the design"
        description="This replaces the traced shapes on the River Edge map with the layout plan. Plots and their saved shapes are not touched."
      />
    </Modal>
  );
}
