import { prisma } from "@/lib/prisma";
import { guard, audit } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureGeospatialTables } from "@/lib/provision";

// Bulk update from the map editor's selection bar: { ids: [...], status?, price?,
// sizeSqm?, color? }. status/price/sizeSqm land on Plot; color is the draw override
// on the plot's mapped shape (PlotGeometry), so it only affects erven that have one.
export async function PUT(req) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  const b = await req.json();
  if (!Array.isArray(b.ids) || b.ids.length === 0) return bad("ids array is required");
  const ids = b.ids.map(Number);

  const data = {};
  if (b.status) data.status = b.status;
  if (b.price != null) data.price = Number(b.price);
  if (b.sizeSqm != null) {
    const n = Number(b.sizeSqm);
    if (!Number.isInteger(n) || n <= 0) return bad("Size must be a whole number of square metres.");
    data.sizeSqm = n;
  }
  if (data.status === "AVAILABLE") data.memberId = null;

  let updated = 0;
  if (Object.keys(data).length) {
    const result = await prisma.plot.updateMany({ where: { id: { in: ids } }, data });
    updated = result.count;
  }

  let recolored = 0;
  if (b.color !== undefined) {
    await ensureGeospatialTables();
    const color = b.color ? String(b.color).slice(0, 20) : null;
    const result = await prisma.plotGeometry.updateMany({ where: { plotId: { in: ids } }, data: { color } });
    recolored = result.count;
  }

  await audit(user, "PLOTS_BULK_UPDATED", "Plot", null, { count: Math.max(updated, recolored), data, color: b.color });
  return ok({ updated, recolored });
}

// Bulk delete from the map editor's selection bar: DELETE /api/plots/bulk?ids=1,2,3.
// The ids ride on the query string because the client's del() sends no body. Taking
// erven off the plan for good is held behind plots:delete, which only the Main
// Administrator carries. Plots with payments or inquiries attached are refused and
// reported back rather than silently dropped.
export async function DELETE(req) {
  const { user, error } = await guard("plots:delete");
  if (error) return error;
  const ids = (req.nextUrl.searchParams.get("ids") || "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  if (!ids.length) return bad("ids are required");

  const blocked = await prisma.plot.findMany({
    where: { id: { in: ids }, OR: [{ payments: { some: {} } }, { inquiries: { some: {} } }] },
    select: { number: true },
  });
  if (blocked.length) {
    return bad(`${blocked.length} of these erven have payments or inquiries attached and cannot be deleted: ${blocked.map((p) => p.number).join(", ")}.`);
  }

  try {
    const result = await prisma.plot.deleteMany({ where: { id: { in: ids } } });
    await audit(user, "PLOTS_BULK_DELETED", "Plot", null, { count: result.count, ids });
    return ok({ deleted: result.count });
  } catch (e) {
    return bad("Some of these erven could not be deleted because they have payments or inquiries attached.");
  }
}
