import { prisma } from "@/lib/prisma";
import { guard, audit, can, forbidden } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureInquiryReplyTable } from "@/lib/provision";

const PROGRESS_STATUSES = ["NEW", "CONTACTED", "CLOSED"];

export async function GET(req, { params }) {
  const { error } = await guard("inquiries:view");
  if (error) return error;
  const { id } = await params;
  // The reply history table is provisioned on first use, so opening an inquiry
  // must not depend on someone having sent a reply first.
  await ensureInquiryReplyTable();
  const inquiry = await prisma.inquiry.findUnique({
    where: { id: Number(id) },
    include: {
      plot: true,
      assignee: { select: { id: true, name: true, email: true } },
      replies: {
        orderBy: { createdAt: "desc" },
        include: { sentBy: { select: { id: true, name: true } } },
      },
    },
  });
  if (!inquiry) return bad("Inquiry not found", 404);
  return ok(inquiry);
}

export async function PUT(req, { params }) {
  const { user, error } = await guard("inquiries:view");
  if (error) return error;
  // Two tiers of write. inquiries:manage owns the whole record; inquiries:progress
  // (Operations / Site Manager) may only move the status and add staff notes, so
  // the field allowlist depends on which of the two the caller holds.
  const canManage = can(user, "inquiries:manage");
  if (!canManage && !can(user, "inquiries:progress")) return forbidden();
  const { id } = await params;
  const b = await req.json();
  // CONVERTED is set by the convert route, which creates the member record this
  // role cannot reach — so it is not a status the progress tier may pick.
  if (!canManage && "status" in b && !PROGRESS_STATUSES.includes(b.status)) {
    return bad("Only the office can mark an inquiry as converted", 403);
  }
  const allowed = canManage
    ? ["status", "assignedTo", "followUpDate", "notes", "name", "email", "phone", "message"]
    : ["status", "notes"];
  const data = {};
  for (const k of allowed) if (k in b) data[k] = b[k] === "" ? null : b[k];
  if (canManage && "assignedTo" in b) data.assignedTo = b.assignedTo ? Number(b.assignedTo) : null;
  const inquiry = await prisma.inquiry.update({ where: { id: Number(id) }, data });
  await audit(user, "INQUIRY_UPDATED", "Inquiry", inquiry.id, data);
  return ok(inquiry);
}

export async function DELETE(req, { params }) {
  const { user, error } = await guard("inquiries:manage");
  if (error) return error;
  const { id } = await params;
  await prisma.inquiry.delete({ where: { id: Number(id) } });
  await audit(user, "INQUIRY_DELETED", "Inquiry", id);
  return ok({ ok: true });
}
