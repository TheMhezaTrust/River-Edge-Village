import { prisma } from "./prisma.js";
import { FARM } from "./contact.js";
import { ensureGeospatialTables, ensurePlotOwnerDetailTable } from "./provision.js";
import {
  parseWktPolygon, toWktPolygon, areaSqm, centroid, toLocal,
  fitSimilarityXY, fitAffineXY, fitResiduals, transformRing,
  cornerStats, ringFromCorners, pairCornersToShape, distanceM,
} from "./geo.js";
import { parseJson } from "./owner-detail.js";

// The one published surveyed point anchors the local metre plane, so every fit is
// expressed about the same origin and stored coefficients stay comparable.
export const ORIGIN = [Number(FARM.lng), Number(FARM.lat)];

// Re-fit every DERIVED shape in the project to the plots whose corners staff have
// locked by GPS. Always starts from baseWkt (the shape as imported), so running it
// twice gives the same map, and unlocking every plot returns the original fit.
// GPS and SURVEYED shapes are never moved: they are the evidence, not the guess.
export async function refitProject(projectId, user) {
  await Promise.all([ensureGeospatialTables(), ensurePlotOwnerDetailTable()]);
  const locked = await prisma.plotGeometry.findMany({
    where: { geomSource: "GPS", plot: { projectId }, baseWkt: { not: null } },
    select: { plotId: true, boundaryWkt: true, baseWkt: true },
  });

  const pairs = [];
  for (const g of locked) {
    const gps = parseWktPolygon(g.boundaryWkt);
    const base = parseWktPolygon(g.baseWkt);
    if (!gps || !base) continue;
    pairs.push(...pairCornersToShape(gps, base, ORIGIN).pairs);
  }

  // How much the fit may do depends on how far apart the locked plots are, not
  // just how many there are. Four corners of one plot can be read to scale and
  // turn the whole estate, but a 2° turn read off a 90 m plot moves the far side
  // of the farm 20 m, and a phone-GPS scale error of a few percent moves it 50 m
  // (tested on plot 24's own readings). So:
  //   one plot, or plots within 150 m of each other → shift only
  //   two or more plots spread over 150 m or more   → shift, turn and scale
  //   four or more plots spread 250 m or more both ways → full affine
  const centres = locked.map((g) => centroidLocal(parseWktPolygon(g.boundaryWkt))).filter(Boolean);
  const spanE = centres.length ? Math.max(...centres.map((c) => c[0])) - Math.min(...centres.map((c) => c[0])) : 0;
  const spanN = centres.length ? Math.max(...centres.map((c) => c[1])) - Math.min(...centres.map((c) => c[1])) : 0;
  const span = Math.hypot(spanE, spanN);
  let fit = null;
  if (centres.length >= 4 && spanE >= 250 && spanN >= 250) fit = fitAffineXY(pairs);
  if (!fit && centres.length >= 2 && span >= 150) fit = fitSimilarityXY(pairs);
  if (!fit && pairs.length) fit = fitShift(pairs);
  const identity = { kind: "NONE", a: 1, b: 0, c: 0, d: 0, e: 1, f: 0 };
  const t = fit || identity;
  const { rmsM } = fitResiduals(pairs, t);

  const [derived, features, boundaries] = await Promise.all([
    prisma.plotGeometry.findMany({ where: { geomSource: "DERIVED", plot: { projectId } }, select: { id: true, baseWkt: true, boundaryWkt: true } }),
    prisma.planFeature.findMany({ where: { projectId, geomSource: "DERIVED" }, select: { id: true, baseWkt: true, wkt: true } }),
    prisma.farmBoundary.findMany({ where: { projectId, geomSource: "DERIVED" }, select: { id: true, baseWkt: true, wkt: true } }),
  ]);

  let maxShiftM = 0;
  const moved = (wkt) => {
    const ring = parseWktPolygon(wkt);
    if (!ring) return null;
    const out = transformRing(ring, t, ORIGIN);
    for (let i = 0; i < ring.length; i++) maxShiftM = Math.max(maxShiftM, distanceM(ring[i], out[i]));
    return out;
  };

  const ops = [];
  for (const g of derived) {
    const ring = moved(g.baseWkt || g.boundaryWkt);
    if (!ring) continue;
    const [lng, lat] = centroid(ring);
    ops.push(prisma.plotGeometry.update({
      where: { id: g.id },
      data: { boundaryWkt: toWktPolygon(ring), centroidLat: lat, centroidLng: lng, areaSqmMapped: Math.round(areaSqm(ring) * 10) / 10 },
    }));
  }
  for (const f of features) {
    const ring = moved(f.baseWkt || f.wkt);
    if (ring) ops.push(prisma.planFeature.update({ where: { id: f.id }, data: { wkt: toWktPolygon(ring) } }));
  }
  for (const b of boundaries) {
    const ring = moved(b.baseWkt || b.wkt);
    if (ring) ops.push(prisma.farmBoundary.update({ where: { id: b.id }, data: { wkt: toWktPolygon(ring), areaHa: Math.round(areaSqm(ring) / 100) / 100 } }));
  }
  const record = {
    projectId,
    kind: t.kind,
    params: JSON.stringify({ ...t, origin: ORIGIN }),
    plotsUsed: locked.length,
    pairs: pairs.length,
    rmsM: Math.round(rmsM * 100) / 100,
    maxShiftM: Math.round(maxShiftM * 100) / 100,
    createdById: user?.id ?? null,
  };
  ops.push(prisma.geoFit.create({ data: record }));
  // The array form runs as one transaction without the interactive-transaction
  // timeout, which a few hundred updates against Neon can exceed.
  await prisma.$transaction(ops);
  return record;
}

// Turns a plot's corner readings into its GPS shape. Returns the checks so the
// screen can show which corner failed and why before anybody locks anything.
export function evaluateCorners(corners, baseWkt) {
  const stats = (corners || []).map(cornerStats);
  const means = stats.filter((s) => s.mean).map((s) => s.mean);
  const ring = ringFromCorners(means);
  const base = baseWkt ? parseWktPolygon(baseWkt) : null;
  const problems = [];
  if (means.length < 3) problems.push("At least three corners are needed to draw the plot.");
  for (const s of stats) {
    if (s.ok) continue;
    if (s.n < 3) problems.push(`Corner ${s.label} has ${s.n} reading${s.n === 1 ? "" : "s"}; three are needed.`);
    else if (s.spreadM > 5) problems.push(`Corner ${s.label}'s readings are ${s.spreadM.toFixed(1)} m apart; they should agree within 5 m.`);
    else problems.push(`Corner ${s.label} has a reading worse than 5 m accuracy, or no accuracy recorded.`);
  }
  let unmatched = 0;
  let areaChangePct = null;
  if (ring && base) {
    unmatched = pairCornersToShape(ring, base, ORIGIN).unmatched;
    if (unmatched) problems.push(`${unmatched} corner${unmatched === 1 ? " is" : "s are"} more than 15 m from any corner of the mapped plot. Check the labels and the readings.`);
    const a0 = areaSqm(base);
    areaChangePct = a0 ? Math.round(((areaSqm(ring) - a0) / a0) * 1000) / 10 : null;
  }
  return {
    stats: stats.map(({ label, n, spreadM, worstAccuracyM, ok }) => ({ label, n, spreadM, worstAccuracyM, ok })),
    ring,
    areaSqm: ring ? Math.round(areaSqm(ring)) : null,
    areaChangePct,
    problems,
    passes: problems.length === 0,
  };
}

// Locks a plot's corners: its shape becomes the GPS shape, it joins the fit, and
// the whole map is re-fitted. `override` lets an administrator lock corners that
// miss the GPS standard (a surveyor's peg, a fence corner that cannot be stood on)
// and its reason is kept in the plot's note and the audit trail.
export async function lockCoordinates({ plotId, corners, user, override }) {
  await Promise.all([ensureGeospatialTables(), ensurePlotOwnerDetailTable()]);
  const plot = await prisma.plot.findUnique({
    where: { id: plotId },
    select: { id: true, number: true, projectId: true, memberId: true, geometry: true, ownerDetail: true },
  });
  if (!plot) return { error: "Plot not found", status: 404 };
  if (!plot.geometry) return { error: `Plot ${plot.number} has no mapped shape yet. Import the site geometry first.` };

  const list = corners ?? parseJson(plot.ownerDetail?.corners, []);
  const check = evaluateCorners(list, plot.geometry.baseWkt || plot.geometry.boundaryWkt);
  if (!check.ring) return { error: "At least three corners are needed to draw the plot." };
  if (!check.passes && !override) return { error: "These corners do not meet the GPS standard yet.", check };

  const [lng, lat] = centroid(check.ring);
  const now = new Date();
  const note = `Corners locked ${now.toISOString().slice(0, 10)} from ${check.stats.map((s) => `${s.label}:${s.n}`).join(" ")} readings` +
    (override ? `. Locked below the GPS standard: ${String(override).slice(0, 300)}` : ".");

  const ops = [
    prisma.plotGeometry.update({
      where: { plotId },
      data: {
        boundaryWkt: toWktPolygon(check.ring),
        baseWkt: plot.geometry.baseWkt || plot.geometry.boundaryWkt,
        centroidLat: lat,
        centroidLng: lng,
        areaSqmMapped: check.areaSqm,
        geomSource: "GPS",
        geomNote: note,
        geomVerifiedAt: now,
      },
    }),
  ];
  // Staff can enter corners for a plot whose member never did, or for a plot with
  // no member at all; the detail row needs a member, so only write it when there is one.
  const holder = plot.ownerDetail?.memberId ?? plot.memberId;
  if (holder) {
    ops.push(prisma.plotOwnerDetail.upsert({
      where: { plotId },
      create: { plotId, memberId: holder, corners: JSON.stringify(list), coordsLockedAt: now, coordsLockedById: user.id },
      update: { corners: JSON.stringify(list), coordsLockedAt: now, coordsLockedById: user.id },
    }));
  }
  await prisma.$transaction(ops);
  const fit = await refitProject(plot.projectId, user);
  return { plot: { id: plot.id, number: plot.number }, check, fit };
}

// Returns a plot to its derived shape and takes it out of the fit. Staff only, for
// a lock that turns out to be wrong (wrong erf, swapped labels).
export async function unlockCoordinates({ plotId, user }) {
  await Promise.all([ensureGeospatialTables(), ensurePlotOwnerDetailTable()]);
  const g = await prisma.plotGeometry.findUnique({ where: { plotId }, select: { baseWkt: true, plot: { select: { projectId: true } } } });
  if (!g || !g.baseWkt) return { error: "This plot has no locked corners to undo." };
  const ring = parseWktPolygon(g.baseWkt);
  const [lng, lat] = centroid(ring);
  await prisma.$transaction([
    prisma.plotGeometry.update({
      where: { plotId },
      data: { boundaryWkt: g.baseWkt, centroidLat: lat, centroidLng: lng, areaSqmMapped: Math.round(areaSqm(ring) * 10) / 10, geomSource: "DERIVED", geomVerifiedAt: null },
    }),
    prisma.plotOwnerDetail.updateMany({ where: { plotId }, data: { coordsLockedAt: null, coordsLockedById: null } }),
  ]);
  const fit = await refitProject(g.plot.projectId, user);
  return { fit };
}

export async function latestFit(projectId) {
  await ensureGeospatialTables();
  return prisma.geoFit.findFirst({ where: { projectId }, orderBy: { createdAt: "desc" } });
}

function centroidLocal(ring) {
  if (!ring) return null;
  return toLocal(centroid(ring), ORIGIN);
}

function fitShift(pairs) {
  const n = pairs.length;
  const dx = pairs.reduce((s, [[x], [u]]) => s + (u - x), 0) / n;
  const dy = pairs.reduce((s, [[, y], [, v]]) => s + (v - y), 0) / n;
  return { kind: "SHIFT", a: 1, b: 0, c: dx, d: 0, e: 1, f: dy };
}

// For the pending outline: what a member's entered corners would look like before
// staff lock them. Nothing is saved and nothing else on the map moves.
export function previewRing(corners) {
  const means = (corners || []).map(cornerStats).filter((s) => s.mean).map((s) => s.mean);
  return ringFromCorners(means);
}
