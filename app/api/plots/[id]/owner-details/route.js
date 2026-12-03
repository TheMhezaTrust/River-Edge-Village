import { prisma } from "@/lib/prisma";
import { guard, audit, verifyConfirmToken } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensurePlotOwnerDetailTable } from "@/lib/provision";
import { validateBuilding, parseJson, detailState } from "@/lib/owner-detail";

export async function GET(req, { params }) {
  const { error } = await guard("plots:view");
  if (error) return error;
  const { id } = await params;
  await ensurePlotOwnerDetailTable();
  const row = await prisma.plotOwnerDetail.findUnique({ where: { plotId: Number(id) } });
  if (!row) return ok({ state: "OPEN", detail: null });
  return ok({
    state: detailState(row),
    detail: { ...row, building: parseJson(row.building), corners: parseJson(row.corners, []) },
  });
}

// Staff actions on what a member entered:
//   { action: "UNLOCK", note }  — let the member amend their details once more
//   { action: "LOCK" }          — close it again without waiting for the member
//   { action: "EDIT", building?, notes?, modelUrl? } — staff correct it directly
// Corners are not edited here; they go through /coordinates, which re-fits the map.
// Every action needs a password confirmation, because these details are the
// Trust's record of what each owner said they would build.
export async function PUT(req, { params }) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  const { id } = await params;
  const plotId = Number(id);
  const b = await req.json().catch(() => ({}));
  if (!(await verifyConfirmToken(b.confirmToken))) {
    return bad("Password confirmation required or expired. Please try again.", 401);
  }
  await ensurePlotOwnerDetailTable();
  const row = await prisma.plotOwnerDetail.findUnique({ where: { plotId } });

  const data = {};
  if (b.action === "UNLOCK") {
    if (!row || detailState(row) !== "LOCKED") return bad("There is nothing locked to unlock on this plot.");
    data.lockedAt = null;
    data.unlockedAt = new Date();
    data.unlockedById = user.id;
    data.unlockNote = b.note ? String(b.note).trim().slice(0, 500) : null;
  } else if (b.action === "LOCK") {
    if (!row) return bad("The member has not entered any details for this plot yet.");
    data.lockedAt = new Date();
    if (!row.submittedAt) data.submittedAt = new Date();
  } else if (b.action === "EDIT") {
    if ("building" in b) {
      const v = validateBuilding(b.building);
      if (v.error) return bad(v.error);
      data.building = v.value ? JSON.stringify(v.value) : null;
    }
    if ("notes" in b) data.notes = b.notes ? String(b.notes).trim().slice(0, 2000) : null;
    if ("modelUrl" in b) {
      const url = String(b.modelUrl || "").trim();
      if (url && !/^https:\/\//i.test(url)) return bad("The model link must start with https://.");
      data.modelUrl = url || null;
    }
    if (!Object.keys(data).length) return bad("Nothing to change.");
  } else {
    return bad("Unknown action.");
  }

  try {
    let saved;
    if (row) {
      saved = await prisma.plotOwnerDetail.update({ where: { plotId }, data });
    } else {
      const plot = await prisma.plot.findUnique({ where: { id: plotId }, select: { memberId: true } });
      if (!plot) return bad("Plot not found", 404);
      if (!plot.memberId) return bad("This plot has no member to hold the details. Assign the plot first.");
      saved = await prisma.plotOwnerDetail.create({ data: { plotId, memberId: plot.memberId, ...data } });
    }
    await audit(user, `PLOT_DETAILS_${b.action}`, "Plot", plotId, { ...data, building: data.building ? "updated" : undefined }, row ? { building: row.building, notes: row.notes, modelUrl: row.modelUrl, lockedAt: row.lockedAt } : null, { building: saved.building, notes: saved.notes, modelUrl: saved.modelUrl, lockedAt: saved.lockedAt });
    return ok({ state: detailState(saved) });
  } catch (e) {
    return bad(e.message);
  }
}
