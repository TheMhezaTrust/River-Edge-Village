import { prisma } from "@/lib/prisma";
import { guard, audit } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureGeospatialTables } from "@/lib/provision";
import { toWktPolygon, areaSqm, centroid } from "@/lib/geo";

// Saving the shape of one erf from the map editor. The editor draws in lat/lng, so
// the ring arrives as an array of [lng, lat] pairs; the centroid and mapped area are
// recomputed here rather than trusted from the browser. Reshaping an erf is a
// records correction (plots:manage), not one of the irreversible lifecycle acts, so
// it is not held behind plots:create or plots:delete.
export async function PUT(req, { params }) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  const { id } = await params;
  const plotId = Number(id);
  const b = await req.json().catch(() => ({}));

  const plot = await prisma.plot.findUnique({ where: { id: plotId }, select: { id: true, number: true } });
  if (!plot) return bad("Plot not found", 404);

  const data = {};
  if (b.ring !== undefined) {
    if (!Array.isArray(b.ring) || b.ring.length < 3) return bad("A plot shape needs at least three corners.");
    if (!b.ring.every((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
      return bad("Every corner must be a longitude/latitude pair.");
    }
    const ring = b.ring.map(([lng, lat]) => [Number(lng), Number(lat)]);
    const [cLng, cLat] = centroid(ring);
    data.boundaryWkt = toWktPolygon(ring);
    data.centroidLng = cLng;
    data.centroidLat = cLat;
    data.areaSqmMapped = Math.round(areaSqm(ring) * 100) / 100;
    // A shape drawn by hand in the editor is surveyed-grade for our purposes: it is
    // what the Trust has decided the erf is, so an import must not overwrite it.
    data.geomSource = "SURVEYED";
    data.geomVerifiedAt = new Date();
  }
  if (b.color !== undefined) data.color = b.color ? String(b.color).slice(0, 20) : null;

  if (!Object.keys(data).length) return bad("Nothing to save.");

  await ensureGeospatialTables();
  try {
    const existing = await prisma.plotGeometry.findUnique({ where: { plotId } });
    const saved = existing
      ? await prisma.plotGeometry.update({ where: { plotId }, data })
      : await prisma.plotGeometry.create({ data: { plotId, baseWkt: data.boundaryWkt ?? null, ...data } });
    await audit(user, "PLOT_GEOMETRY_SAVED", "Plot", plotId, { number: plot.number, areaSqmMapped: saved.areaSqmMapped, color: saved.color });
    return ok(saved);
  } catch (e) {
    return bad(e.message);
  }
}
