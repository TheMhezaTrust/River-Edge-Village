"use client";

import { useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { api } from "@/lib/api-client";
import { Alert, Field, EmptyState } from "@/components/ui";
import PageHeading from "@/components/portal/PageHeading";
import { GEOM_SOURCE_LABELS, GPS_RULES } from "@/lib/geo";
import { ROOF_TYPES, CORNER_LABELS } from "@/lib/owner-detail";
import { dateFmt, rightOfUseLabel } from "@/lib/format";

const SiteModel3D = dynamic(() => import("@/components/geo/SiteModel3D"), {
  ssr: false,
  loading: () => <div className="flex h-[480px] items-center justify-center rounded-xl border border-gray-200 text-sm text-gray-500">Loading the 3D view…</div>,
});

const ROOF_LABELS = { FLAT: "Flat", MONO: "Mono-pitch", GABLE: "Gable" };
const EMPTY_BUILDING = { widthM: "", depthM: "", storeys: "1", roof: "FLAT", heightM: "", rotationDeg: "0", offsetXM: "0", offsetYM: "0", use: "" };

// The member's own erf, its 3D massing among the neighbours (shown only as blocks),
// and the one-time form for what they plan to build and where the corners are.
// Submitting locks the form; only the Trust can open it again. Corner coordinates
// lock for good once the Trust confirms them.
export default function MySiteView() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [plotId, setPlotId] = useState(null);

  const load = () => api.get("/api/portal/site").then((d) => {
    setData(d);
    setPlotId((cur) => cur ?? d.mine?.[0]?.id ?? null);
  }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const plot = data?.mine?.find((p) => p.id === plotId) || null;

  const scene = useMemo(() => {
    if (!data?.ready) return null;
    const erven = [
      ...data.others.map((o) => ({ ring: o.ring, outlineOnly: true, block: true })),
      ...data.mine.map((m) => ({ id: m.id, ring: m.ring, color: m.id === plotId ? 0x52b788 : 0x95d5b2, height: 0.3, selectable: true })),
    ];
    const buildings = data.mine.filter((m) => m.details?.building).map((m) => ({ ring: m.ring, building: m.details.building }));
    const pending = data.mine.map((m) => m.pendingRing).filter(Boolean);
    return { erven, buildings, pending };
  }, [data, plotId]);

  if (error) return <Alert type="error">{error}</Alert>;
  if (!data) return <p className="text-sm text-gray-500">Loading your site…</p>;
  if (!data.ready || !data.mine.length) {
    return (
      <div className="space-y-6">
        <PageHeading title="My Site in 3D" subtitle="Your erf, drawn to scale among its neighbours." />
        <div className="card">
          <EmptyState
            title={data.mine?.length === 0 ? "No mapped plot yet" : "The site map is being prepared"}
            message="Once the Trust has mapped your erf it will appear here in 3D. Your plot details are under My Plot Details."
          />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeading
        title="My Site in 3D"
        subtitle="Your erf drawn to scale. Neighbouring erven are shown as plain blocks. Drag to turn the view, scroll to zoom."
        action={data.mine.length > 1 && (
          <select className="input" value={plotId ?? ""} onChange={(e) => setPlotId(Number(e.target.value))} aria-label="Choose your plot">
            {data.mine.map((m) => <option key={m.id} value={m.id}>Plot {m.number}</option>)}
          </select>
        )}
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_22rem]">
        <div className="card p-3">
          <SiteModel3D
            erven={scene.erven}
            buildings={scene.buildings}
            boundary={data.boundary?.ring || null}
            features={data.features}
            focusRing={plot?.ring || null}
            pending={scene.pending}
            onSelect={setPlotId}
            height={480}
          />
          <p className="mt-2 text-center text-xs text-gray-500">
            The house is massing from the sizes you enter, not an approved plan. Heights are illustrative.
            {plot?.pendingRing ? " The dashed purple line is where your corner readings put the plot; it moves onto the map once the Trust confirms them." : ""}
          </p>
        </div>

        {plot && (
          <div className="card p-5 space-y-3 text-sm">
            <h2 className="text-lg font-bold text-forest-900">Plot {plot.number}</h2>
            <dl className="space-y-2">
              {plot.block && <Row k="Block" v={plot.block} />}
              <Row k="Size (as sold)" v={`${plot.sizeSqm} m²`} />
              <Row k="Area as mapped" v={`${Math.round(plot.areaSqmMapped)} m²`} />
              <Row k="Map accuracy" v={GEOM_SOURCE_LABELS[plot.geomSource]} />
              <Row k="Right of Use" v={rightOfUseLabel(plot.certificateIssuedAt)} />
            </dl>
            <p className="text-xs text-gray-500">
              Your plans, certificate and signed documents are in <Link href="/portal/documents" className="text-forest-700 underline">My Certificate</Link>.
            </p>
            {plot.details?.modelUrl && (
              <a href={plot.details.modelUrl} target="_blank" rel="noopener noreferrer" className="btn-primary btn-sm inline-block cursor-pointer">Open your full 3D model</a>
            )}
          </div>
        )}
      </div>

      {plot && <DetailsForm key={plot.id} plot={plot} onSaved={load} />}
    </div>
  );
}

function Row({ k, v }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-gray-500">{k}</dt>
      <dd className="font-medium text-right">{v}</dd>
    </div>
  );
}

function DetailsForm({ plot, onSaved }) {
  const d = plot.details;
  const editable = d.state !== "LOCKED";
  const cornersEditable = editable && !plot.coordsLocked;
  const [building, setBuilding] = useState(() => (d.building ? Object.fromEntries(Object.entries({ ...EMPTY_BUILDING, ...d.building }).map(([k, v]) => [k, v ?? ""])) : EMPTY_BUILDING));
  const [hasHouse, setHasHouse] = useState(Boolean(d.building));
  const [corners, setCorners] = useState(() => d.corners || []);
  const [notes, setNotes] = useState(d.notes || "");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [confirmSubmit, setConfirmSubmit] = useState(false);

  const set = (k) => (e) => setBuilding((b) => ({ ...b, [k]: e.target.value }));

  function addReading(label, reading) {
    setCorners((cs) => {
      const rest = cs.filter((c) => c.label !== label);
      const cur = cs.find((c) => c.label === label) || { label, readings: [] };
      return [...rest, { label, readings: [...cur.readings, reading] }].sort((a, b) => a.label.localeCompare(b.label));
    });
  }

  // Standing on the corner is the most accurate way a member has to record it.
  function captureLocation(label) {
    if (!navigator.geolocation) return setMsg({ type: "error", text: "This device cannot share its location." });
    setMsg({ type: "info", text: `Reading your location for corner ${label}… stand still on the corner.` });
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        addReading(label, { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyM: Math.round(pos.coords.accuracy * 10) / 10, at: new Date().toISOString() });
        setMsg({ type: "success", text: `Corner ${label}: reading added (±${Math.round(pos.coords.accuracy)} m).` });
      },
      (err) => setMsg({ type: "error", text: `Your location could not be read: ${err.message}.` }),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 },
    );
  }

  function removeReading(label, i) {
    setCorners((cs) => cs.map((c) => (c.label === label ? { ...c, readings: c.readings.filter((_, j) => j !== i) } : c)).filter((c) => c.readings.length));
  }

  async function save(submit) {
    setBusy(true);
    setMsg(null);
    try {
      const body = { plotId: plot.id, building: hasHouse ? building : null, notes, submit };
      if (cornersEditable) body.corners = corners;
      await api.put("/api/portal/plot-details", body);
      setMsg({ type: "success", text: submit ? "Thank you. Your details are submitted and locked. The Trust will confirm your corners." : "Saved. You can keep editing until you submit." });
      setConfirmSubmit(false);
      onSaved();
    } catch (e) {
      setMsg({ type: "error", text: e.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-5 space-y-5">
      <div>
        <h2 className="text-lg font-bold text-forest-900">My plot details</h2>
        <p className="mt-1 text-sm text-gray-600">
          {d.state === "LOCKED"
            ? `Submitted ${d.submittedAt ? dateFmt(d.submittedAt) : ""} and locked. If something needs to change, ask the Trust through Contact the Trust and they can open it for you.`
            : d.state === "UNLOCKED"
              ? `The Trust has opened your details for changes${d.unlockNote ? `: ${d.unlockNote}` : "."} Submit again when you are done; they lock again on submit.`
              : "Fill this in once. Save as often as you like; when you submit, your details are locked and only the Trust can open them again."}
        </p>
      </div>
      {msg && <Alert type={msg.type} onClose={() => setMsg(null)}>{msg.text}</Alert>}

      <fieldset disabled={!editable || busy} className="space-y-4">
        <label className="flex items-center gap-2 text-sm font-semibold text-gray-800 cursor-pointer">
          <input type="checkbox" className="cursor-pointer" checked={hasHouse} onChange={(e) => setHasHouse(e.target.checked)} />
          I have a house planned for this plot
        </label>
        {hasHouse && (
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Width along the plot (m)" required><input className="input" type="number" min="1" max="60" step="0.1" value={building.widthM} onChange={set("widthM")} /></Field>
            <Field label="Depth across the plot (m)" required><input className="input" type="number" min="1" max="60" step="0.1" value={building.depthM} onChange={set("depthM")} /></Field>
            <Field label="Storeys"><select className="input" value={building.storeys} onChange={set("storeys")}>{["1", "2", "3"].map((n) => <option key={n}>{n}</option>)}</select></Field>
            <Field label="Roof"><select className="input" value={building.roof} onChange={set("roof")}>{ROOF_TYPES.map((r) => <option key={r} value={r}>{ROOF_LABELS[r]}</option>)}</select></Field>
            <Field label="Wall height (m, optional)"><input className="input" type="number" min="2.4" max="12" step="0.1" value={building.heightM} onChange={set("heightM")} /></Field>
            <Field label="What it is (e.g. family home)"><input className="input" maxLength={120} value={building.use} onChange={set("use")} /></Field>
            <Field label="Move along the plot (m)"><input className="input" type="number" step="0.5" value={building.offsetXM} onChange={set("offsetXM")} /></Field>
            <Field label="Move across the plot (m)"><input className="input" type="number" step="0.5" value={building.offsetYM} onChange={set("offsetYM")} /></Field>
            <Field label="Turn (degrees)"><input className="input" type="number" step="1" min="-180" max="180" value={building.rotationDeg} onChange={set("rotationDeg")} /></Field>
          </div>
        )}
        <Field label="Anything else the Trust should know"><textarea className="input" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
      </fieldset>

      <div className="rounded-lg border border-gray-200 p-4 space-y-3">
        <h3 className="font-semibold text-gray-800">Corner coordinates {plot.coordsLocked ? "· confirmed by the Trust" : ""}</h3>
        <p className="text-xs text-gray-500">
          {plot.coordsLocked
            ? "The Trust has confirmed these corners and they are now part of the estate map. Only the Trust can change them."
            : `Stand on each corner peg and press "Use my location". Take ${GPS_RULES.minReadings} readings per corner, a minute apart; they should agree within ${GPS_RULES.maxSpreadM} m. Label the corners A, B, C… going round the plot.`}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {CORNER_LABELS.slice(0, Math.max(4, corners.length + (cornersEditable ? 1 : 0))).map((label) => {
            const c = corners.find((x) => x.label === label);
            return (
              <div key={label} className="rounded-lg bg-gray-50 p-3 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <strong className="text-sm">Corner {label}</strong>
                  {cornersEditable && <button type="button" className="btn-outline btn-sm cursor-pointer" disabled={busy} onClick={() => captureLocation(label)}>Use my location</button>}
                </div>
                {(c?.readings || []).map((r, i) => (
                  <div key={i} className="flex justify-between gap-2 font-mono">
                    <span>{r.lat.toFixed(6)}, {r.lng.toFixed(6)}{r.accuracyM != null ? ` ±${r.accuracyM} m` : ""}</span>
                    {cornersEditable && <button type="button" className="text-red-600 cursor-pointer" onClick={() => removeReading(label, i)} aria-label={`Remove reading ${i + 1} of corner ${label}`}>remove</button>}
                  </div>
                ))}
                {!c && <p className="text-gray-400">No readings yet.</p>}
              </div>
            );
          })}
        </div>
      </div>

      {editable && (
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-outline cursor-pointer" disabled={busy} onClick={() => save(false)}>Save draft</button>
          {confirmSubmit ? (
            <>
              <span className="self-center text-sm text-gray-600">Submit and lock? Only the Trust can open it again.</span>
              <button type="button" className="btn-ghost cursor-pointer" disabled={busy} onClick={() => setConfirmSubmit(false)}>Not yet</button>
              <button type="button" className="btn-primary cursor-pointer" disabled={busy} onClick={() => save(true)}>Yes, submit</button>
            </>
          ) : (
            <button type="button" className="btn-primary cursor-pointer" disabled={busy} onClick={() => setConfirmSubmit(true)}>Submit to the Trust</button>
          )}
        </div>
      )}
    </div>
  );
}
