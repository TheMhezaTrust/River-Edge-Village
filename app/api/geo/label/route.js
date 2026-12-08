import { prisma } from "@/lib/prisma";
import { guard, audit } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureGeospatialTables } from "@/lib/provision";
import { parseWktPolygon, toWktPolygon, areaSqm, centroid } from "@/lib/geo";

// Giving a traced, unnumbered erf shape its plot number. The shape was imported
// from the layout plan as a blank PlanFeature (kind UNNUMBERED_ERF); labelling it
// turns it into the real PlotGeometry of an existing plot and removes the blank
// feature. Numbers are never auto-assigned: the administrator types the number and
// this route only accepts it if that plot exists and does not already have a shape.
//
// The size is written only when the plot has none recorded yet, so a traced area
// can never overwrite an official sold size; the status and colour are ordinary
// plots:manage fields.
const STATUSES = ["AVAILABLE", "RESERVED", "SOLD"];

export async function POST(req) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  const b = await req.json().catch(() => null);
  if (!b) return bad("Nothing to save.");

  const number = String(b.number ?? "").trim();
  if (!number) return bad("Type the plot number this shape belongs to.");
  const featureId = Number(b.featureId);
  if (!Number.isInteger(featureId)) return bad("Which traced shape is being labelled?");

  await ensureGeospatialTables();
  const feature = await prisma.planFeature.findUnique({ where: { id: featureId } });
  if (!feature || feature.kind !== "UNNUMBERED_ERF") return bad("That traced shape is gone. Reload the map.", 404);
  const ring = parseWktPolygon(feature.wkt);
  if (!ring) return bad("That traced shape has no readable outline.", 400);

  const plot = await prisma.plot.findFirst({
    where: { projectId: feature.projectId, number },
    select: { id: true, number: true, sizeSqm: true, geometry: { select: { id: true } } },
  });
  if (!plot) return bad(`There is no plot numbered "${number}" on this project. Add the plot first, then label this shape.`);
  if (plot.geometry) return bad(`Plot ${plot.number} already has a shape on the map. Reshape or delete that one instead.`);

  const wkt = toWktPolygon(ring);
  const [clng, clat] = centroid(ring);
  const mapped = Math.round(areaSqm(ring));

  const size = Number(b.sizeSqm);
  const writeSize = (plot.sizeSqm == null || plot.sizeSqm === 0) && Number.isFinite(size) && size > 0;
  const status = STATUSES.includes(b.status) ? b.status : null;
  const color = b.color ? String(b.color).slice(0, 20) : null;

  try {
    await prisma.$transaction([
      prisma.plotGeometry.create({
        data: {
          plotId: plot.id,
          boundaryWkt: wkt,
          baseWkt: wkt,
          centroidLat: clat,
          centroidLng: clng,
          areaSqmMapped: mapped,
          geomSource: "DERIVED",
          color,
          importBatch: "labelled",
        },
      }),
      ...(writeSize || status
        ? [prisma.plot.update({ where: { id: plot.id }, data: { ...(writeSize ? { sizeSqm: size } : {}), ...(status ? { status } : {}) } })]
        : []),
      prisma.planFeature.delete({ where: { id: featureId } }),
    ]);
    await audit(user, "PLOT_LABELLED", "Plot", plot.id, { featureId, number: plot.number, areaSqmMapped: mapped, sizeWritten: writeSize ? size : null, status, color });
    return ok({ plotId: plot.id, number: plot.number, areaSqmMapped: mapped, sizeWritten: writeSize ? size : null });
  } catch (e) {
    return bad(e.message);
  }
}
