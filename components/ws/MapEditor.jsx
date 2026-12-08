"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import "leaflet/dist/leaflet.css";
import "@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css";
import { parseWktPolygon, toLocal, fromLocal, bbox } from "@/lib/geo";
import { PLAN_W, PLAN_H } from "@/lib/plan-layout";

// The administrator's map editor, shown in the Plots tab of the Workstation. It is a
// Leaflet map over Esri World Imagery with geoman's draw / edit / drag / cut tools,
// so the layout can be drawn and reshaped by hand to look exactly as the Trust wants
// — there is no satellite re-fitting anywhere in it.
//
// It is only ever mounted through next/dynamic({ ssr: false }); leaflet touches
// `window` on import, so it must never reach the server bundle.
//
// Two editing modes share one map:
//   PLOTS    — the erven. Reshaping, recolouring and re-pricing are plots:manage;
//              drawing a brand-new erf or deleting one is Main-Administrator-only
//              (canCreate / canDelete), enforced here and again in the API.
//   ELEMENTS — roads, dams and open space (PlanFeature). Drawing and editing these
//              is a plots:manage records correction, not an erf lifecycle act.
//
// The editor is authoritative for what is on screen while it is mounted: a reshape
// persists to the server but does not rebuild the layers (the edited layer already
// shows the new shape). The parent bumps `version` when it wants a full redraw —
// after an add, a delete or a bulk change.

const ESRI_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";
const ESRI_ATTR = "Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics";

const STATUS_COLOR = { AVAILABLE: "#52b788", RESERVED: "#f6c445", SOLD: "#e05252" };
const KIND_COLOR = { ROAD: "#d9c3a0", DAM: "#7fb0cf", OPEN_SPACE: "#c9e4c5", SHADED_AREA: "#dfe3e6" };
const KIND_LABEL = { ROAD: "Road", DAM: "Dam", OPEN_SPACE: "Free space", SHADED_AREA: "Shaded area" };
const DRAWABLE_KINDS = ["ROAD", "DAM", "OPEN_SPACE", "SHADED_AREA"];
const PALETTE = ["#52b788", "#f6c445", "#e05252", "#7fb0cf", "#c9a227", "#8d5a44", "#9b5de5", "#495057"];

// Walk down a Leaflet getLatLngs() nest until the first array of LatLng points, so
// a Polygon and the first ring of a MultiPolygon (which a cut can produce) both
// yield one exterior ring.
function outerRing(ll) {
  let r = ll;
  while (Array.isArray(r) && r.length && Array.isArray(r[0]) && !(typeof r[0]?.lat === "number")) r = r[0];
  return Array.isArray(r) ? r : [];
}

const toLngLat = (layer) => outerRing(layer.getLatLngs()).map((p) => [p.lng, p.lat]);

// Erven that have never been placed have no PlotGeometry row, so there is nothing to
// draw and the map looks empty. Rather than make an administrator draw all ~286 from
// scratch, each unmapped erf gets a placeholder rectangle positioned from its legacy
// plan-pixel coordinates (Plot.x / Plot.y in the 1600×780 survey-layout grid), scaled
// into the farm's real-world extent. The relative layout of the old plan is preserved,
// so the administrator only has to nudge shapes into place. The placeholder is NOT
// persisted: the first drag or reshape saves a real outline via onSaveGeometry, and
// until then it never reaches the public site plan, the 3D view or the database.

// The farm's real-world box in the local metre plane. Uses the boundary outline when
// one exists; otherwise a default box centred on the farm with the plan's aspect ratio.
function farmFrame(boundary) {
  if (boundary?.length) {
    const [minLng, minLat, maxLng, maxLat] = bbox(boundary);
    const origin = [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
    const [e0, n0] = toLocal([minLng, minLat], origin);
    const [e1, n1] = toLocal([maxLng, maxLat], origin);
    return { origin, minE: e0, maxE: e1, minN: n0, maxN: n1 };
  }
  const origin = [27.772, -33.066]; // [lng, lat] default farm centre
  return { origin, minE: -350, maxE: 350, minN: -170, maxN: 170 };
}

// A placeholder rectangle for an unmapped erf, as a closed [lng, lat] ring, or null if
// the plot carries no plan coordinates to position it from.
function placeholderRing(p, frame) {
  if (typeof p.x !== "number" || typeof p.y !== "number") return null;
  const { origin, minE, maxE, minN, maxN } = frame;
  const e = minE + (p.x / PLAN_W) * (maxE - minE);
  const n = maxN - (p.y / PLAN_H) * (maxN - minN); // plan y grows southwards
  const hw = Math.max(5, ((maxE - minE) / PLAN_W) * 20);
  const hh = Math.max(5, ((maxN - minN) / PLAN_H) * 20);
  return [
    fromLocal([e - hw, n - hh], origin),
    fromLocal([e + hw, n - hh], origin),
    fromLocal([e + hw, n + hh], origin),
    fromLocal([e - hw, n + hh], origin),
    fromLocal([e - hw, n - hh], origin),
  ];
}

export default function MapEditor({
  plots = [],
  features = [],
  boundary = null,
  version = 0,
  canManage = false,
  canCreate = false,
  canDelete = false,
  canEditBoundary = false,
  onPlotClick,
  onSaveGeometry,
  onSaveFeature,
  onDeleteFeature,
  onLabelClick,
  onSaveBoundary,
  onBulk,
  onBulkDelete,
  onDrawPlot,
}) {
  const mountRef = useRef(null);
  const LRef = useRef(null);
  const mapRef = useRef(null);
  const plotGroupRef = useRef(null);
  const featureGroupRef = useRef(null);
  const boundaryRef = useRef(null);
  const plotLayersRef = useRef(new Map());
  const featureLayersRef = useRef(new Map());

  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState("PLOTS");
  const [selected, setSelected] = useState([]);
  const [drawKind, setDrawKind] = useState("ROAD");
  const [drawColor, setDrawColor] = useState(KIND_COLOR.ROAD);
  const [bulkSize, setBulkSize] = useState("");
  const [notice, setNotice] = useState(null);

  // Handlers and data the leaflet callbacks need, kept in refs so the once-only map
  // setup always sees the current values without re-running.
  const stateRef = useRef({ mode, drawKind, drawColor, canManage, canCreate, canDelete });
  stateRef.current = { mode, drawKind, drawColor, canManage, canCreate, canDelete };
  const cbRef = useRef({ onPlotClick, onSaveGeometry, onSaveFeature, onDeleteFeature, onLabelClick, onSaveBoundary, onBulk, onBulkDelete, onDrawPlot });
  cbRef.current = { onPlotClick, onSaveGeometry, onSaveFeature, onDeleteFeature, onLabelClick, onSaveBoundary, onBulk, onBulkDelete, onDrawPlot };
  const dataRef = useRef({ plots, features });
  dataRef.current = { plots, features };

  const flash = useCallback((msg) => {
    setNotice(msg);
    setTimeout(() => setNotice((n) => (n === msg ? null : n)), 3500);
  }, []);

  // ---------- map setup (once) ----------
  useEffect(() => {
    let disposed = false;
    let map;
    (async () => {
      const L = (await import("leaflet")).default;
      await import("@geoman-io/leaflet-geoman-free");
      if (disposed || !mountRef.current) return;
      LRef.current = L;

      map = L.map(mountRef.current, {
        center: [-33.066, 27.772],
        zoom: 18,
        zoomControl: true,
        dragging: true,
        scrollWheelZoom: true,
        doubleClickZoom: true,
        touchZoom: true,
        boxZoom: true,
        keyboard: true,
        preferCanvas: true,
      });
      L.tileLayer(ESRI_URL, { maxZoom: 22, minZoom: 15, attribution: ESRI_ATTR }).addTo(map);
      mapRef.current = map;

      boundaryRef.current = L.layerGroup().addTo(map);
      featureGroupRef.current = L.layerGroup().addTo(map);
      plotGroupRef.current = L.layerGroup().addTo(map);

      map.pm.setGlobalOptions({ snappable: true, snapDistance: 15, finishOnDoubleClick: true });

      // A drawn shape lands here. In ELEMENTS mode it becomes a road/dam/free space;
      // in PLOTS mode only the Main Administrator may turn it into a new erf.
      map.on("pm:create", (e) => {
        const s = stateRef.current;
        const ring = toLngLat(e.layer);
        e.layer.remove();
        if (ring.length < 3) return;
        if (s.mode === "ELEMENTS") {
          cbRef.current.onSaveFeature?.({ kind: s.drawKind, ring, color: s.drawColor });
        } else if (!s.canCreate) {
          flash("Only the Main Administrator can add a new erf to the plan.");
        } else {
          cbRef.current.onDrawPlot?.(ring);
        }
      });

      setReady(true);
      // Fit once the first shapes are drawn.
      setTimeout(() => map.invalidateSize(), 200);
    })();
    return () => {
      disposed = true;
      try { map?.remove(); } catch { /* already torn down */ }
      mapRef.current = null;
      plotLayersRef.current.clear();
      featureLayersRef.current.clear();
    };
  }, [flash]);

  // ---------- (re)draw layers ----------
  useEffect(() => {
    const L = LRef.current;
    const map = mapRef.current;
    if (!ready || !L || !map) return;

    const { plots, features } = dataRef.current;
    const isPlots = mode === "PLOTS";

    // Farm outline. Read-only context for everybody; the Main Administrator may
    // reshape it, and only in PLOTS mode so the map-element tools cannot cut it.
    const boundaryEditable = canEditBoundary && isPlots;
    boundaryRef.current.clearLayers();
    if (boundary?.length) {
      const bl = L.polygon(boundary.map(([lng, lat]) => [lat, lng]), {
        color: "#c8a27a",
        weight: boundaryEditable ? 3 : 2,
        dashArray: boundaryEditable ? undefined : "6 4",
        fill: false,
        interactive: boundaryEditable,
        pmIgnore: !boundaryEditable,
      }).addTo(boundaryRef.current);
      if (boundaryEditable) {
        bl.bindTooltip("Farm boundary — Edit to reshape, drag a corner to move it", { sticky: true });
        bl.on("pm:edit pm:dragend pm:cut", () => {
          cbRef.current.onSaveBoundary?.({ ring: toLngLat(bl) });
        });
      }
    }

    // Map elements.
    featureGroupRef.current.clearLayers();
    featureLayersRef.current.clear();
    for (const f of features) {
      if (!f.ring?.length) continue;
      // A traced erf that has not been given its plot number yet. It is labelled
      // from the PLOTS mode (click opens the labelling panel), so unlike roads and
      // dams it stays interactive and reshape-able while editing plots.
      const isUnnum = f.kind === "UNNUMBERED_ERF";
      const layer = L.polygon(f.ring.map(([lng, lat]) => [lat, lng]), {
        color: isUnnum ? "#7c3aed" : "#5b4636",
        weight: isUnnum ? 1.5 : 1,
        dashArray: isUnnum ? "5 3" : undefined,
        fillColor: isUnnum ? "#ffffff" : f.color || KIND_COLOR[f.kind] || "#cccccc",
        fillOpacity: isUnnum ? 0.18 : 0.6,
        interactive: canManage && (isUnnum || !isPlots),
        pmIgnore: !canManage || (!isUnnum && isPlots),
      });
      layer.pmFeatureId = f.id;
      layer.pmKind = f.kind;
      if (canManage && (isUnnum || !isPlots)) {
        layer.on("pm:edit pm:dragend pm:cut", () => {
          cbRef.current.onSaveFeature?.({ id: f.id, kind: f.kind, ring: toLngLat(layer), color: f.color });
        });
        layer.on("contextmenu", () => {
          if (window.confirm(isUnnum ? "Discard this unnumbered traced shape?" : `Delete this ${KIND_LABEL[f.kind] || f.kind.toLowerCase()}?`)) {
            cbRef.current.onDeleteFeature?.(f.id);
          }
        });
        if (isUnnum) {
          layer.on("click", () => cbRef.current.onLabelClick?.(f));
          layer.bindTooltip("Unnumbered erf · click to label · Edit to reshape · right-click to discard", { sticky: true });
        } else {
          layer.bindTooltip(`${KIND_LABEL[f.kind] || f.kind}${f.label ? ` · ${f.label}` : ""} — right-click to delete`, { sticky: true });
        }
      }
      layer.addTo(featureGroupRef.current);
      featureLayersRef.current.set(f.id, layer);
    }

    // Erven. An erf with a saved shape is drawn from it; an erf that has never been
    // placed gets a placeholder rectangle from its legacy plan coordinates, so the
    // layout is visible and can be dragged into position instead of drawn from scratch.
    const frame = farmFrame(boundary);
    plotGroupRef.current.clearLayers();
    plotLayersRef.current.clear();
    const drawnRings = [];
    for (const p of plots) {
      const mapped = parseWktPolygon(p.geometry?.boundaryWkt);
      const ring = mapped || (isPlots ? placeholderRing(p, frame) : null);
      if (!ring) continue;
      drawnRings.push(ring);
      const isPlaceholder = !mapped;
      const fill = isPlaceholder ? "#94a3b8" : p.geometry?.color || STATUS_COLOR[p.status] || "#cccccc";
      const layer = L.polygon(ring.map(([lng, lat]) => [lat, lng]), {
        color: isPlaceholder ? "#475569" : "#1b4332",
        weight: isPlaceholder ? 1.5 : 1,
        dashArray: isPlaceholder ? "4 3" : undefined,
        fillColor: fill,
        fillOpacity: isPlaceholder ? 0.35 : 0.75,
        interactive: isPlots,
        pmIgnore: !isPlots || !canManage,
      });
      layer.pmPlotId = p.id;
      if (isPlots) {
        layer.bindTooltip(
          isPlaceholder ? `Erf ${p.number} · not placed yet — drag into position` : `Erf ${p.number} · ${p.status.toLowerCase()}`,
          { sticky: true }
        );
        layer.on("click", (e) => {
          if (e.originalEvent?.shiftKey) {
            setSelected((cur) => (cur.includes(p.id) ? cur.filter((x) => x !== p.id) : [...cur, p.id]));
          } else {
            cbRef.current.onPlotClick?.(p);
          }
        });
        if (canManage) {
          layer.on("pm:edit pm:dragend pm:cut", () => {
            cbRef.current.onSaveGeometry?.({ plotId: p.id, ring: toLngLat(layer) });
          });
        }
      }
      layer.addTo(plotGroupRef.current);
      plotLayersRef.current.set(p.id, layer);
    }

    // Frame the whole estate the first time there is something to show.
    const all = [...(boundary || []), ...drawnRings.flat()];
    if (all.length) {
      const lats = all.map(([lng, lat]) => lat);
      const lngs = all.map(([lng, lat]) => lng);
      map.fitBounds([[Math.min(...lats), Math.min(...lngs)], [Math.max(...lats), Math.max(...lngs)]], { padding: [30, 30], maxZoom: 20 });
    }
    map.invalidateSize();
    applySelectionStyles(selected);
    // Re-runs when the map becomes ready, the mode or permissions change, the parent
    // asks for a full redraw (version), or the data first arrives / changes size. The
    // counts (not the array identities) are the dependency so an in-progress edit is
    // not torn down on every parent render; content edits come through a version bump.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, mode, version, canManage, canEditBoundary, plots.length, features.length, boundary?.length]);

  // ---------- selection highlight ----------
  function applySelectionStyles(ids) {
    for (const [id, layer] of plotLayersRef.current) {
      const on = ids.includes(id);
      layer.setStyle({ weight: on ? 3.5 : 1, color: on ? "#1d4ed8" : "#1b4332" });
      if (on) layer.bringToFront();
    }
  }
  useEffect(() => { if (ready) applySelectionStyles(selected); /* eslint-disable-next-line */ }, [selected, ready]);

  // ---------- geoman tool toggles ----------
  const pm = () => mapRef.current?.pm;
  function tool(action) {
    const p = pm();
    if (!p) return;
    if (action === "edit") p.toggleGlobalEditMode();
    else if (action === "drag") p.toggleGlobalDragMode();
    else if (action === "cut") p.toggleGlobalCutMode();
    else if (action === "drawPolygon") { p.disableGlobalEditMode(); p.enableDraw("Polygon"); }
    else if (action === "drawRectangle") { p.disableGlobalEditMode(); p.enableDraw("Rectangle"); }
    else if (action === "stopDraw") p.disableDraw();
  }
  const [activeTool, setActiveTool] = useState(null);
  function pressTool(action) {
    if (action === "stopDraw") { tool("stopDraw"); setActiveTool(null); return; }
    tool(action);
    setActiveTool((cur) => (cur === action ? null : action));
    if (action !== "drawPolygon" && action !== "drawRectangle") tool("stopDraw");
  }

  // ---------- bulk actions ----------
  async function bulkColor(color) {
    if (!selected.length) return;
    await cbRef.current.onBulk?.({ ids: selected, color });
    setSelected([]);
  }
  async function bulkApplySize() {
    const n = Number(bulkSize);
    if (!selected.length || !Number.isInteger(n) || n <= 0) return;
    await cbRef.current.onBulk?.({ ids: selected, sizeSqm: n });
    setBulkSize("");
    setSelected([]);
  }
  async function bulkRemove() {
    if (!selected.length) return;
    await cbRef.current.onBulkDelete?.({ ids: selected });
    setSelected([]);
  }

  const toolBtn = (label, action, title) => (
    <button
      type="button"
      className={`btn-sm border rounded-md px-2.5 py-1 cursor-pointer ${activeTool === action ? "bg-forest-700 text-white border-forest-700" : "bg-white text-gray-700 border-gray-300 hover:bg-forest-50"}`}
      onClick={() => pressTool(action)}
      title={title}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-3">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <select className="input max-w-56" value={mode} onChange={(e) => { setMode(e.target.value); setSelected([]); setActiveTool(null); tool("stopDraw"); }} aria-label="Editing mode">
          <option value="PLOTS">Editing Plots</option>
          <option value="ELEMENTS">Editing Map Elements</option>
        </select>

        {mode === "ELEMENTS" && (
          <>
            <select className="input max-w-44" value={drawKind} onChange={(e) => { setDrawKind(e.target.value); setDrawColor(KIND_COLOR[e.target.value]); }} aria-label="Element kind">
              {DRAWABLE_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
            </select>
            <input type="color" className="h-9 w-12 cursor-pointer rounded border border-gray-300" value={drawColor} onChange={(e) => setDrawColor(e.target.value)} aria-label="Element colour" />
          </>
        )}

        {canManage && (
          <div className="flex flex-wrap items-center gap-1.5">
            {toolBtn("Polygon", "drawPolygon", "Draw a shape")}
            {toolBtn("Rectangle", "drawRectangle", "Draw a rectangle")}
            {activeTool && toolBtn("Stop drawing", "stopDraw", "Finish")}
            {toolBtn("Edit", "edit", "Drag corner nodes to reshape")}
            {toolBtn("Drag", "drag", "Move whole shapes")}
            {toolBtn("Cut", "cut", "Cut a piece out of a shape")}
          </div>
        )}
      </div>

      {/* Bulk selection bar */}
      {mode === "PLOTS" && selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
          <span className="text-sm font-semibold text-blue-900">{selected.length} selected</span>
          <span className="text-xs text-blue-700">Colour:</span>
          {PALETTE.map((c) => (
            <button key={c} type="button" onClick={() => bulkColor(c)} className="h-6 w-6 rounded-full border border-white shadow cursor-pointer" style={{ background: c }} aria-label={`Set colour ${c}`} />
          ))}
          <input className="input max-w-28 btn-sm py-1 ml-2" type="number" min="1" placeholder="Default size m²" value={bulkSize} onChange={(e) => setBulkSize(e.target.value)} aria-label="Bulk size" />
          <button type="button" className="btn-outline btn-sm" onClick={bulkApplySize} disabled={!Number(bulkSize)}>Apply size</button>
          {canDelete && <button type="button" className="btn-ghost btn-sm text-red-600" onClick={bulkRemove}>Delete</button>}
          <button type="button" className="btn-ghost btn-sm ml-auto" onClick={() => setSelected([])}>Clear</button>
        </div>
      )}

      {notice && <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">{notice}</div>}

      {/* Map */}
      <div className="relative overflow-hidden rounded-xl border border-gray-200">
        <div ref={mountRef} style={{ height: 640, width: "100%" }} />
        {!ready && <div className="absolute inset-0 flex items-center justify-center bg-gray-50 text-sm text-gray-500">Loading the map editor…</div>}
      </div>

      {/* Legend + hint */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600">
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm" style={{ background: STATUS_COLOR.AVAILABLE }} /> Available</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm" style={{ background: STATUS_COLOR.RESERVED }} /> Reserved</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm" style={{ background: STATUS_COLOR.SOLD }} /> Sold</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm" style={{ background: KIND_COLOR.ROAD }} /> Road</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm" style={{ background: KIND_COLOR.DAM }} /> Dam</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm border border-dashed border-slate-600 bg-slate-400/40" /> Not placed yet</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm border border-dashed border-violet-600 bg-white" /> Unnumbered traced erf</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-sm border-2 border-[#c8a27a]" /> Farm boundary{canEditBoundary ? " (editable)" : ""}</span>
        <span className="ml-auto text-gray-500">
          {mode === "PLOTS"
            ? `Click an erf for details · shift-click to multi-select · Edit then drag a corner node to reshape.${canEditBoundary ? " The farm outline can be reshaped the same way." : ""}`
            : "Draw roads, dams and free space, then drag their nodes to shape them."}
        </span>
      </div>
    </div>
  );
}
