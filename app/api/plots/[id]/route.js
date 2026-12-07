import { prisma } from "@/lib/prisma";
import { guard, audit } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensurePlotCertificateColumn, ensureMemberRecordColumns, ensureInquirySla, ensureGeospatialTables, ensurePlotOwnerDetailTable } from "@/lib/provision";
import { seesMemberFinancials, MEMBER_CONTACT_SELECT } from "@/lib/popia";

export async function GET(req, { params }) {
  const { user, error } = await guard("plots:view");
  if (error) return error;
  const { id } = await params;
  // The finance branch below includes the full Inquiry rows, which now carry the
  // SLA columns, so ensureInquirySla has to run alongside the geometry tables.
  await Promise.all([ensurePlotCertificateColumn(), ensureMemberRecordColumns(), ensureInquirySla(), ensureGeospatialTables(), ensurePlotOwnerDetailTable()]);
  // plots:view reaches Operations / Site Manager, which may not see what a member
  // owes. That role gets the holder as a contact (lib/popia.js) and no payments or
  // inquiries — the same wall /api/members applies, here applied at the select so
  // the fields never leave the database.
  const full = seesMemberFinancials(user);
  const { plots: _ignored, ...holderContact } = MEMBER_CONTACT_SELECT;
  // Named fields, not `member: true`: the full row carries the password hash and the
  // Blob URL of the member's photo, and neither may be fetched for a browser.
  const holderFull = {
    id: true, fullName: true, idNumber: true, dateOfBirth: true, gender: true, maritalStatus: true, nationality: true,
    physicalAddress: true, postalAddress: true, phone: true, email: true, purchasePrice: true, purchaseDate: true,
    paymentPlan: true, beneficiaries: true, notes: true, isActive: true, isArchived: true, createdAt: true,
  };
  const plot = await prisma.plot.findUnique({
    where: { id: Number(id) },
    include: full
      ? { project: true, member: { select: holderFull }, payments: { orderBy: { date: "desc" } }, inquiries: true, geometry: true, ownerDetail: true }
      : { project: { select: { id: true, name: true, slug: true } }, member: { select: holderContact }, geometry: true, ownerDetail: true },
  });
  if (!plot) return bad("Plot not found", 404);
  return ok(plot);
}

export async function PUT(req, { params }) {
  const { user, error } = await guard("plots:manage");
  if (error) return error;
  const { id } = await params;
  const b = await req.json();
  const allowed = ["number", "sizeSqm", "price", "status", "description", "block"];
  const data = {};
  for (const k of allowed) if (k in b) data[k] = b[k];

  if ("price" in data) {
    const n = Number(data.price);
    if (data.price === "" || Number.isNaN(n) || n < 0) return bad("Price must be zero or more.");
    data.price = n;
  }
  if ("sizeSqm" in data) {
    const n = Number(data.sizeSqm);
    if (!Number.isInteger(n) || n <= 0) return bad("Size must be a whole number of square metres.");
    data.sizeSqm = n;
  }
  if ("number" in data) {
    data.number = String(data.number ?? "").trim();
    if (!data.number) return bad("A plot number is required.");
  }
  // The certificate flag arrives as a boolean from the UI but is stored as the
  // moment it was issued, so the portal can show a date rather than a bare yes.
  if ("certificateIssued" in b) data.certificateIssuedAt = b.certificateIssued ? new Date() : null;
  if ("purchasedAt" in b) {
    if (!b.purchasedAt) data.purchasedAt = null;
    else {
      const d = new Date(b.purchasedAt);
      if (Number.isNaN(d.getTime())) return bad("Date of purchase is not a valid date.");
      data.purchasedAt = d;
    }
  }

  await Promise.all([ensurePlotCertificateColumn(), ensureMemberRecordColumns()]);

  // Reassigning the holder is what lets the member record be corrected against
  // the signed contract, so the member has to exist and the plot cannot end up
  // both held and available.
  if ("memberId" in b) {
    const next = b.memberId === "" || b.memberId == null ? null : Number(b.memberId);
    if (next === null) {
      data.memberId = null;
      if (!("status" in data)) data.status = "AVAILABLE";
    } else {
      if (!Number.isInteger(next)) return bad("That member does not exist.");
      const holder = await prisma.member.findUnique({ where: { id: next }, select: { id: true } });
      if (!holder) return bad("That member does not exist.", 404);
      data.memberId = next;
      if (!("status" in data)) data.status = "SOLD";
    }
  }
  if (data.status === "AVAILABLE") data.memberId = null;

  const plotId = Number(id);
  if (data.number != null) {
    const current = await prisma.plot.findUnique({ where: { id: plotId }, select: { projectId: true, number: true } });
    if (!current) return bad("Plot not found", 404);
    if (data.number !== current.number) {
      const clash = await prisma.plot.findFirst({
        where: { projectId: current.projectId, number: data.number, id: { not: plotId } },
        select: { id: true },
      });
      if (clash) return bad(`Plot ${data.number} already exists in this project.`);
    }
  }

  try {
    const plot = await prisma.plot.update({ where: { id: plotId }, data });
    await audit(user, "PLOT_UPDATED", "Plot", plot.id, data);
    return ok(plot);
  } catch (e) {
    return bad(e.message);
  }
}

export async function DELETE(req, { params }) {
  // Taking an erf off the plan for good is held behind plots:delete, which only the
  // Main Administrator carries — reshaping or re-pricing a plot stays plots:manage.
  const { user, error } = await guard("plots:delete");
  if (error) return error;
  const { id } = await params;
  try {
    await prisma.plot.delete({ where: { id: Number(id) } });
    await audit(user, "PLOT_DELETED", "Plot", id);
    return ok({ ok: true });
  } catch (e) {
    return bad("Cannot delete a plot with payments or inquiries attached");
  }
}
