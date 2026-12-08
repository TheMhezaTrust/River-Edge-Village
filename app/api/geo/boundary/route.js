import { prisma } from "@/lib/prisma";
import { guard, audit } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureGeospatialTables } from "@/lib/provision";
import { toWktPolygon, areaSqm } from "@/lib/geo";

// Moving the outer boundary of the farm. This is the one shape on the map that says
// what the Trust owns rather than how an erf is recorded, so it is gated on its own
// permission (geo:boundary, Main Administrator only) instead of plots:manage.
//
// Each adjustment is appended as a new DERIVED row rather than written over the old
// one: lib/site-geo picks the strongest source and, within a source, the newest, so a
// surveyor's diagram still outranks anything drawn here and the earlier outline
// survives as history.
export async function PUT(req) {
  const { user, error } = await guard("geo:boundary");
  if (error) return error;
  const b = await req.json().catch(() => ({}));

  if (!Array.isArray(b.ring) || b.ring.length < 3) return bad("The farm boundary needs at least three corners.");
  if (!b.ring.every((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
    return bad("Every corner must be a longitude/latitude pair.");
  }

  const ring = b.ring.map(([lng, lat]) => [Number(lng), Number(lat)]);
  const areaHa = Math.round((areaSqm(ring) / 10000) * 100) / 100;
  if (!(areaHa > 0.5)) return bad("That outline is smaller than a single erf. Check the corners.");

  const slug = b.projectSlug || "river-edge";
  const project = await prisma.project.findFirst({ where: { slug }, select: { id: true } });
  if (!project) return bad("Project not found", 404);

  await ensureGeospatialTables();
  const wkt = toWktPolygon(ring);
  try {
    const saved = await prisma.farmBoundary.create({
      data: {
        projectId: project.id,
        wkt,
        baseWkt: wkt,
        areaHa,
        crs: "EPSG:4326",
        source: b.source ? String(b.source).slice(0, 160) : "Adjusted in the map editor",
        geomSource: "DERIVED",
        importBatch: "editor-boundary",
      },
    });
    await audit(user, "FARM_BOUNDARY_UPDATED", "Project", project.id, { id: saved.id, areaHa, corners: ring.length });
    return ok({ id: saved.id, areaHa, corners: ring.length });
  } catch (e) {
    return bad(e.message);
  }
}
