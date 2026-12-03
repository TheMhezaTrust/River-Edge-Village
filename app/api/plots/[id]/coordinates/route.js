import { prisma } from "@/lib/prisma";
import { guard, audit, verifyConfirmToken } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureGeospatialTables, ensurePlotOwnerDetailTable } from "@/lib/provision";
import { validateCorners, parseJson } from "@/lib/owner-detail";
import { evaluateCorners, lockCoordinates, unlockCoordinates } from "@/lib/geo-fit";

// Corner coordinates for one erf. Staff check them (check: true), lock them
// (re-fitting the whole map), or undo a lock. Locking is final for the member:
// from then on only staff with plots:manage can revise the corners, by locking
// new ones here. Corners may come in the body (staff entering or correcting
// them) or, when absent, from what the member submitted.
export async function POST(req, { params }) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  const { id } = await params;
  const plotId = Number(id);
  const b = await req.json().catch(() => ({}));

  let corners = null;
  if (b.corners != null) {
    const v = validateCorners(b.corners);
    if (v.error) return bad(v.error);
    corners = v.value;
  }

  if (b.check) {
    await Promise.all([ensureGeospatialTables(), ensurePlotOwnerDetailTable()]);
    const plot = await prisma.plot.findUnique({ where: { id: plotId }, select: { geometry: { select: { baseWkt: true, boundaryWkt: true } }, ownerDetail: { select: { corners: true } } } });
    if (!plot) return bad("Plot not found", 404);
    const list = corners ?? parseJson(plot.ownerDetail?.corners, []);
    const { ring, ...check } = evaluateCorners(list, plot.geometry?.baseWkt || plot.geometry?.boundaryWkt);
    return ok({ check, ring });
  }

  if (!(await verifyConfirmToken(b.confirmToken))) {
    return bad("Password confirmation required or expired. Please try again.", 401);
  }
  const override = b.override ? String(b.override).trim() : null;
  if (b.override != null && !override) return bad("Give the reason these corners are being locked below the GPS standard.");

  try {
    const before = await prisma.plotGeometry.findUnique({ where: { plotId }, select: { boundaryWkt: true, geomSource: true } });
    const res = await lockCoordinates({ plotId, corners, user, override });
    if (res.error) return res.check ? ok({ locked: false, error: res.error, check: { ...res.check, ring: undefined } }) : bad(res.error, res.status || 400);
    const after = await prisma.plotGeometry.findUnique({ where: { plotId }, select: { boundaryWkt: true, geomSource: true } });
    await audit(user, "PLOT_COORDINATES_LOCKED", "Plot", plotId, { number: res.plot.number, override, fit: { kind: res.fit.kind, plotsUsed: res.fit.plotsUsed, rmsM: res.fit.rmsM } }, before, after);
    return ok({ locked: true, check: { ...res.check, ring: undefined }, fit: res.fit });
  } catch (e) {
    return bad(e.message);
  }
}

export async function DELETE(req, { params }) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  const { id } = await params;
  const plotId = Number(id);
  const token = req.nextUrl.searchParams.get("confirmToken") || (await req.json().catch(() => ({}))).confirmToken;
  if (!(await verifyConfirmToken(token))) {
    return bad("Password confirmation required or expired. Please try again.", 401);
  }
  try {
    const res = await unlockCoordinates({ plotId, user });
    if (res.error) return bad(res.error);
    await audit(user, "PLOT_COORDINATES_UNLOCKED", "Plot", plotId, { fit: { kind: res.fit.kind, plotsUsed: res.fit.plotsUsed } });
    return ok({ unlocked: true, fit: res.fit });
  } catch (e) {
    return bad(e.message);
  }
}
