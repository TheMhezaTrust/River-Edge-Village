import { prisma } from "@/lib/prisma";
import { guard, audit, can, forbidden } from "@/lib/auth";
import { ok, bad, created } from "@/lib/api";
import { PLAN_W, PLAN_H, comparePlotNumbers } from "@/lib/plan-layout";
import { ensurePlotCertificateColumn, ensureMemberRecordColumns, ensureGeospatialTables, ensurePlotOwnerDetailTable } from "@/lib/provision";

export async function GET(req) {
  const { error } = await guard("plots:view");
  if (error) return error;
  const sp = req.nextUrl.searchParams;
  const where = {};
  if (sp.get("status")) where.status = sp.get("status");
  if (sp.get("block")) where.block = sp.get("block");
  if (sp.get("q")) where.number = { contains: sp.get("q") };
  // The client selects certificateIssuedAt and purchasedAt, so on a cold start the
  // columns have to exist before this query rather than merely having been asked for.
  await Promise.all([ensurePlotCertificateColumn(), ensureMemberRecordColumns(), ensureGeospatialTables(), ensurePlotOwnerDetailTable()]);
  // The holder is reduced to id and name. Every screen that lists plots shows the
  // name and links to the member record; none uses the email or phone, and this
  // route answers every role with plots:view, including Operations / Site Manager.
  // Contact details stay on /api/members, where lib/popia.js decides who sees them.
  const plots = await prisma.plot.findMany({
    where,
    include: {
      member: { select: { id: true, fullName: true } },
      geometry: { select: { boundaryWkt: true, centroidLat: true, centroidLng: true, areaSqmMapped: true, geomSource: true, geomVerifiedAt: true, color: true } },
      ownerDetail: { select: { submittedAt: true, lockedAt: true, building: true } },
    },
  });
  plots.sort((a, b) => comparePlotNumbers(a.number, b.number));
  return ok(plots);
}

// New erven without survey coordinates are parked in the first free slot on a
// coarse grid so they stay visible on the layout map instead of stacking at 0,0.
function freeSlot(taken) {
  for (let y = 45; y <= PLAN_H - 45; y += 45) {
    for (let x = 45; x <= PLAN_W - 45; x += 45) {
      if (!taken.has(`${x}:${y}`)) return { x, y };
    }
  }
  return { x: PLAN_W / 2, y: PLAN_H / 2 };
}

export async function POST(req) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  try {
    const b = await req.json();
    if (!b.number || !b.price) return bad("Plot number and price are required");
    const number = String(b.number).trim();
    if (!number) return bad("Plot number and price are required");
    const project = await prisma.project.findFirst({ where: { slug: b.projectSlug || "river-edge" } });

    // An optional holder lets one call both file the erf and assign it. Validated up front so
    // neither the update nor the create branch below can link a plot to a member that is not
    // there, and so the "assign to somebody new" rules further down have a real id to use.
    let nextMemberId = null;
    if (b.memberId !== undefined && b.memberId !== "" && b.memberId != null) {
      nextMemberId = Number(b.memberId);
      if (!Number.isInteger(nextMemberId)) return bad("That member does not exist.");
      const holder = await prisma.member.findUnique({ where: { id: nextMemberId }, select: { id: true } });
      if (!holder) return bad("That member does not exist.", 404);
    }

    // A plot number is unique per project (@@unique([projectId, number])), so re-using the
    // number of an erf already on file must NOT insert a second row — that duplicate-key
    // failure is what blocked re-assigning a plot somebody had withdrawn from. Look the
    // number up first and branch on whether that erf is free or still held:
    //   • free  → write the new details onto the existing record (and link the holder), so a
    //             de-assigned plot slides straight to its next owner instead of erroring;
    //   • held  → refuse and name the current holder, because silently overwriting the link
    //             would take the erf off somebody who still has it. De-assign them first.
    const existing = await prisma.plot.findFirst({
      where: { projectId: project.id, number },
      include: { member: { select: { fullName: true } } },
    });

    if (existing) {
      if (existing.memberId) {
        const holder = existing.member?.fullName || "another member";
        return bad(`Plot ${number} is currently assigned to ${holder}. You must de-assign them before assigning it to someone new.`);
      }
      const data = {
        price: Number(b.price),
        status: b.status || existing.status || "AVAILABLE",
      };
      if (b.sizeSqm) data.sizeSqm = Number(b.sizeSqm);
      if ("block" in b) data.block = b.block || null;
      if ("description" in b) data.description = b.description || null;
      if (nextMemberId !== null) {
        data.memberId = nextMemberId;
        // Linking a holder is a sale unless the caller explicitly chose another status.
        if (!b.status) data.status = "SOLD";
      }
      const plot = await prisma.plot.update({ where: { id: existing.id }, data });
      await audit(user, "PLOT_UPDATED", "Plot", plot.id, { number, reusedExisting: true, memberId: plot.memberId });
      return ok(plot);
    }

    // Genuinely new erf. Bringing a plot onto the plan is held behind plots:create,
    // which only the Main Administrator carries; re-assigning an existing free erf
    // above stays a plots:manage power. Without survey coordinates it is parked in
    // the first free slot on a coarse grid so it stays visible on the layout map
    // instead of stacking at 0,0.
    if (!can(user, "plots:create")) return forbidden();
    let position = b.x != null && b.y != null ? { x: Number(b.x), y: Number(b.y) } : null;
    if (!position) {
      const taken = await prisma.plot.findMany({ where: { projectId: project.id }, select: { x: true, y: true } });
      position = freeSlot(new Set(taken.map((p) => `${Math.round(p.x / 45) * 45}:${Math.round(p.y / 45) * 45}`)));
    }
    const plot = await prisma.plot.create({
      data: {
        number,
        sizeSqm: b.sizeSqm ? Number(b.sizeSqm) : 800,
        price: Number(b.price),
        status: b.status || (nextMemberId !== null ? "SOLD" : "AVAILABLE"),
        description: b.description || null,
        block: b.block || null,
        x: position.x,
        y: position.y,
        projectId: project.id,
        memberId: nextMemberId,
      },
    });
    await audit(user, "PLOT_CREATED", "Plot", plot.id, plot.number);
    return created(plot);
  } catch (e) {
    // The find-first above closes the normal duplicate-number path; this only fires on a race
    // where two creates for the same new number land at once, and keeps the message readable
    // instead of leaking a raw constraint error.
    return bad(e.code === "P2002" ? "That plot number already exists in this project." : e.message);
  }
}
