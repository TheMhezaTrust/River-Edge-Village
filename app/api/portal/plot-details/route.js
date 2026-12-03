import { prisma } from "@/lib/prisma";
import { getActivePortalSession, unauthorized, audit } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensurePlotOwnerDetailTable } from "@/lib/provision";
import { validateBuilding, validateCorners, detailState, memberView } from "@/lib/owner-detail";

// A member's own details for one of their erven. They can save a draft as often
// as they like while it is open; submitting locks it. Once locked, only staff can
// open it again. Corner coordinates are refused outright once staff have locked
// them — from then on they are part of the estate map and only staff revise them.
export async function PUT(req) {
  const session = await getActivePortalSession();
  if (!session) return unauthorized();
  const b = await req.json().catch(() => ({}));
  const plotId = Number(b.plotId);
  if (!Number.isInteger(plotId)) return bad("Choose which plot these details are for.");

  await ensurePlotOwnerDetailTable();
  // Ownership is checked against the session, so a member cannot write to a plot
  // id that is not theirs by changing the request.
  const plot = await prisma.plot.findFirst({ where: { id: plotId, memberId: session.id }, select: { id: true, number: true } });
  if (!plot) return bad("That plot is not registered to you.", 404);
  const row = await prisma.plotOwnerDetail.findUnique({ where: { plotId } });
  if (row && row.memberId !== session.id) return bad("That plot is not registered to you.", 404);
  if (detailState(row) === "LOCKED") return bad("Your details for this plot are locked. Ask the Trust to open them if something needs to change.", 409);

  const data = {};
  if ("building" in b) {
    const v = validateBuilding(b.building);
    if (v.error) return bad(v.error);
    data.building = v.value ? JSON.stringify(v.value) : null;
  }
  if ("corners" in b) {
    if (row?.coordsLockedAt) return bad("The corner coordinates for this plot have been locked by the Trust and can no longer be changed here.", 409);
    const v = validateCorners(b.corners);
    if (v.error) return bad(v.error);
    data.corners = v.value ? JSON.stringify(v.value) : null;
  }
  if ("notes" in b) data.notes = b.notes ? String(b.notes).trim().slice(0, 2000) : null;
  if (b.submit) {
    data.submittedAt = new Date();
    data.lockedAt = new Date();
  }
  if (!Object.keys(data).length) return bad("Nothing to save.");

  try {
    const saved = row
      ? await prisma.plotOwnerDetail.update({ where: { plotId }, data })
      : await prisma.plotOwnerDetail.create({ data: { plotId, memberId: session.id, ...data } });
    if (b.submit) {
      await audit(null, "PLOT_DETAILS_SUBMITTED", "Plot", plotId, { number: plot.number, member: session.id });
    }
    return ok(memberView(saved));
  } catch (e) {
    return bad(e.message);
  }
}
