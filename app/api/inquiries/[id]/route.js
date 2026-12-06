import { prisma } from "@/lib/prisma";
import { guard, audit, can, forbidden } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureInquiryReplyTable, ensureInquirySla } from "@/lib/provision";
import { isReplied } from "@/lib/inquiry-sla";

const PROGRESS_STATUSES = ["NEW", "CONTACTED", "CLOSED"];

export async function GET(req, { params }) {
  const { error } = await guard("inquiries:view");
  if (error) return error;
  const { id } = await params;
  // The reply history table and the assignee join table are both provisioned on first
  // use, so opening an inquiry must not depend on somebody having written to them yet.
  await Promise.all([ensureInquiryReplyTable(), ensureInquirySla()]);
  const inquiry = await prisma.inquiry.findUnique({
    where: { id: Number(id) },
    include: {
      plot: true,
      assignees: { select: { user: { select: { id: true, name: true, email: true, role: true } } } },
      replies: {
        orderBy: { createdAt: "desc" },
        include: { sentBy: { select: { id: true, name: true } } },
      },
    },
  });
  if (!inquiry) return bad("Inquiry not found", 404);
  const { assignees, replies, ...rest } = inquiry;
  return ok({
    ...rest,
    assignees: assignees.map((a) => a.user),
    replies,
    replied: isReplied({
      markedContactedAt: rest.markedContactedAt,
      hasSentReply: replies.some((r) => r.status === "SENT"),
    }),
  });
}

export async function PUT(req, { params }) {
  const { user, error } = await guard("inquiries:view");
  if (error) return error;
  // Two tiers of write. inquiries:manage owns the whole record; inquiries:progress
  // (Operations / Site Manager) may only move the status, acknowledge a reply and add
  // staff notes, so the field allowlist depends on which of the two the caller holds.
  const canManage = can(user, "inquiries:manage");
  if (!canManage && !can(user, "inquiries:progress")) return forbidden();
  const { id } = await params;
  const b = await req.json();
  // CONVERTED is set by the convert route, which creates the member record this
  // role cannot reach — so it is not a status the progress tier may pick.
  if (!canManage && "status" in b && !PROGRESS_STATUSES.includes(b.status)) {
    return bad("Only the office can mark an inquiry as converted", 403);
  }
  await ensureInquirySla();

  const allowed = canManage
    ? ["status", "followUpDate", "notes", "name", "email", "phone", "message"]
    : ["status", "notes"];
  const data = {};
  for (const k of allowed) if (k in b) data[k] = b[k] === "" ? null : b[k];

  // "Mark as Contacted" is the manual SLA acknowledgement: it stamps the time the
  // office says the prospect was reached (often from a personal Gmail or WhatsApp,
  // which leaves no reply row) and, mirroring a successful in-app send, lifts a still
  // NEW lead to CONTACTED. Available to both tiers — it is the same assertion as
  // moving the status to Contacted, which the progress tier already holds.
  if (b.markContacted) {
    data.markedContactedAt = new Date();
    if (!("status" in data) && b.status === undefined) {
      const current = await prisma.inquiry.findUnique({ where: { id: Number(id) }, select: { status: true } });
      if (current && current.status === "NEW") data.status = "CONTACTED";
    }
  }

  // Reassignment is a manage-tier action (the progress tier may not reassign). The
  // join table is replaced wholesale from the submitted id list, and the first id is
  // mirrored onto the legacy assignedTo column so it never reads stale.
  const reassign = canManage && Array.isArray(b.assigneeIds);
  let assigneeIds = null;
  if (reassign) {
    assigneeIds = [...new Set(b.assigneeIds.map(Number).filter((n) => Number.isInteger(n)))];
    data.assignedTo = assigneeIds[0] ?? null;
  }

  const inquiry = await prisma.$transaction(async (tx) => {
    if (reassign) {
      await tx.inquiryAssignee.deleteMany({ where: { inquiryId: Number(id) } });
      if (assigneeIds.length) {
        await tx.inquiryAssignee.createMany({
          data: assigneeIds.map((userId) => ({ inquiryId: Number(id), userId })),
        });
      }
    }
    return tx.inquiry.update({ where: { id: Number(id) }, data });
  });

  await audit(user, b.markContacted ? "INQUIRY_MARKED_CONTACTED" : "INQUIRY_UPDATED", "Inquiry", inquiry.id, reassign ? { ...data, assigneeIds } : data);
  return ok(inquiry);
}

export async function DELETE(req, { params }) {
  const { user, error } = await guard("inquiries:manage");
  if (error) return error;
  const { id } = await params;
  await ensureInquirySla();
  await prisma.inquiry.delete({ where: { id: Number(id) } });
  await audit(user, "INQUIRY_DELETED", "Inquiry", id);
  return ok({ ok: true });
}
