import { prisma } from "@/lib/prisma";
import { guard, audit } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureGeospatialTables } from "@/lib/provision";
import { toWktPolygon, parseWktPolygon } from "@/lib/geo";

// The roads, dams and open spaces an administrator draws in the map editor. These
// are PlanFeature rows: the same table the GeoJSON importer writes, so a hand-drawn
// element and an imported one are indistinguishable to every reader. Drawing one is
// a records correction (plots:manage) — it is not an erf, so the create/delete
// lifecycle restriction on plots does not apply here.

// Kinds the editor may draw. UNNUMBERED_ERF and BOUNDARY are import-only: they are
// produced by the importer and are not something an administrator places by hand.
const DRAWABLE_KINDS = ["ROAD", "DAM", "OPEN_SPACE", "SHADED_AREA"];

export async function GET(req) {
  const { error } = await guard("plots:view");
  if (error) return error;
  const slug = req.nextUrl.searchParams.get("project") || "river-edge";
  await ensureGeospatialTables();
  const project = await prisma.project.findFirst({ where: { slug }, select: { id: true } });
  if (!project) return bad("Project not found", 404);
  const rows = await prisma.planFeature.findMany({ where: { projectId: project.id }, orderBy: { id: "asc" } });
  return ok(
    rows
      .map((f) => ({ id: f.id, kind: f.kind, label: f.label, widthM: f.widthM, color: f.color, ring: parseWktPolygon(f.wkt) }))
      .filter((f) => f.ring)
  );
}

export async function POST(req) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  const b = await req.json().catch(() => ({}));
  const kind = String(b.kind || "").toUpperCase();
  if (!DRAWABLE_KINDS.includes(kind)) return bad(`A map element must be one of: ${DRAWABLE_KINDS.join(", ")}.`);
  if (!Array.isArray(b.ring) || b.ring.length < 3) return bad("A map element needs at least three corners.");
  if (!b.ring.every((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
    return bad("Every corner must be a longitude/latitude pair.");
  }

  const slug = b.projectSlug || "river-edge";
  await ensureGeospatialTables();
  const project = await prisma.project.findFirst({ where: { slug }, select: { id: true } });
  if (!project) return bad("Project not found", 404);

  const ring = b.ring.map(([lng, lat]) => [Number(lng), Number(lat)]);
  const data = {
    projectId: project.id,
    kind,
    label: b.label ? String(b.label).trim().slice(0, 120) : null,
    wkt: toWktPolygon(ring),
    widthM: b.widthM != null && Number.isFinite(Number(b.widthM)) ? Number(b.widthM) : null,
    color: b.color ? String(b.color).slice(0, 20) : null,
    geomSource: "SURVEYED",
  };
  try {
    const saved = await prisma.planFeature.create({ data });
    await audit(user, "MAP_ELEMENT_CREATED", "Project", project.id, { id: saved.id, kind, label: saved.label });
    return ok({ id: saved.id, kind: saved.kind, label: saved.label, widthM: saved.widthM, color: saved.color, ring });
  } catch (e) {
    return bad(e.message);
  }
}
