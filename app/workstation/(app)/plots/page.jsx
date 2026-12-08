"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { api } from "@/lib/api-client";
import { useFetch, PageHeader, LoadingBlock, ErrorBlock } from "@/components/ws/common";
import { usePermissions, ReadOnlyNote } from "@/components/ws/permissions";
import { Modal, Field, StatusPill, Alert, EmptyState } from "@/components/ui";
import PlotGeoPanel from "@/components/ws/PlotGeoPanel";
import GeoImportModal from "@/components/ws/GeoImportModal";
import LoadDesignModal from "@/components/ws/LoadDesignModal";
import { uncertainReadings } from "@/lib/plan-layout";
import { parseWktPolygon, areaSqm } from "@/lib/geo";
import { parseJson } from "@/lib/owner-detail";
import { zar, zarFull, dateTimeFmt, rightOfUseLabel } from "@/lib/format";

const EMPTY_PLOT = { number: "", sizeSqm: "800", price: "", status: "AVAILABLE", block: "", description: "" };
const STATUSES = ["AVAILABLE", "RESERVED", "SOLD"];
const UNCERTAIN = uncertainReadings().sort((a, b) => parseInt(a, 10) - parseInt(b, 10));

// Leaflet touches `window` on import, so the map editor is only ever loaded
// client-side. It replaces the old static map as the Plots tab's MAP view.
const MapEditor = dynamic(() => import("@/components/ws/MapEditor"), {
  ssr: false,
  loading: () => <LoadingBlock label="Loading the map editor…" />,
});

// three.js is ~170 KB gzipped; it loads only when someone opens the 3D view, and
// never on the server.
const SiteModel3D = dynamic(() => import("@/components/geo/SiteModel3D"), {
  ssr: false,
  loading: () => <LoadingBlock label="Loading the 3D view…" />,
});
const STATUS_3D = { AVAILABLE: [0x52b788, 0.4], RESERVED: [0xf6c445, 1.2], SOLD: [0xe05252, 2] };

export default function PlotsPage() {
  const { can } = usePermissions();
  const canManage = can("plots:manage");
  const canCreate = can("plots:create");
  const canDelete = can("plots:delete");
  const canImport = canManage && can("settings:manage");
  // Moving the farm's outer boundary is its own power, held by the Main
  // Administrator alone: it changes what the Trust owns, not how an erf is recorded.
  const canEditBoundary = can("geo:boundary");

  const [statusFilter, setStatusFilter] = useState("ALL");
  const [blockFilter, setBlockFilter] = useState("ALL");
  const [q, setQ] = useState("");

  const query = useMemo(() => {
    const sp = new URLSearchParams();
    if (statusFilter !== "ALL") sp.set("status", statusFilter);
    if (blockFilter !== "ALL") sp.set("block", blockFilter);
    if (q.trim()) sp.set("q", q.trim());
    const s = sp.toString();
    return `/api/plots${s ? `?${s}` : ""}`;
  }, [statusFilter, blockFilter, q]);

  const { data: plots, loading, error, reload } = useFetch(query);
  const { data: allPlots } = useFetch("/api/plots");
  const { data: site, reload: reloadSite } = useFetch("/api/geo");

  const [view, setView] = useState("MAP");
  const [selected, setSelected] = useState(null);
  const [editOpen, setEditOpen] = useState(false);
  const [editForm, setEditForm] = useState(null);
  const [editId, setEditId] = useState(null);
  const [editColorWas, setEditColorWas] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [addForm, setAddForm] = useState(EMPTY_PLOT);
  const [drawnRing, setDrawnRing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [checked, setChecked] = useState([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [importOpen, setImportOpen] = useState(false);
  const [designOpen, setDesignOpen] = useState(false);
  const [labelTarget, setLabelTarget] = useState(null);
  const [labelForm, setLabelForm] = useState(null);
  const [labelBusy, setLabelBusy] = useState(false);
  const [labelError, setLabelError] = useState(null);

  const blocks = useMemo(() => {
    const set = new Set((allPlots || []).map((p) => p.block).filter(Boolean));
    return [...set].sort();
  }, [allPlots]);

  const list = plots || [];
  const mappedCount = list.filter((p) => p.geometry).length;

  // The 3D view's inputs, rebuilt only when the plots change so the scene is not
  // torn down on every render.
  const scene3d = useMemo(() => {
    const erven = [];
    const buildings = [];
    for (const p of list) {
      const ring = parseWktPolygon(p.geometry?.boundaryWkt);
      if (!ring) continue;
      const [color, height] = STATUS_3D[p.status] || [0xcbd5d1, 0.4];
      erven.push({ id: p.id, ring, color, height, selectable: true });
      const b = parseJson(p.ownerDetail?.building);
      if (b) buildings.push({ ring, building: b });
    }
    return { erven, buildings };
  }, [list]);

  function reloadAll() {
    reload();
    reloadSite();
    setVersion((v) => v + 1);
  }

  function toggleCheck(id) {
    setChecked((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  }

  // ---------- map editor handlers ----------
  // Reshaping one erf persists its new outline without a full redraw (the editor
  // already shows the edited shape); everything that changes the set of layers —
  // a new erf, a delete, a bulk recolour or a drawn map element — goes through
  // reloadAll(), which bumps `version` so the editor rebuilds.

  async function saveGeometry({ plotId, ring }) {
    try {
      await api.put(`/api/plots/${plotId}/geometry`, { ring });
    } catch (err) {
      setFormError(err.message);
    }
  }

  async function saveFeature(f) {
    try {
      if (f.id) await api.put(`/api/geo/features/${f.id}`, { ring: f.ring, color: f.color, label: f.label });
      else await api.post("/api/geo/features", f);
      reloadAll();
    } catch (err) {
      setFormError(err.message);
    }
  }

  async function deleteFeature(id) {
    try {
      await api.del(`/api/geo/features/${id}`);
      reloadAll();
    } catch (err) {
      setFormError(err.message);
    }
  }

  // The farm outline is appended as a new boundary rather than written over the old
  // one, so a surveyor's diagram still outranks it and the earlier shape survives.
  async function saveBoundary({ ring }) {
    try {
      await api.put("/api/geo/boundary", { ring });
      reloadAll();
    } catch (err) {
      setFormError(err.message);
    }
  }

  // Clicking a traced, unnumbered erf opens the labelling panel. The size is
  // pre-filled from the traced outline's own area; the server only writes it if the
  // plot has no size recorded yet, so an official sold size is never touched.
  function openLabel(f) {
    setLabelTarget(f);
    setLabelError(null);
    setLabelForm({
      number: "",
      sizeSqm: String(Math.round(areaSqm(f.ring) || 0) || ""),
      status: "AVAILABLE",
      color: f.color || "#52b788",
    });
  }

  async function saveLabel() {
    if (!labelTarget || !labelForm) return;
    setLabelBusy(true);
    setLabelError(null);
    try {
      await api.post("/api/geo/label", {
        featureId: labelTarget.id,
        number: labelForm.number,
        sizeSqm: Number(labelForm.sizeSqm) || null,
        status: labelForm.status,
        color: labelForm.color,
      });
      setLabelTarget(null);
      setLabelForm(null);
      reloadAll();
    } catch (err) {
      setLabelError(err.message);
    } finally {
      setLabelBusy(false);
    }
  }

  async function editorBulk({ ids, ...patch }) {
    setBulkBusy(true);
    setFormError(null);
    try {
      await api.put("/api/plots/bulk", { ids, ...patch });
      reloadAll();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBulkBusy(false);
    }
  }

  async function editorBulkDelete({ ids }) {
    setBulkBusy(true);
    setFormError(null);
    try {
      await api.del(`/api/plots/bulk?ids=${ids.join(",")}`);
      reloadAll();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBulkBusy(false);
    }
  }

  // A shape drawn in PLOTS mode becomes a brand-new erf: open the Add modal with
  // the ring remembered, so submitting files the plot and then saves its outline.
  function drawPlot(ring) {
    setDrawnRing(ring);
    setAddForm(EMPTY_PLOT);
    setFormError(null);
    setAddOpen(true);
  }

  async function deletePlot(plot) {
    setSaving(true);
    setFormError(null);
    try {
      await api.del(`/api/plots/${plot.id}`);
      setSelected(null);
      reloadAll();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(plot, status) {
    setSaving(true);
    setFormError(null);
    try {
      await api.put(`/api/plots/${plot.id}`, { status });
      setSelected(null);
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleCertificate(plot) {
    setSaving(true);
    setFormError(null);
    try {
      await api.put(`/api/plots/${plot.id}`, { certificateIssued: !plot.certificateIssuedAt });
      setSelected(null);
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function openEdit(plot) {
    setEditId(plot.id);
    setEditForm({
      number: plot.number || "",
      sizeSqm: plot.sizeSqm ?? "",
      price: plot.price ?? "",
      status: plot.status || "AVAILABLE",
      block: plot.block || "",
      description: plot.description || "",
      purchasedAt: plot.purchasedAt ? new Date(plot.purchasedAt).toISOString().slice(0, 10) : "",
      color: plot.geometry?.color || "",
    });
    setEditColorWas(plot.geometry?.color || "");
    setFormError(null);
    setEditOpen(true);
  }

  async function saveEdit(e) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await api.put(`/api/plots/${editId}`, editForm);
      // The map colour lives on the erf's shape, not on the plot row, so it is saved
      // separately and only when it actually changed.
      const recoloured = editForm.color !== editColorWas;
      if (recoloured) await api.put(`/api/plots/${editId}/geometry`, { color: editForm.color || null });
      setEditOpen(false);
      setSelected(null);
      if (recoloured) reloadAll();
      else reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function submitAdd(e) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const createdPlot = await api.post("/api/plots", addForm);
      // If the erf was drawn on the map, persist its outline against the new id.
      if (drawnRing && createdPlot?.id) {
        await api.put(`/api/plots/${createdPlot.id}/geometry`, { ring: drawnRing });
      }
      setAddOpen(false);
      setAddForm(EMPTY_PLOT);
      setDrawnRing(null);
      reloadAll();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function bulkUpdate(patch) {
    setBulkBusy(true);
    try {
      await api.put("/api/plots/bulk", { ids: checked, ...patch });
      setChecked([]);
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBulkBusy(false);
    }
  }

  if (loading && !plots) return <LoadingBlock label="Loading plots…" />;
  if (error) return <ErrorBlock message={error} />;

  const counts = STATUSES.map((s) => [s, list.filter((p) => p.status === s).length]);

  return (
    <div>
      <PageHeader
        title="Plot Management"
        subtitle={`${list.length} plots shown · River Edge Rural Village · 800m² each · erf numbers per the official survey layout plan`}
        actions={
          <>
            <div className="flex rounded-lg border border-gray-300 overflow-hidden">
              {[["MAP", "Map"], ...(mappedCount ? [["3D", "3D"]] : []), ["GRID", "Grid"], ["TABLE", "Table"]].map(([k, label]) => (
                <button
                  key={k}
                  onClick={() => setView(k)}
                  className={`px-3 py-1.5 text-sm font-medium cursor-pointer ${view === k ? "bg-forest-700 text-white" : "bg-white text-gray-600 hover:bg-forest-50"}`}
                >
                  {label}
                </button>
              ))}
            </div>
            {canImport && <button className="btn-outline btn-sm" onClick={() => setDesignOpen(true)}>Load design</button>}
            {canImport && <button className="btn-outline btn-sm" onClick={() => setImportOpen(true)}>Import map</button>}
            {canCreate && <button className="btn-primary btn-sm" onClick={() => { setFormError(null); setDrawnRing(null); setAddOpen(true); }}>+ Add Plot</button>}
          </>
        }
      />

      {formError && !editOpen && !addOpen && !labelTarget && <div className="mb-4"><Alert type="error" onClose={() => setFormError(null)}>{formError}</Alert></div>}
      {!canManage && <div className="mb-4"><ReadOnlyNote label="all plot records" /></div>}

      <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        <strong>Verify against the surveyor&apos;s schedule:</strong> {UNCERTAIN.length} erf numbers were read from the handwritten layout plan and may be misread —{" "}
        <span className="font-mono">{UNCERTAIN.join(", ")}</span>.{" "}
        {mappedCount > 0 && `${mappedCount} of ${list.length} erven now have a mapped shape from the updated site plan, which settles most of these numbers; the rest still need the surveyor. `}
        {canManage
          ? "Correct any of them with Edit; the map position is independent of the number."
          : "Report any of them to an Administrator; the map position is independent of the number."}
      </div>

      <div className="card p-4 mb-4 flex flex-wrap gap-3 items-center">
        <input className="input max-w-48" placeholder="Search plot number…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search plots by number" />
        <select className="input max-w-52" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Filter by status">
          <option value="ALL">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>)}
        </select>
        <select className="input max-w-52" value={blockFilter} onChange={(e) => setBlockFilter(e.target.value)} aria-label="Filter by block">
          <option value="ALL">All blocks</option>
          {blocks.map((b) => <option key={b} value={b}>Block {b}</option>)}
        </select>
        <div className="ml-auto flex gap-3 text-sm">
          {counts.map(([s, n]) => (
            <span key={s} className="flex items-center gap-1.5 text-gray-600">
              <StatusPill status={s} /> <strong>{n}</strong>
            </span>
          ))}
        </div>
      </div>

      {view === "MAP" && (
        <div className="card p-4">
          <MapEditor
            plots={list}
            features={site?.features || []}
            boundary={site?.boundary?.ring || null}
            version={version}
            canManage={canManage}
            canCreate={canCreate}
            canDelete={canDelete}
            canEditBoundary={canEditBoundary}
            onPlotClick={(p) => { setSelected(p); setFormError(null); }}
            onSaveGeometry={saveGeometry}
            onSaveFeature={saveFeature}
            onDeleteFeature={deleteFeature}
            onSaveBoundary={saveBoundary}
            onBulk={editorBulk}
            onBulkDelete={editorBulkDelete}
            onDrawPlot={drawPlot}
            onLabelClick={openLabel}
          />
        </div>
      )}

      {view === "3D" && (
        <div className="card p-4">
          <SiteModel3D
            erven={scene3d.erven}
            buildings={scene3d.buildings}
            boundary={site?.boundary?.ring || null}
            features={site?.features || []}
            onSelect={(id) => { const p = list.find((x) => x.id === id); if (p) { setSelected(p); setFormError(null); } }}
            height={600}
          />
          <p className="text-xs text-gray-500 mt-2 text-center">
            Heights are illustrative, not surveyed: plots are raised by status (available lowest, sold highest) and houses are drawn from what each owner entered. Drag to orbit · scroll to zoom · click a plot for details.
          </p>
        </div>
      )}

      {view === "GRID" && (
        list.length === 0 ? (
          <div className="card"><EmptyState title="No plots match" message="Adjust the filters above." /></div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-3">
            {list.map((p) => (
              <button
                key={p.id}
                onClick={() => { setSelected(p); setFormError(null); }}
                className={`card p-3 text-left hover:shadow-md transition-shadow cursor-pointer border-2 ${
                  p.status === "AVAILABLE" ? "border-forest-200" : p.status === "RESERVED" ? "border-amber-300" : "border-red-300"
                }`}
              >
                <p className="font-bold text-gray-900">Plot {p.number}</p>
                <p className="text-xs text-gray-500">Block {p.block || "-"} · {p.sizeSqm}m²</p>
                <p className="text-xs font-semibold text-forest-700 mt-1">{zar(p.price)}</p>
                <div className="mt-1.5"><StatusPill status={p.status} /></div>
              </button>
            ))}
          </div>
        )
      )}

      {view === "TABLE" && (
        <div className="card overflow-x-auto">
          {canManage && checked.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-gray-200 bg-forest-50">
              <span className="text-sm font-semibold text-forest-800">{checked.length} selected</span>
              <button className="btn-outline btn-sm" disabled={bulkBusy} onClick={() => bulkUpdate({ status: "AVAILABLE" })}>Mark Available</button>
              <button className="btn-outline btn-sm" disabled={bulkBusy} onClick={() => bulkUpdate({ status: "RESERVED" })}>Mark Reserved</button>
              <button className="btn-outline btn-sm" disabled={bulkBusy} onClick={() => bulkUpdate({ status: "SOLD" })}>Mark Sold</button>
              <input
                className="input max-w-40 btn-sm py-1"
                type="number"
                min="0"
                placeholder="New price…"
                aria-label="Bulk price"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && e.target.value) { e.preventDefault(); bulkUpdate({ price: Number(e.target.value) }); e.target.value = ""; }
                }}
              />
              <button className="btn-ghost btn-sm ml-auto" disabled={bulkBusy} onClick={() => setChecked([])}>Clear</button>
            </div>
          )}
          <table className="table-base">
            <thead>
              <tr>
                {canManage && (
                  <th className="w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all plots"
                      checked={list.length > 0 && checked.length === list.length}
                      onChange={(e) => setChecked(e.target.checked ? list.map((p) => p.id) : [])}
                    />
                  </th>
                )}
                <th>Plot</th><th>Block</th><th>Size</th><th>Price</th><th>Status</th><th>Member</th><th></th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  {canManage && (
                    <td>
                      <input type="checkbox" aria-label={`Select plot ${p.number}`} checked={checked.includes(p.id)} onChange={() => toggleCheck(p.id)} />
                    </td>
                  )}
                  <td><button className="font-semibold text-forest-700 hover:underline cursor-pointer" onClick={() => { setSelected(p); setFormError(null); }}>{p.number}</button></td>
                  <td>{p.block || "-"}</td>
                  <td>{p.sizeSqm}m²</td>
                  <td className="whitespace-nowrap">{zar(p.price)}</td>
                  <td><StatusPill status={p.status} /></td>
                  <td className="text-xs text-gray-600">
                    {p.member ? <Link href={`/workstation/members/${p.member.id}`} className="text-forest-700 hover:underline">{p.member.fullName}</Link> : "-"}
                  </td>
                  <td className="whitespace-nowrap">
                    <button className="btn-ghost btn-sm" onClick={() => { setSelected(p); setFormError(null); }}>View</button>
                    {canManage && <button className="btn-ghost btn-sm" onClick={() => openEdit(p)}>Edit</button>}
                  </td>
                </tr>
              ))}
              {list.length === 0 && (
                <tr><td colSpan={canManage ? 8 : 7} className="text-center text-gray-500 py-10">No plots match your filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Plot details modal */}
      <Modal open={!!selected} onClose={() => setSelected(null)} title={selected ? `Plot ${selected.number}` : ""}>
        {selected && (
          <div className="space-y-4">
            {formError && <Alert type="error" onClose={() => setFormError(null)}>{formError}</Alert>}
            <dl className="space-y-2.5 text-sm">
              <div className="flex justify-between"><dt className="text-gray-500">Block</dt><dd className="font-medium">{selected.block || "-"}</dd></div>
              <div className="flex justify-between"><dt className="text-gray-500">Size</dt><dd className="font-medium">{selected.sizeSqm}m²</dd></div>
              <div className="flex justify-between"><dt className="text-gray-500">Price</dt><dd className="font-medium">{zarFull(selected.price)}</dd></div>
              <div className="flex justify-between items-center"><dt className="text-gray-500">Status</dt><dd><StatusPill status={selected.status} /></dd></div>
              <div className="flex justify-between gap-4">
                <dt className="text-gray-500">Right of Use</dt>
                <dd className="font-medium text-right">
                  {rightOfUseLabel(selected.certificateIssuedAt)}
                  {selected.certificateIssuedAt && (
                    <span className="block text-xs font-normal text-gray-500">Issued {dateTimeFmt(selected.certificateIssuedAt)}</span>
                  )}
                </dd>
              </div>
              <div className="flex justify-between"><dt className="text-gray-500">Updated</dt><dd className="font-medium">{dateTimeFmt(selected.updatedAt)}</dd></div>
              {selected.member && (
                <div className="flex justify-between">
                  <dt className="text-gray-500">Member</dt>
                  <dd><Link href={`/workstation/members/${selected.member.id}`} className="font-semibold text-forest-700 hover:underline">{selected.member.fullName}</Link></dd>
                </div>
              )}
            </dl>
            {selected.description && <p className="text-sm text-gray-600 rounded-lg bg-gray-50 p-3">{selected.description}</p>}
            <PlotGeoPanel plot={selected} canManage={canManage} onChanged={reloadAll} />
            {canManage && (
              <div className="flex flex-wrap gap-2 pt-2 border-t border-gray-100">
                {STATUSES.filter((s) => s !== selected.status).map((s) => (
                  <button key={s} className="btn-outline btn-sm" disabled={saving} onClick={() => changeStatus(selected, s)}>
                    Mark {s.charAt(0) + s.slice(1).toLowerCase()}
                  </button>
                ))}
                <button className="btn-outline btn-sm" disabled={saving} onClick={() => toggleCertificate(selected)}>
                  {selected.certificateIssuedAt ? "Undo certificate issued" : "Mark certificate issued"}
                </button>
                {canDelete && (
                  <button className="btn-ghost btn-sm text-red-600" disabled={saving} onClick={() => deletePlot(selected)}>
                    Delete erf
                  </button>
                )}
                <button className="btn-primary btn-sm ml-auto" disabled={saving} onClick={() => openEdit(selected)}>Edit Plot</button>
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Edit plot modal */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title={editForm ? `Edit Plot ${editForm.number}` : "Edit Plot"}>
        {editForm && (
          <form onSubmit={saveEdit} className="grid gap-4 sm:grid-cols-2">
            {formError && <div className="sm:col-span-2"><Alert type="error">{formError}</Alert></div>}
            <Field label="Plot Number" required><input className="input" required value={editForm.number} onChange={(e) => setEditForm((f) => ({ ...f, number: e.target.value }))} /></Field>
            <Field label="Block"><input className="input" value={editForm.block} onChange={(e) => setEditForm((f) => ({ ...f, block: e.target.value }))} placeholder="A" /></Field>
            <Field label="Size (m²)"><input className="input" type="number" min="1" value={editForm.sizeSqm} onChange={(e) => setEditForm((f) => ({ ...f, sizeSqm: e.target.value }))} /></Field>
            <Field label="Price (R)" required><input className="input" type="number" min="0" required value={editForm.price} onChange={(e) => setEditForm((f) => ({ ...f, price: e.target.value }))} /></Field>
            <Field label="Status">
              <select className="input" value={editForm.status} onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}>
                {STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>)}
              </select>
            </Field>
            <Field label="Date of Purchase">
              <input className="input" type="date" value={editForm.purchasedAt} onChange={(e) => setEditForm((f) => ({ ...f, purchasedAt: e.target.value }))} />
            </Field>
            <Field label="Map colour">
              <div className="flex items-center gap-2">
                <input className="input h-10 p-1" type="color" value={editForm.color || "#52b788"} onChange={(e) => setEditForm((f) => ({ ...f, color: e.target.value }))} />
                <button type="button" className="btn-ghost btn-sm" onClick={() => setEditForm((f) => ({ ...f, color: "" }))}>Follow status</button>
              </div>
            </Field>
            <Field label="Description" className="sm:col-span-2">
              <textarea className="input" rows={2} value={editForm.description} onChange={(e) => setEditForm((f) => ({ ...f, description: e.target.value }))} />
            </Field>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setEditOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : "Save Changes"}</button>
            </div>
          </form>
        )}
      </Modal>

      {/* Label an unnumbered traced shape */}
      <Modal open={!!labelTarget && !!labelForm} onClose={() => { setLabelTarget(null); setLabelForm(null); }} title="Label this traced erf">
        {labelForm && (
          <form onSubmit={(e) => { e.preventDefault(); saveLabel(); }} className="grid gap-4 sm:grid-cols-2">
            {labelError && <div className="sm:col-span-2"><Alert type="error">{labelError}</Alert></div>}
            <Field label="Plot Number" required>
              <input className="input" required value={labelForm.number} onChange={(e) => setLabelForm((f) => ({ ...f, number: e.target.value }))} placeholder="e.g. 142" />
            </Field>
            <Field label="Status">
              <select className="input" value={labelForm.status} onChange={(e) => setLabelForm((f) => ({ ...f, status: e.target.value }))}>
                {STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>)}
              </select>
            </Field>
            <Field label="Size (m²)">
              <input className="input" type="number" min="1" value={labelForm.sizeSqm} onChange={(e) => setLabelForm((f) => ({ ...f, sizeSqm: e.target.value }))} />
            </Field>
            <Field label="Map colour">
              <input className="input h-10 p-1" type="color" value={labelForm.color} onChange={(e) => setLabelForm((f) => ({ ...f, color: e.target.value }))} />
            </Field>
            <p className="sm:col-span-2 text-xs text-gray-500">
              The size shown is measured off the traced outline. It is written to the plot only if that plot has no size recorded yet, so an official size is never overwritten.
            </p>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => { setLabelTarget(null); setLabelForm(null); }}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={labelBusy}>{labelBusy ? "Saving…" : "Save to this shape"}</button>
            </div>
          </form>
        )}
      </Modal>

      {canImport && <GeoImportModal open={importOpen} onClose={() => setImportOpen(false)} onDone={reloadAll} />}
      {canImport && <LoadDesignModal open={designOpen} onClose={() => setDesignOpen(false)} onDone={reloadAll} />}

      {/* Add plot modal */}
      <Modal open={addOpen} onClose={() => { setAddOpen(false); setDrawnRing(null); }} title="Add New Plot">
        {formError && <div className="mb-4"><Alert type="error">{formError}</Alert></div>}
        {drawnRing && (
          <div className="mb-4 rounded-lg border border-forest-200 bg-forest-50 p-3 text-xs text-forest-900">
            A shape was drawn on the map and will be saved as this erf&apos;s outline once you add it.
          </div>
        )}
        <form onSubmit={submitAdd} className="grid gap-4 sm:grid-cols-2">
          <Field label="Plot Number" required><input className="input" required value={addForm.number} onChange={(e) => setAddForm((f) => ({ ...f, number: e.target.value }))} /></Field>
          <Field label="Block"><input className="input" value={addForm.block} onChange={(e) => setAddForm((f) => ({ ...f, block: e.target.value }))} placeholder="A" /></Field>
          <Field label="Size (m²)"><input className="input" type="number" min="1" value={addForm.sizeSqm} onChange={(e) => setAddForm((f) => ({ ...f, sizeSqm: e.target.value }))} /></Field>
          <Field label="Price (R)" required><input className="input" type="number" min="0" required value={addForm.price} onChange={(e) => setAddForm((f) => ({ ...f, price: e.target.value }))} /></Field>
          <Field label="Status">
            <select className="input" value={addForm.status} onChange={(e) => setAddForm((f) => ({ ...f, status: e.target.value }))}>
              {STATUSES.map((s) => <option key={s} value={s}>{s.charAt(0) + s.slice(1).toLowerCase()}</option>)}
            </select>
          </Field>
          <Field label="Description" className="sm:col-span-2">
            <textarea className="input" rows={2} value={addForm.description} onChange={(e) => setAddForm((f) => ({ ...f, description: e.target.value }))} />
          </Field>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setAddOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : "Add Plot"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
