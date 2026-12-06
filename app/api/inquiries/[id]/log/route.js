import { prisma } from "@/lib/prisma";
import { guard, audit, can, forbidden } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureInquirySla } from "@/lib/provision";

// Logging a contact is the office saying "we reached this prospect, here is what was
// said, and here is whether we owe them a follow-up". It replaces the old one-click
// Mark as Contacted: the acknowledgement is now an append-only InquiryLog entry plus
// the SLA/follow-up state it drives. Open to both write tiers — inquiries:manage
// (office) and inquiries:progress (Operations / Site Manager) — exactly as the button
// it replaces was.
export async function POST(req, { params }) {
  const { user, error } = await guard("inquiries:view");
  if (error) return error;
  if (!can(user, "inquiries:manage") && !can(user, "inquiries:progress")) return forbidden();

  const { id } = await params;
  const inquiryId = Number(id);
  const b = await req.json();

  const notes = (b.notes || "").trim();
  if (!notes) return bad("Communication notes are required");
  if (notes.length > 4000) return bad("Communication notes are too long (4000 character limit)");

  const followUpRequired = b.followUpRequired === true || b.followUpRequired === "true";
  let nextFollowUpDate = null;
  if (followUpRequired) {
    if (!b.nextFollowUpDate) return bad("A follow-up date is required when a follow-up is needed");
    const d = new Date(b.nextFollowUpDate);
    if (Number.isNaN(d.getTime())) return bad("Follow-up date is not valid");
    nextFollowUpDate = d;
  }

  // The write below touches the log table and the follow-up columns, so on a cold
  // instance they must exist first.
  await ensureInquirySla();

  const current = await prisma.inquiry.findUnique({
    where: { id: inquiryId },
    select: { status: true, markedContactedAt: true },
  });
  if (!current) return bad("Inquiry not found", 404);

  const [log] = await prisma.$transaction([
    prisma.inquiryLog.create({
      data: {
        inquiryId,
        userId: user.id,
        // Snapshot the name rather than only the id: this is a history that must
        // still read correctly if the staff account is later removed.
        authorName: user.name || "Staff",
        notes,
        followUpRequired,
        nextFollowUpDate,
      },
    }),
    prisma.inquiry.update({
      where: { id: inquiryId },
      data: {
        // The first acknowledged contact stamps the SLA green; later logs keep the
        // original first-contact time so the badge reflects when the lead was reached.
        markedContactedAt: current.markedContactedAt || new Date(),
        // Reaching a still-new lead moves it to Contacted, mirroring a sent reply.
        status: current.status === "NEW" ? "CONTACTED" : current.status,
        // Mirror the newest log's follow-up onto the inquiry so the Follow-ups Due
        // view and the cron filter on one column, and re-arm the overdue alert.
        nextFollowUpDate,
        followUpAlertSent: false,
      },
    }),
  ]);

  await audit(user, "INQUIRY_CONTACT_LOGGED", "Inquiry", inquiryId, { followUpRequired, nextFollowUpDate });
  return ok(log);
}
