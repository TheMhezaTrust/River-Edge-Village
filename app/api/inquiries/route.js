import { prisma } from "@/lib/prisma";
import { guard, audit } from "@/lib/auth";
import { ok, created } from "@/lib/api";
import { ensureInquirySla, ensureInquiryReplyTable } from "@/lib/provision";
import { isReplied } from "@/lib/inquiry-sla";

export async function GET(req) {
  const { error } = await guard("inquiries:view");
  if (error) return error;
  await Promise.all([ensureInquirySla(), ensureInquiryReplyTable()]);
  const sp = req.nextUrl.searchParams;
  const where = {};
  if (sp.get("status")) where.status = sp.get("status");
  if (sp.get("q")) {
    const q = sp.get("q");
    where.OR = [{ name: { contains: q } }, { email: { contains: q } }, { phone: { contains: q } }];
  }
  const inquiries = await prisma.inquiry.findMany({
    where,
    include: {
      plot: { select: { id: true, number: true } },
      assignees: { select: { user: { select: { id: true, name: true, role: true } } } },
      // A filtered probe on the replies relation: one SENT row is enough to know the
      // customer was reached in-app, so `take: 1` avoids loading the whole history.
      replies: { where: { status: "SENT" }, select: { id: true }, take: 1 },
    },
    orderBy: { createdAt: "desc" },
  });
  return ok(inquiries.map((i) => {
    const { assignees, replies, ...rest } = i;
    return {
      ...rest,
      assignees: assignees.map((a) => a.user),
      replied: isReplied({ markedContactedAt: rest.markedContactedAt, hasSentReply: replies.length > 0 }),
    };
  }));
}

// Manual inquiry creation by staff. `assigneeIds` (multi-select) is authoritative;
// the first id is mirrored onto the legacy assignedTo column so anything still
// reading it is not left stale. With no assignee chosen it defaults to the creator,
// exactly as the single-assignee version did.
export async function POST(req) {
  const { user, error } = await guard("inquiries:manage");
  if (error) return error;
  await ensureInquirySla();
  const b = await req.json();
  const requested = Array.isArray(b.assigneeIds) ? b.assigneeIds.map(Number).filter((n) => Number.isInteger(n)) : [];
  const assigneeIds = [...new Set(requested.length ? requested : [user.id])];
  const inquiry = await prisma.inquiry.create({
    data: {
      name: b.name,
      email: b.email || "",
      phone: b.phone || "",
      message: b.message || null,
      source: b.source || "PHONE",
      plotId: b.plotId ? Number(b.plotId) : null,
      assignedTo: assigneeIds[0] ?? user.id,
      assignees: { create: assigneeIds.map((userId) => ({ userId })) },
    },
    include: {
      plot: { select: { id: true, number: true } },
      assignees: { select: { user: { select: { id: true, name: true, role: true } } } },
    },
  });
  await audit(user, "INQUIRY_CREATED", "Inquiry", inquiry.id, { name: inquiry.name, assigneeIds });
  const { assignees, ...rest } = inquiry;
  return created({ ...rest, assignees: assignees.map((a) => a.user), replied: isReplied({ markedContactedAt: rest.markedContactedAt, hasSentReply: false }) });
}
