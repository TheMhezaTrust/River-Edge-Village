import { prisma } from "@/lib/prisma";
import { ok, bad } from "@/lib/api";
import { ensureInquirySla, ensureInquiryReplyTable } from "@/lib/provision";
import { slaCutoff, slaAlertBody, followUpOverdueCutoff, followUpAlertBody, assigneeUserIds, findMainAdmin } from "@/lib/inquiry-sla";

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

  // The SLA columns, the follow-up columns, the log table and the replies table are
  // all read below, and on a cold instance none may exist yet.
  await Promise.all([ensureInquirySla(), ensureInquiryReplyTable()]);

  const cutoff = slaCutoff();
  const followUpCutoff = followUpOverdueCutoff();

  // Rule A — neglected leads: old enough, never acknowledged (no Mark as Contacted
  // stamp), no delivered in-app reply, and not already escalated. `replies: { none }`
  // keeps a FAILED send from counting as a reply, matching the badge rule.
  const stale = await prisma.inquiry.findMany({
    where: {
      createdAt: { lt: cutoff },
      markedContactedAt: null,
      slaAlertSent: false,
      replies: { none: { status: "SENT" } },
    },
    select: { id: true, name: true, assignees: { select: { userId: true } } },
  });

  // Rule B — overdue follow-ups: a contact was logged with a follow-up date that has
  // now passed by more than the grace day, and nobody has logged a new contact since
  // (logging one moves nextFollowUpDate on and re-arms followUpAlertSent). The two
  // rules are mutually exclusive: B requires a log, which stamps markedContactedAt and
  // so rules the inquiry out of A.
  const overdue = await prisma.inquiry.findMany({
    where: {
      followUpAlertSent: false,
      nextFollowUpDate: { lt: followUpCutoff },
    },
    select: { id: true, name: true, nextFollowUpDate: true, assignees: { select: { userId: true } } },
  });

  if (stale.length === 0 && overdue.length === 0) return ok({ escalated: 0, overdueFollowUps: 0 });

  // Every alert is an internal Message, which needs a sender. The Main Admin is the
  // natural voice for a system escalation and always a recipient anyway; fall back
  // to any active administrator, then to any active account, so the run still fires
  // if the designation has not been applied yet.
  const mainAdmin = await findMainAdmin(prisma);
  const sender =
    mainAdmin ||
    (await prisma.user.findFirst({ where: { role: "ADMIN", isActive: true }, select: { id: true }, orderBy: { id: "asc" } })) ||
    (await prisma.user.findFirst({ where: { isActive: true }, select: { id: true }, orderBy: { id: "asc" } }));

  if (!sender) return ok({ escalated: 0, overdueFollowUps: 0, skipped: "no active staff to send from" });

  const messages = [];
  const escalatedIds = [];
  const followUpIds = [];

  // Recipients for both rules: every assignee for that specific inquiry, plus the
  // Main Admin — regardless of whether the assignees hold an administrator role.
  const push = (inquiry, subject, body, idBucket) => {
    const recipients = new Set(assigneeUserIds(inquiry.assignees));
    if (mainAdmin) recipients.add(mainAdmin.id);
    if (recipients.size === 0) return;
    for (const toId of recipients) messages.push({ subject, body, fromId: sender.id, toId });
    idBucket.push(inquiry.id);
  };

  for (const inquiry of stale) push(inquiry, "SLA Warning", slaAlertBody(inquiry.name), escalatedIds);
  for (const inquiry of overdue) push(inquiry, "Follow-up Overdue", followUpAlertBody(inquiry.name, inquiry.nextFollowUpDate), followUpIds);

  if (messages.length === 0) return ok({ escalated: 0, overdueFollowUps: 0 });

  await prisma.message.createMany({ data: messages });
  // Flip each flag only after its alerts are written, so a failure between the two
  // leaves the inquiry eligible next run rather than silently swallowed. Each rule
  // has its own one-shot flag, so a lead can be escalated once for going quiet and
  // once per overdue follow-up cycle.
  if (escalatedIds.length) await prisma.inquiry.updateMany({ where: { id: { in: escalatedIds } }, data: { slaAlertSent: true } });
  if (followUpIds.length) await prisma.inquiry.updateMany({ where: { id: { in: followUpIds } }, data: { followUpAlertSent: true } });

  return ok({ escalated: escalatedIds.length, overdueFollowUps: followUpIds.length, messages: messages.length });
}
