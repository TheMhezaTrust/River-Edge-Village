import { prisma } from "@/lib/prisma";
import { ok, bad } from "@/lib/api";
import { ensureInquirySla, ensureInquiryReplyTable } from "@/lib/provision";
import { slaCutoff, slaAlertBody, assigneeUserIds, findMainAdmin } from "@/lib/inquiry-sla";

// Vercel Cron hits this once a day (see vercel.json). It is not behind a staff
// cookie — a scheduler cannot sign in — so it authenticates on the shared
// CRON_SECRET instead. Vercel sends `Authorization: Bearer <CRON_SECRET>`
// automatically when the env var is set; anything else is refused. With no secret
// configured the route stays shut rather than running open, so a stray request can
// never write messages into staff inboxes.
function authorized(req) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.get("authorization") || "";
  return header === `Bearer ${secret}`;
}

export async function GET(req) {
  if (!authorized(req)) return bad("Unauthorized", 401);

  // Both the SLA columns and the replies table are read below, and on a cold
  // instance neither may exist yet.
  await Promise.all([ensureInquirySla(), ensureInquiryReplyTable()]);

  const cutoff = slaCutoff();

  // Neglected leads: old enough, never acknowledged (no Mark as Contacted stamp),
  // no delivered in-app reply, and not already escalated. `replies: { none: ... }`
  // keeps a FAILED send from counting as a reply, matching the badge rule.
  const stale = await prisma.inquiry.findMany({
    where: {
      createdAt: { lt: cutoff },
      markedContactedAt: null,
      slaAlertSent: false,
      replies: { none: { status: "SENT" } },
    },
    select: {
      id: true,
      name: true,
      assignees: { select: { userId: true } },
    },
  });

  if (stale.length === 0) return ok({ escalated: 0 });

  // Every alert is an internal Message, which needs a sender. The Main Admin is the
  // natural voice for a system escalation and always a recipient anyway; fall back
  // to any active administrator, then to any active account, so the run still fires
  // if the designation has not been applied yet.
  const mainAdmin = await findMainAdmin(prisma);
  const sender =
    mainAdmin ||
    (await prisma.user.findFirst({ where: { role: "ADMIN", isActive: true }, select: { id: true }, orderBy: { id: "asc" } })) ||
    (await prisma.user.findFirst({ where: { isActive: true }, select: { id: true }, orderBy: { id: "asc" } }));

  if (!sender) return ok({ escalated: 0, skipped: "no active staff to send from" });

  const messages = [];
  const escalatedIds = [];
  for (const inquiry of stale) {
    // Recipients: every assignee for this specific inquiry, plus the Main Admin —
    // regardless of whether the assignees hold an administrator role.
    const recipients = new Set(assigneeUserIds(inquiry.assignees));
    if (mainAdmin) recipients.add(mainAdmin.id);
    if (recipients.size === 0) continue;

    const body = slaAlertBody(inquiry.name);
    for (const toId of recipients) {
      messages.push({ subject: "SLA Warning", body, fromId: sender.id, toId });
    }
    escalatedIds.push(inquiry.id);
  }

  if (messages.length === 0) return ok({ escalated: 0 });

  await prisma.message.createMany({ data: messages });
  // Flip the flag only after the alerts are written, so a failure between the two
  // leaves the inquiry eligible next run rather than silently swallowed.
  await prisma.inquiry.updateMany({ where: { id: { in: escalatedIds } }, data: { slaAlertSent: true } });

  return ok({ escalated: escalatedIds.length, messages: messages.length });
}
