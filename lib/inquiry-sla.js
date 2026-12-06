import { SUPER_ADMIN } from "./roles.js";
import { SUPER_ADMIN_EMAIL } from "./super-admin.js";

// The office frequently answers a prospect from a personal Gmail or over WhatsApp,
// which leaves no InquiryReply row behind — and the in-app sender is not even
// DNS-verified in production yet, so its replies land as FAILED. Neither is a
// reliable signal that somebody replied. So the response-SLA state is driven first by
// an explicit acknowledgement: an inquiry counts as "Replied" once a member of staff
// clicks Mark as Contacted (which stamps markedContactedAt). A genuinely delivered
// in-app email (status SENT) flips it green too. A FAILED send never does, and the
// absence of any acknowledgement is treated as "still waiting" — even if, unseen by
// this system, somebody emailed the prospect from their own account.
export function isReplied({ markedContactedAt = null, hasSentReply = false } = {}) {
  return Boolean(markedContactedAt) || hasSentReply;
}

// The escalation cron fires only where nobody has acknowledged the lead: not marked
// contacted AND no delivered in-app reply. Mirrors isReplied so the badge a member of
// staff sees and the alert the cron raises can never disagree about the same inquiry.
export function needsEscalation({ markedContactedAt = null, hasSentReply = false } = {}) {
  return !isReplied({ markedContactedAt, hasSentReply });
}

// How old an inquiry must get, in days, before the daily cron escalates it.
export const SLA_DAYS = 3;

export function slaCutoff(now = new Date()) {
  return new Date(now.getTime() - SLA_DAYS * 24 * 60 * 60 * 1000);
}

// The exact wording the escalation alert must carry, per the spec.
export function slaAlertBody(customerName) {
  return `SLA Warning: The inquiry from ${customerName} has been waiting for more than ${SLA_DAYS} days without a reply. Please address it.`;
}

// Collapse an assignee join (each row carries its user) into a de-duplicated list of
// user ids, so the caller can address a message to every assignee exactly once.
export function assigneeUserIds(assignees = []) {
  return [...new Set(assignees.map((a) => a.userId).filter((id) => id != null))];
}

// The Main Administrator is the one person who always hears about a neglected lead,
// whether or not they are assigned to it. Identified by the backend-only SUPER_ADMIN
// designation, falling back to the designated email so a freshly-promoted admin who
// has not signed in since still resolves. Returns null when neither exists yet, which
// the caller treats as "no extra recipient" rather than an error.
export async function findMainAdmin(prisma) {
  const admin = await prisma.user.findFirst({
    where: { role: SUPER_ADMIN, isActive: true },
    select: { id: true, name: true },
    orderBy: { id: "asc" },
  });
  if (admin) return admin;
  const byEmail = await prisma.user.findFirst({
    where: { email: SUPER_ADMIN_EMAIL, isActive: true },
    select: { id: true, name: true },
  });
  return byEmail || null;
}
