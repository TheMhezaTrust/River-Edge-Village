"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { PLAN_W, PLAN_H, PLAN_CELL_W, PLAN_CELL_H, BLOCK_LABELS, PLAN_DECOR } from "@/lib/plan-layout";
import { parseWktPolygon, toLocal, bbox, centroid, cornerStats, ringFromCorners, GEOM_SOURCE_LABELS } from "@/lib/geo";

const COLORS = {
  AVAILABLE: "#52b788",
  RESERVED: "#f6c445",
  SOLD: "#e05252",
};
const PUBLIC_COLORS = { available: "#52b788", unavailable: "#cbd5d1" };
const FEATURE_STYLE = {
  ROAD: { fill: "#d9c3a0", stroke: "none" },
  DAM: { fill: "#a8c6da", stroke: "#457b9d" },
  OPEN_SPACE: { fill: "#e8d9c8", stroke: "none" },
  SHADED_AREA: { fill: "#e5e7eb", stroke: "none" },
  UNNUMBERED_ERF: { fill: "#f8fafc", stroke: "#94a3b8" },
};

const shapeOf = (p) => p.ring || parseWktPolygon(p.geometry?.boundaryWkt);

function pendingRing(p) {
  if (!p.ownerDetail || p.ownerDetail.coordsLockedAt || !p.ownerDetail.corners) return null;
  try {
    const corners = JSON.parse(p.ownerDetail.corners) || [];
    return ringFromCorners(corners.map(cornerStats).filter((s) => s.mean).map((s) => s.mean));
  } catch {
    return null;
  }
}

// Two maps in one component. Until any erf has a mapped shape, this is the legacy
// plan-pixel schematic, unchanged, so the app works on day one. Once geometry is
// imported it switches to a true-scale map in metres, north up: erven with a shape
// are drawn as they are mapped, and erven without one are lined up under the farm
// in a "not yet mapped" strip in the same SVG, so none disappears.
//
// mode "PUBLIC" draws only available / not available and never a holder or price;
// the public API does not send them either.
export default function PlotMap({ plots, onSelectPlot, selectedId, height = 560, site = null, mode = "STAFF", surveyedOnly = false }) {
  const mapped = useMemo(() => plots.some((p) => shapeOf(p)), [plots]);
  if (!mapped) {
    return mode === "PUBLIC" ? (
      <div className="flex items-center justify-center rounded-xl border border-gray-200 bg-earth-50 text-sm text-gray-500" style={{ height }}>
        The site plan is being prepared.
      </div>
    ) : (
      <LegacyPlanMap plots={plots} onSelectPlot={onSelectPlot} selectedId={selectedId} height={height} />
    );
  }
  return <MetricMap plots={plots} onSelectPlot={onSelectPlot} selectedId={selectedId} height={height} site={site} mode={mode} surveyedOnly={surveyedOnly} />;
}

function usePanZoom(min, max) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const dragStart = useRef(null);
  const onWheel = useCallback((e) => {
    e.preventDefault();
    setZoom((z) => Math.min(max, Math.max(min, z * (e.deltaY < 0 ? 1.12 : 0.89))));
  }, [min, max]);
  const onPointerDown = useCallback((e) => {
    dragStart.current = { x: e.clientX - pan.x, y: e.clientY - pan.y, moved: false };
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  }, [pan]);
  const onPointerMove = useCallback((e) => {
    if (!dragStart.current) return;
    const dx = e.clientX - dragStart.current.x - pan.x;
    const dy = e.clientY - dragStart.current.y - pan.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragStart.current.moved = true;
    setPan({ x: e.clientX - dragStart.current.x, y: e.clientY - dragStart.current.y });
  }, [pan]);
  const onPointerUp = useCallback(() => {
    setDragging(false);
    // Cleared on the next tick so the click that ends a drag can still see `moved`.
    setTimeout(() => { dragStart.current = null; }, 0);
  }, []);
  return { zoom, setZoom, pan, setPan, dragging, dragStart, handlers: { onWheel, onPointerDown, onPointerMove, onPointerUp } };
}

function ZoomButtons({ setZoom, setPan, min, max }) {
  return (
    <div className="absolute top-3 right-3 z-10 flex flex-col gap-1">
      {[["+", () => setZoom((z) => Math.min(max, z * 1.25))], ["−", () => setZoom((z) => Math.max(min, z * 0.8))], ["⟲", () => { setZoom(1); setPan({ x: 0, y: 0 }); }]].map(([label, fn]) => (
        <button key={label} onClick={fn} className="w-9 h-9 bg-white border border-gray-300 rounded-lg shadow text-lg font-bold text-forest-800 hover:bg-forest-50 cursor-pointer" aria-label={`Zoom ${label}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

// ---------- true-scale map ----------

function MetricMap({ plots, onSelectPlot, selectedId, height, site, mode, surveyedOnly }) {
  const { zoom, setZoom, pan, setPan, dragging, dragStart, handlers } = usePanZoom(0.6, 8);
  const [hovered, setHovered] = useState(null);
  const boxRef = useRef(null);
  const isPublic = mode === "PUBLIC";

  const layout = useMemo(() => {
    const rings = plots.map(shapeOf).filter(Boolean);
    const all = site?.boundary?.ring ? [site.boundary.ring, ...rings] : rings;
    const pts = all.flat();
    const [x0, y0, x1, y1] = bbox(pts);
    const origin = [(x0 + x1) / 2, (y0 + y1) / 2];
    // Metres east and north of the middle of the farm; SVG y runs down, so north is -y.
    const P = (ll) => { const [e, n] = toLocal(ll, origin); return [e, -n]; };
    const path = (ring) => ring.map((p, i) => `${i ? "L" : "M"}${P(p)[0].toFixed(1)},${P(p)[1].toFixed(1)}`).join(" ") + " Z";
    const [minX, minY, maxX, maxY] = bbox(pts.map(P));
    const unmapped = plots.filter((p) => !shapeOf(p));
    const cols = Math.max(1, Math.floor((maxX - minX) / 32));
    const stripTop = maxY + 30;
    const stripRows = isPublic ? 0 : Math.ceil(unmapped.length / cols);
    const pad = 20;
    return {
      P, path, origin, unmapped, cols, stripTop,
      view: [minX - pad, minY - pad, maxX - minX + 2 * pad, maxY - minY + 2 * pad + (stripRows ? 40 + stripRows * 26 : 0)],
    };
  }, [plots, site, isPublic]);

  const counts = useMemo(() => {
    if (isPublic) return null;
    return Object.fromEntries(Object.keys(COLORS).map((k) => [k, plots.filter((p) => p.status === k).length]));
  }, [plots, isPublic]);

  const [vx, vy, vw, vh] = layout.view;
  const cx = vx + vw / 2;
  const cy = vy + vh / 2;
  const scale = Math.max(vw, vh) / 1000;
  // Drag distance arrives in screen pixels; with "meet" one pixel is this many metres.
  const box = boxRef.current;
  const upp = box ? Math.max(vw / box.clientWidth, vh / box.clientHeight) : scale;

  const click = (p) => {
    if (dragStart.current?.moved) return;
    if (isPublic && !p.available) return;
    onSelectPlot?.(p);
  };
  const fillFor = (p) => (isPublic ? (p.available ? PUBLIC_COLORS.available : PUBLIC_COLORS.unavailable) : COLORS[p.status] || "#ccc");
  const strokeFor = (p, selected) => {
    if (selected) return { stroke: "#1b4332", width: 2.2 * scale, dash: "" };
    const src = p.geometry?.geomSource;
    if (isPublic || !src || src === "DERIVED") return { stroke: "#ffffff", width: 0.6 * scale, dash: isPublic ? "" : `${2 * scale} ${1.5 * scale}` };
    return { stroke: src === "SURVEYED" ? "#1f2937" : "#15803d", width: 1.4 * scale, dash: "" };
  };

  return (
    <div className="relative">
      <ZoomButtons setZoom={setZoom} setPan={setPan} min={0.6} max={8} />

      <div className="absolute top-3 left-3 z-10 bg-white/95 border border-gray-200 rounded-lg shadow p-3 text-xs space-y-1.5 max-w-[15rem]">
        {isPublic ? (
          <>
            {[["available", "Available"], ["unavailable", "Not available"]].map(([k, label]) => (
              <div key={k} className="flex items-center gap-2">
                <span className="w-3.5 h-3.5 rounded-sm inline-block" style={{ background: PUBLIC_COLORS[k] }} />
                <span className="text-gray-700 font-medium">{label}</span>
              </div>
            ))}
          </>
        ) : (
          <>
            {[["AVAILABLE", "Available"], ["RESERVED", "Reserved"], ["SOLD", "Sold"]].map(([k, label]) => (
              <div key={k} className="flex items-center gap-2">
                <span className="w-3.5 h-3.5 rounded-sm inline-block" style={{ background: COLORS[k] }} />
                <span className="text-gray-700 font-medium">{label}</span>
                <span className="text-gray-400 ml-auto pl-2">{counts[k]}</span>
              </div>
            ))}
            <div className="pt-1 border-t border-gray-100 space-y-1">
              <div className="flex items-center gap-2"><span className="w-3.5 h-0 border-t-2 border-dashed border-gray-400 inline-block" /><span className="text-gray-700">Derived, not surveyed</span></div>
              <div className="flex items-center gap-2"><span className="w-3.5 h-0 border-t-2 border-green-700 inline-block" /><span className="text-gray-700">Corners locked by GPS</span></div>
              <div className="flex items-center gap-2"><span className="w-3.5 h-0 border-t-2 border-gray-800 inline-block" /><span className="text-gray-700">Surveyed</span></div>
              <div className="flex items-center gap-2"><span className="w-3.5 h-0 border-t-2 border-dashed border-purple-600 inline-block" /><span className="text-gray-700">Corners entered, awaiting lock</span></div>
            </div>
          </>
        )}
        <div className="flex items-center gap-2 pt-1 border-t border-gray-100"><span className="w-3.5 h-3.5 rounded-sm inline-block" style={{ background: FEATURE_STYLE.DAM.fill }} /><span className="text-gray-700 font-medium">Dam</span></div>
        <div className="flex items-center gap-2"><span className="w-3.5 h-3.5 rounded-sm inline-block" style={{ background: FEATURE_STYLE.ROAD.fill }} /><span className="text-gray-700 font-medium">Road</span></div>
        <div className="flex items-center gap-2"><span className="w-3.5 h-3.5 rounded-sm inline-block" style={{ background: FEATURE_STYLE.OPEN_SPACE.fill }} /><span className="text-gray-700 font-medium">Open space</span></div>
      </div>

      {hovered && (
        <div className="absolute bottom-3 left-3 z-10 bg-forest-900/95 text-white text-xs rounded-lg px-3 py-2 pointer-events-none">
          <span className="font-bold">Erf {hovered.number}</span>
          {isPublic ? (
            <> · {hovered.available ? "available — click to enquire" : "not available"}</>
          ) : (
            <>
              {hovered.block ? ` · Block ${hovered.block}` : ""} · {hovered.status.toLowerCase()}
              {hovered.geometry ? ` · mapped ${Math.round(hovered.geometry.areaSqmMapped)} m² · ${GEOM_SOURCE_LABELS[hovered.geometry.geomSource] || ""}` : " · not yet mapped"}
            </>
          )}
        </div>
      )}

      <div
        ref={boxRef}
        className="overflow-hidden rounded-xl border border-gray-200 bg-earth-50 select-none"
        style={{ height, cursor: dragging ? "grabbing" : "grab", touchAction: "none" }}
        {...handlers}
        role="img"
        aria-label={isPublic ? "Site plan of River Edge Rural Village showing which erven are available" : `True-scale map of River Edge Rural Village with ${plots.length} erven`}
      >
        <svg width="100%" height="100%" viewBox={layout.view.join(" ")} preserveAspectRatio="xMidYMid meet">
          <g transform={`translate(${cx + pan.x * upp}, ${cy + pan.y * upp}) scale(${zoom}) translate(${-cx}, ${-cy})`}>
            {site?.boundary?.ring && (
              <path d={layout.path(site.boundary.ring)} fill="#f3ecdf" stroke="#c8a27a" strokeWidth={1.5 * scale} strokeDasharray={`${6 * scale} ${3 * scale}`} />
            )}
            {(site?.features || []).filter((f) => FEATURE_STYLE[f.kind] && (!isPublic || f.kind !== "UNNUMBERED_ERF")).map((f, i) => (
              <path key={i} d={layout.path(f.ring)} fill={FEATURE_STYLE[f.kind].fill} stroke={FEATURE_STYLE[f.kind].stroke} strokeWidth={0.6 * scale}>
                {f.label && <title>{f.label}</title>}
              </path>
            ))}

            {plots.map((p) => {
              const ring = shapeOf(p);
              if (!ring) return null;
              if (surveyedOnly && (!p.geometry || p.geometry.geomSource === "DERIVED")) return null;
              const selected = selectedId === p.id;
              const st = strokeFor(p, selected);
              const [tx, ty] = layout.P(centroid(ring));
              const clickable = !isPublic || p.available;
              return (
                <g key={p.id}>
                  <path
                    d={layout.path(ring)}
                    fill={fillFor(p)}
                    stroke={st.stroke}
                    strokeWidth={st.width}
                    strokeDasharray={st.dash}
                    className={clickable ? "cursor-pointer transition-opacity hover:opacity-80" : ""}
                    onClick={() => click(p)}
                    onMouseEnter={() => setHovered(p)}
                    onMouseLeave={() => setHovered(null)}
                    role={clickable ? "button" : undefined}
                    aria-label={isPublic ? `Erf ${p.number}, ${p.available ? "available" : "not available"}` : `Erf ${p.number}, ${p.status.toLowerCase()}`}
                  />
                  <text x={tx} y={ty + 2.2} textAnchor="middle" fontSize={p.number.length > 3 ? 5 : 6.5} fontWeight="600" fill="#143d26" pointerEvents="none">
                    {p.number}
                  </text>
                </g>
              );
            })}

            {!isPublic && plots.map((p) => {
              const ring = pendingRing(p);
              return ring ? <path key={`pending-${p.id}`} d={layout.path(ring)} fill="none" stroke="#9333ea" strokeWidth={1.4 * scale} strokeDasharray={`${3 * scale} ${2 * scale}`} pointerEvents="none" /> : null;
            })}

            {!isPublic && !surveyedOnly && layout.unmapped.length > 0 && (
              <g>
                <text x={vx + 20} y={layout.stripTop} fontSize={9} fontWeight="700" fill="#7f5539">
                  NOT YET MAPPED · {layout.unmapped.length} ERVEN · POSITION UNKNOWN
                </text>
                {layout.unmapped.map((p, i) => {
                  const x = vx + 20 + (i % layout.cols) * 32;
                  const y = layout.stripTop + 10 + Math.floor(i / layout.cols) * 26;
                  const selected = selectedId === p.id;
                  return (
                    <g key={p.id}>
                      <rect
                        x={x} y={y} width={28} height={20} rx={2}
                        fill={COLORS[p.status] || "#ccc"}
                        stroke={selected ? "#1b4332" : "#ffffff"} strokeWidth={selected ? 2 : 0.6}
                        className="cursor-pointer hover:opacity-80"
                        onClick={() => click(p)}
                        onMouseEnter={() => setHovered(p)}
                        onMouseLeave={() => setHovered(null)}
                        role="button"
                        aria-label={`Erf ${p.number}, ${p.status.toLowerCase()}, not yet mapped`}
                      />
                      <text x={x + 14} y={y + 13} textAnchor="middle" fontSize={7} fontWeight="600" fill="#143d26" pointerEvents="none">{p.number}</text>
                    </g>
                  );
                })}
              </g>
            )}
          </g>
          <g transform={`translate(${vx + vw - 30 * scale}, ${vy + vh - 40 * scale})`} pointerEvents="none">
            <path d={`M0 ${-14 * scale} L${5 * scale} ${4 * scale} L0 0 L${-5 * scale} ${4 * scale} Z`} fill="#d6127e" />
            <text y={-17 * scale} textAnchor="middle" fontSize={9 * scale} fontWeight="700" fill="#13242e">N</text>
          </g>
        </svg>
      </div>
      <p className="text-xs text-gray-500 mt-2 text-center">
        {isPublic
          ? "Drawn to scale from the updated site plan and fitted to satellite imagery; boundaries are indicative until surveyed. Scroll to zoom · drag to pan · click an available erf to enquire."
          : `True scale, north up. Shapes marked derived come from the updated site plan fitted to satellite imagery and GPS; they are not a survey.${site?.fit && site.fit.kind !== "NONE" ? ` Fitted to ${site.fit.plotsUsed} GPS-locked plot${site.fit.plotsUsed === 1 ? "" : "s"} (RMS ${site.fit.rmsM} m).` : ""} Scroll to zoom · drag to pan · click an erf for details.`}
      </p>
    </div>
  );
}

// ---------- legacy plan-pixel map (unchanged behaviour) ----------

function LegacyPlanMap({ plots, onSelectPlot, selectedId, height }) {
  const { zoom, setZoom, pan, setPan, dragging, dragStart, handlers } = usePanZoom(0.6, 4);
  const [hovered, setHovered] = useState(null);

  return (
    <div className="relative">
      <ZoomButtons setZoom={setZoom} setPan={setPan} min={0.6} max={4} />

      <div className="absolute top-3 left-3 z-10 bg-white/95 border border-gray-200 rounded-lg shadow p-3 text-xs space-y-1.5">
        {[["AVAILABLE", "Available"], ["RESERVED", "Reserved"], ["SOLD", "Sold"]].map(([k, label]) => (
          <div key={k} className="flex items-center gap-2">
            <span className="w-3.5 h-3.5 rounded-sm inline-block" style={{ background: COLORS[k] }} />
            <span className="text-gray-700 font-medium">{label}</span>
            <span className="text-gray-400 ml-auto pl-2">{plots.filter((p) => p.status === k).length}</span>
          </div>
        ))}
        <div className="flex items-center gap-2 pt-1 border-t border-gray-100">
          <span className="w-3.5 h-3.5 rounded-full inline-block bg-trust-400/60" />
          <span className="text-gray-700 font-medium">Dam</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-sm inline-block bg-forest-200" />
          <span className="text-gray-700 font-medium">Green space</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-3.5 h-3.5 rounded-sm inline-block" style={{ background: "#8d5a44" }} />
          <span className="text-gray-700 font-medium">Wetland buffer</span>
        </div>
      </div>

      {hovered && (
        <div className="absolute bottom-3 left-3 z-10 bg-forest-900/95 text-white text-xs rounded-lg px-3 py-2 pointer-events-none">
          <span className="font-bold">Erf {hovered.number}</span> · Block {hovered.block} · {hovered.sizeSqm}m² ·{" "}
          <span style={{ color: COLORS[hovered.status] }}>{hovered.status.toLowerCase()}</span>
        </div>
      )}

      <div
        className="overflow-hidden rounded-xl border border-gray-200 bg-earth-50 select-none"
        style={{ height, cursor: dragging ? "grabbing" : "grab", touchAction: "none" }}
        {...handlers}
        role="img"
        aria-label={`Interactive layout map of River Edge Rural Village with ${plots.length} erven`}
      >
        <svg width="100%" height="100%" viewBox={`0 0 ${PLAN_W} ${PLAN_H}`} preserveAspectRatio="xMidYMid meet">
          <g transform={`translate(${PLAN_W / 2 + pan.x}, ${PLAN_H / 2 + pan.y}) scale(${zoom}) translate(${-PLAN_W / 2}, ${-PLAN_H / 2})`}>
            <rect x="16" y="24" width={PLAN_W - 32} height={PLAN_H - 40} rx="14" fill="#f3ecdf" stroke="#c8a27a" strokeWidth="2.5" strokeDasharray="10 5" />
            <text x="20" y="16" fontSize="13" fontWeight="700" fill="#654321">
              RIVER EDGE RURAL VILLAGE · PORTION 2 OF FARM 970 · 31.9 ha
            </text>
            <text x={PLAN_W - 20} y="16" textAnchor="end" fontSize="11" fill="#654321">
              North boundary 311.88m · 89.22m · 237.06m
            </text>
            {PLAN_DECOR.buffers.map((b, i) => (
              <rect key={i} x={b.x} y={b.y} width={b.w} height={b.h} rx="18" fill="#8d5a44" opacity="0.35" />
            ))}
            {PLAN_DECOR.green.map((g, i) => (
              <g key={i}>
                <rect x={g.x} y={g.y} width={g.w} height={g.h} rx="10" fill="#d8f3dc" />
                <text x={g.x + g.w / 2} y={g.y + g.h / 2} fontSize="9" fill="#2d6a4f" fontWeight="600" textAnchor="middle">{g.label}</text>
              </g>
            ))}
            {PLAN_DECOR.dams.map((d, i) => (
              <g key={i}>
                <ellipse cx={d.cx} cy={d.cy} rx={d.rx} ry={d.ry} fill="#a8c6da" stroke="#457b9d" strokeWidth="2" />
                <ellipse cx={d.cx} cy={d.cy} rx={d.rx * 0.72} ry={d.ry * 0.72} fill="#bcd7e8" />
                <text x={d.cx} y={d.cy + 4} textAnchor="middle" fontSize="10" fontWeight="600" fill="#1d3557">{d.label}</text>
              </g>
            ))}
            <text x={PLAN_W / 2} y={PLAN_H - 26} textAnchor="middle" fontSize="9" fill="#5c3a2e" fontWeight="600">
              WETLAND BUFFER · SETBACK COMPLIANT
            </text>
            <text x={PLAN_W - 8} y={PLAN_H / 2} fontSize="10" fill="#654321" transform={`rotate(90 ${PLAN_W - 8} ${PLAN_H / 2})`} textAnchor="middle">360.92m</text>
            <text x={PLAN_W / 2} y={PLAN_H - 4} textAnchor="middle" fontSize="10" fill="#654321">501.03m</text>
            {BLOCK_LABELS.map((b, i) => (
              <text key={i} x={b.x} y={b.y} fontSize="12" fontWeight="800" fill="#7f5539" letterSpacing="0.5">{b.label}</text>
            ))}
            {plots.map((plot) => {
              const x = plot.x - PLAN_CELL_W / 2;
              const y = plot.y - PLAN_CELL_H / 2;
              const isSelected = selectedId === plot.id;
              return (
                <g key={plot.id}>
                  <rect
                    x={x} y={y} width={PLAN_CELL_W} height={PLAN_CELL_H} rx="3"
                    fill={COLORS[plot.status] || "#ccc"}
                    stroke={isSelected ? "#1b4332" : "#ffffff"}
                    strokeWidth={isSelected ? 3 : 1}
                    className="cursor-pointer transition-opacity hover:opacity-80"
                    onClick={() => {
                      if (dragStart.current?.moved) return;
                      onSelectPlot?.(plot);
                    }}
                    onMouseEnter={() => setHovered(plot)}
                    onMouseLeave={() => setHovered(null)}
                    role="button"
                    aria-label={`Erf ${plot.number}, ${plot.status.toLowerCase()}`}
                  />
                  <text x={plot.x} y={plot.y + 3.5} textAnchor="middle" fontSize={plot.number.length > 3 ? 7.5 : 9.5} fontWeight="600" fill="#143d26" pointerEvents="none">
                    {plot.number}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
      <p className="text-xs text-gray-500 mt-2 text-center">
        Erf numbering follows the official survey layout plan. Scroll to zoom · drag to pan · click an erf for details. Roads: 6m minimum secondary, 9–11m primary reserves.
      </p>
    </div>
  );
}
