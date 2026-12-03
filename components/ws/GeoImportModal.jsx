"use client";

import { useState } from "react";
import { api } from "@/lib/api-client";
import { Modal, Field, Alert } from "@/components/ui";
import PasswordConfirmModal from "@/components/ws/PasswordConfirmModal";

// Administrators load the site geometry here: the erven file and, optionally, the
// roads / dams / boundary file. The first press is always a dry run that shows the
// report; writing needs a password confirmation and re-fits the map afterwards.
export default function GeoImportModal({ open, onClose, onDone }) {
  const [erven, setErven] = useState(null);
  const [features, setFeatures] = useState(null);
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState(null);

  const readFile = (setter) => async (e) => {
    setReport(null);
    setError(null);
    const f = e.target.files?.[0];
    if (!f) return setter(null);
    try {
      setter(JSON.parse(await f.text()));
    } catch {
      setter(null);
      setError(`${f.name} is not a readable GeoJSON file.`);
    }
  };

  async function dryRun() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.post("/api/geo/import", { erven, features, write: false });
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
      const res = await api.post("/api/geo/import", { erven, features, write: true, confirmToken });
      setDone(res);
      setConfirming(false);
      onDone?.();
    } catch (e) {
      setConfirming(false);
      setError(e.message);
    }
  }

  const s = report?.summary;

  return (
    <Modal open={open} onClose={onClose} title="Import the site map" wide>
      <div className="space-y-4">
        {error && <Alert type="error" onClose={() => setError(null)}>{error}</Alert>}
        {done && <Alert type="success">Imported {done.report.summary.matched} erven. Map re-fitted: {done.fit.kind.toLowerCase()}, {done.fit.plotsUsed} GPS-locked plot(s).</Alert>}
        <p className="text-sm text-gray-600">
          Erven are matched by plot number. No plot is created or deleted, and an erf whose corners are locked by GPS or surveyed keeps its shape.
          Add any plot listed as &quot;not in the database&quot; with + Add Plot first, then import again.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Erven (GeoJSON)" required><input type="file" accept=".geojson,.json,application/geo+json,application/json" className="input cursor-pointer" onChange={readFile(setErven)} /></Field>
          <Field label="Roads, dams and boundary (GeoJSON, optional)"><input type="file" accept=".geojson,.json,application/geo+json,application/json" className="input cursor-pointer" onChange={readFile(setFeatures)} /></Field>
        </div>
        {s && (
          <div className="rounded-lg border border-gray-200 p-3 text-sm space-y-2">
            <p><strong>{s.matched}</strong> of {s.inFile} erven matched · {s.create} new shapes · {s.update} updated · {s.keptBetterSource} kept (GPS or surveyed) · {s.features} map features.</p>
            {report.unmatchedInFile.length > 0 && <p className="text-amber-800">In the file but not in the database ({report.unmatchedInFile.length}): {report.unmatchedInFile.join(", ")}</p>}
            {report.unmatchedInDb.length > 0 && <p className="text-amber-800">In the database but not in the file ({report.unmatchedInDb.length}): {report.unmatchedInDb.join(", ")}</p>}
            {report.areaWarnings.length > 0 && <p className="text-gray-600">{report.areaWarnings.length} erven differ from their sold size by more than 5 %: {report.areaWarnings.slice(0, 30).map((w) => `${w.number} (${w.diffPct > 0 ? "+" : ""}${w.diffPct} %)`).join(", ")}{report.areaWarnings.length > 30 ? " …" : ""}</p>}
            <p className="text-gray-600">Uncertain readings on the old plan now in the file: {report.uncertainInFile.join(", ") || "none"}.</p>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={onClose}>Close</button>
          <button type="button" className="btn-outline" disabled={busy || !erven} onClick={dryRun}>{busy ? "Checking…" : "Check the files"}</button>
          <button type="button" className="btn-primary" disabled={!report || busy} onClick={() => setConfirming(true)}>Import</button>
        </div>
      </div>
      <PasswordConfirmModal
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirmed={write}
        title="Confirm the map import"
        description="This replaces the derived map shapes for River Edge and re-fits them to the GPS-locked plots."
      />
    </Modal>
  );
}
