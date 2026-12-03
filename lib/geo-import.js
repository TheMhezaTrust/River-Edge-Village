import { ringFromGeoJson, toWktPolygon, areaSqm, centroid, geomRank, GEOM_SOURCES } from "./geo.js";
import { uncertainReadings } from "./plan-layout.js";

// Shared by prisma/import-geometry.mjs (local, dry-run by default) and
// POST /api/geo/import (production, administrators only). Planning and writing are
// separate so both callers always show the report before anything changes.
//
// Hard rules, from the handoff brief:
//   - match on Plot.number within the project; never create a Plot
//   - never touch Plot.x / Plot.y (the legacy map depends on them)
//   - never replace geometry with a weaker source (SURVEYED > GPS > DERIVED)
//   - report every erf whose mapped area differs from sizeSqm by more than 5 %

const norm = (n) => String(n ?? "").trim().toUpperCase();
const FEATURE_KINDS = ["BOUNDARY", "ROAD", "DAM", "OPEN_SPACE", "SHADED_AREA"];

export function planGeometryImport({ erven, features, plots, existing }) {
  const byNumber = new Map(plots.map((p) => [norm(p.number), p]));
  const current = new Map(existing.map((g) => [g.plotId, g]));
  const uncertain = new Set(uncertainReadings().map(norm));
  const seen = new Set();

  const rows = [];
  const unmatchedInFile = [];
  const duplicatesInFile = [];
  const invalid = [];
  const unnumbered = [];

  for (const f of erven?.features || []) {
    const props = f.properties || {};
    const ring = ringFromGeoJson(f.geometry);
    if (!ring || ring.length < 4) {
      invalid.push(props.number ?? f.id ?? "?");
      continue;
    }
    const source = GEOM_SOURCES.includes(props.geomSource) ? props.geomSource : "DERIVED";
    const mapped = Math.round(areaSqm(ring) * 10) / 10;
    if (!props.number) {
      unnumbered.push({ label: props.label || "Erf drawn without a number", wkt: toWktPolygon(ring), areaSqm: mapped });
      continue;
    }
    const key = norm(props.number);
    if (seen.has(key)) {
      duplicatesInFile.push(props.number);
      continue;
    }
    seen.add(key);
    const plot = byNumber.get(key);
    if (!plot) {
      unmatchedInFile.push(String(props.number));
      continue;
    }
    const prev = current.get(plot.id);
    const [lng, lat] = centroid(ring);
    const diffPct = plot.sizeSqm ? Math.round(((mapped - plot.sizeSqm) / plot.sizeSqm) * 1000) / 10 : null;
    let action = prev ? "UPDATE" : "CREATE";
    if (prev && geomRank(prev.geomSource) > geomRank(source)) action = "KEEP_BETTER_SOURCE";
    rows.push({
      plotId: plot.id,
      number: plot.number,
      action,
      geomSource: source,
      previousSource: prev?.geomSource ?? null,
      areaSqmMapped: mapped,
      sizeSqm: plot.sizeSqm,
      diffPct,
      uncertain: uncertain.has(key),
      data: {
        boundaryWkt: toWktPolygon(ring),
        baseWkt: source === "DERIVED" ? toWktPolygon(ring) : null,
        centroidLat: lat,
        centroidLng: lng,
        areaSqmMapped: mapped,
        areaSqmSurveyed: source === "SURVEYED" && Number(props.areaSqmSurveyed) > 0 ? Number(props.areaSqmSurveyed) : null,
        geomSource: source,
        geomNote: props.geomNote ? String(props.geomNote).slice(0, 500) : null,
        geomVerifiedAt: source === "DERIVED" ? null : new Date(),
      },
    });
  }

  const inFile = new Set(rows.map((r) => r.plotId));
  const unmatchedInDb = plots.filter((p) => !inFile.has(p.id)).map((p) => p.number);

  const featureRows = [];
  for (const f of features?.features || []) {
    const props = f.properties || {};
    const ring = ringFromGeoJson(f.geometry);
    if (!ring || !FEATURE_KINDS.includes(props.kind)) continue;
    featureRows.push({
      kind: props.kind,
      label: props.label ? String(props.label).slice(0, 200) : null,
      wkt: toWktPolygon(ring),
      widthM: Number(props.widthM) > 0 ? Number(props.widthM) : null,
      areaHa: props.kind === "BOUNDARY" ? Math.round(areaSqm(ring) / 100) / 100 : null,
      geomSource: GEOM_SOURCES.includes(props.source) ? props.source : "DERIVED",
    });
  }
  for (const u of unnumbered) featureRows.push({ kind: "UNNUMBERED_ERF", label: u.label, wkt: u.wkt, widthM: null, areaHa: null, geomSource: "DERIVED" });

  return {
    summary: {
      inFile: (erven?.features || []).length,
      matched: rows.length,
      create: rows.filter((r) => r.action === "CREATE").length,
      update: rows.filter((r) => r.action === "UPDATE").length,
      keptBetterSource: rows.filter((r) => r.action === "KEEP_BETTER_SOURCE").length,
      features: featureRows.length,
    },
    unmatchedInFile,
    unmatchedInDb,
    duplicatesInFile,
    invalid,
    areaWarnings: rows.filter((r) => r.diffPct != null && Math.abs(r.diffPct) > 5).map(({ number, areaSqmMapped, sizeSqm, diffPct }) => ({ number, areaSqmMapped, sizeSqm, diffPct })),
    uncertainInFile: rows.filter((r) => r.uncertain).map((r) => r.number),
    uncertainNotInFile: [...uncertain].filter((n) => !seen.has(n)),
    rows,
    featureRows,
  };
}

// Writes a plan. Plot geometry is upserted per erf; features and the boundary of
// the incoming source are replaced as a set, because a road redrawn in a new file
// has no stable identity to match on. Better-source features are left alone.
export function geometryWriteOps(prisma, plan, { projectId, batch }) {
  const ops = [];
  for (const r of plan.rows) {
    if (r.action === "KEEP_BETTER_SOURCE") {
      // A GPS-locked erf keeps its GPS shape, but its derived shape is what the
      // re-fit pairs its corners against, so a newer derived file still updates it.
      if (r.previousSource === "GPS" && r.geomSource === "DERIVED") {
        ops.push(prisma.plotGeometry.update({ where: { plotId: r.plotId }, data: { baseWkt: r.data.baseWkt, importBatch: batch } }));
      }
      continue;
    }
    ops.push(prisma.plotGeometry.upsert({
      where: { plotId: r.plotId },
      create: { plotId: r.plotId, ...r.data, importBatch: batch },
      update: { ...r.data, importBatch: batch },
    }));
  }
  if (plan.featureRows.length) {
    const sources = [...new Set(plan.featureRows.map((f) => f.geomSource))];
    ops.push(prisma.planFeature.deleteMany({ where: { projectId, geomSource: { in: sources } } }));
    const boundaries = plan.featureRows.filter((f) => f.kind === "BOUNDARY");
    if (boundaries.length) ops.push(prisma.farmBoundary.deleteMany({ where: { projectId, geomSource: { in: sources } } }));
    for (const f of boundaries) {
      ops.push(prisma.farmBoundary.create({
        data: { projectId, wkt: f.wkt, baseWkt: f.geomSource === "DERIVED" ? f.wkt : null, areaHa: f.areaHa, source: f.label || "Imported boundary", geomSource: f.geomSource, importBatch: batch },
      }));
    }
    const rest = plan.featureRows.filter((f) => f.kind !== "BOUNDARY");
    if (rest.length) {
      ops.push(prisma.planFeature.createMany({
        data: rest.map((f) => ({ projectId, kind: f.kind, label: f.label, wkt: f.wkt, baseWkt: f.geomSource === "DERIVED" ? f.wkt : null, widthM: f.widthM, geomSource: f.geomSource, importBatch: batch })),
      }));
    }
  }
  return ops;
}

// The report without the WKT, for screens and console output.
export function reportOnly(plan) {
  const { rows, featureRows, ...rest } = plan;
  return {
    ...rest,
    rows: rows.map(({ data, ...r }) => r),
    featureKinds: featureRows.reduce((m, f) => ({ ...m, [f.kind]: (m[f.kind] || 0) + 1 }), {}),
  };
}
