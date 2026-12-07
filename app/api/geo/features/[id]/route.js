import { prisma } from "@/lib/prisma";
import { guard, audit } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureGeospatialTables } from "@/lib/provision";
import { toWktPolygon } from "@/lib/geo";

// Reshaping, recolouring, relabelling or removing one drawn map element. Like the
// collection route, this is a plots:manage records correction — a road or dam is not
// an erf, so the create/delete lifecycle restriction on plots does not apply.

export async function PUT(req, { params }) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  const { id } = await params;
  const featureId = Number(id);
  const b = await req.json().catch(() => ({}));

  await ensureGeospatialTables();
  const existing = await prisma.planFeature.findUnique({ where: { id: featureId } });
  if (!existing) return bad("Map element not found", 404);

  const data = {};
  if (b.ring !== undefined) {
    if (!Array.isArray(b.ring) || b.ring.length < 3) return bad("A map element needs at least three corners.");
    if (!b.ring.every((p) => Array.isArray(p) && p.length >= 2 && Number.isFinite(p[0]) && Number.isFinite(p[1]))) {
      return bad("Every corner must be a longitude/latitude pair.");
    }
    data.wkt = toWktPolygon(b.ring.map(([lng, lat]) => [Number(lng), Number(lat)]));
  }
  if (b.label !== undefined) data.label = b.label ? String(b.label).trim().slice(0, 120) : null;
  if (b.widthM !== undefined) data.widthM = b.widthM != null && Number.isFinite(Number(b.widthM)) ? Number(b.widthM) : null;
  if (b.color !== undefined) data.color = b.color ? String(b.color).slice(0, 20) : null;
  if (!Object.keys(data).length) return bad("Nothing to save.");

  try {
    const saved = await prisma.planFeature.update({ where: { id: featureId }, data });
    await audit(user, "MAP_ELEMENT_UPDATED", "Project", saved.projectId, { id: saved.id, kind: saved.kind, ...data, wkt: data.wkt ? "updated" : undefined });
    return ok({ id: saved.id, kind: saved.kind, label: saved.label, widthM: saved.widthM, color: saved.color });
  } catch (e) {
    return bad(e.message);
  }
}

export async function DELETE(req, { params }) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  const { id } = await params;
  const featureId = Number(id);
  await ensureGeospatialTables();
  try {
    const existing = await prisma.planFeature.findUnique({ where: { id: featureId } });
    if (!existing) return bad("Map element not found", 404);
    await prisma.planFeature.delete({ where: { id: featureId } });
    await audit(user, "MAP_ELEMENT_DELETED", "Project", existing.projectId, { id: featureId, kind: existing.kind });
    return ok({ ok: true });
  } catch (e) {
    return bad(e.message);
  }
}
