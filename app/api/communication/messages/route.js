import { prisma } from "@/lib/prisma";
import { guard, forbidden, unauthorized, getCurrentStaffRole } from "@/lib/auth";
import { addressableUserWhere } from "@/lib/roles";
import { logUnauthorizedAccess } from "@/lib/security-events";
import { ok, bad, created } from "@/lib/api";

export async function GET(req) {
  const { user, error } = await guard("communication:view");
  if (error) return error;
  const box = req.nextUrl.searchParams.get("box") || "inbox";
  const where = box === "sent" ? { fromId: user.id, isDraft: false } : box === "drafts" ? { fromId: user.id, isDraft: true } : { toId: user.id };
  const messages = await prisma.message.findMany({
    where,
    include: { from: { select: { name: true } }, to: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
  });
  return ok(messages);
}

// Composing a message writes a record another member of staff will read, so it
// needs the write permission the Compose button is already gated on in the UI.
// Guarding it on communication:view let a read-only role post one by calling the
// endpoint directly. Marking a message read below stays on :view — that is the
// reader's own inbox state, not a Trust record.
export async function POST(req) {
  const { user, error } = await guard("communication:manage");
  if (error) return error;
  const b = await req.json();
  if (!b.subject || !Array.isArray(b.toIds) || b.toIds.length === 0) return bad("Recipient and subject are required");
  if (b.toIds.length > 200) return bad("Too many recipients");
  const coerced = b.toIds.map(Number);
  if (coerced.some((id) => !Number.isInteger(id))) return bad("Recipient not found");
  const ids = [...new Set(coerced)].filter((id) => id !== user.id);
  if (ids.length === 0) return bad("There is no other active staff to send to");

  // The caller's role comes from the database, not the token, so the check below
  // keeps working in both directions: a Main Administrator designated after their
  // session was signed still reaches the Software Owner, and one whose designation
  // was withdrawn stops reaching them at once.
  const role = await getCurrentStaffRole(user);
  if (!role) return unauthorized();
  const caller = { ...user, role };

  // Refusing the whole send rather than trimming it: a dropped id means the caller went around the UI.
  const targets = await prisma.user.findMany({
    where: { id: { in: ids }, isActive: true, ...addressableUserWhere(caller) },
    select: { id: true, role: true },
  });
  if (targets.length !== ids.length) {
    await logUnauthorizedAccess({
      user: caller,
      permission: "communication:manage",
      pathname: "/api/communication/messages",
      method: "POST",
      reason: "recipient list holds an account the sender may not address",
    });
    return forbidden();
  }
  const toIds = targets.map((t) => t.id);

  // One row per recipient rather than one row holding a list of them. The table has a
  // single fromId/toId pair, so a broadcast stored as one row would have nowhere to
  // put its audience — and an answer to it would be addressed to everybody who read
  // the original. Written this way each recipient's reply is an ordinary one-to-one
  // message back to the sender, so a broadcast cannot turn into a shared thread and
  // the reply path never has to know one happened.
  const { count } = await prisma.message.createMany({
    data: toIds.map((toId) => ({
      subject: b.subject,
      body: b.body || "",
      fromId: user.id,
      toId,
      isDraft: !!b.isDraft,
    })),
  });
  return created({ sent: count });
}

export async function PUT(req) {
  const { user, error } = await guard("communication:view");
  if (error) return error;
  const b = await req.json();
  const id = Number(b.id);
  if (!b.id || !Number.isInteger(id)) return bad("id is required");
  // Scoped to the reader's own inbox. Whose read-flag it is was never checked, so any
  // signed-in staff member could clear the "NEW" marker on somebody else's message by
  // id — and an alert that looks already-read is an alert nobody opens.
  const { count } = await prisma.message.updateMany({
    where: { id, toId: user.id },
    data: { isRead: b.isRead ?? true },
  });
  if (count === 0) {
    await logUnauthorizedAccess({
      user,
      permission: "communication:view",
      pathname: "/api/communication/messages",
      method: "PUT",
      reason: "message belongs to another recipient",
    });
    return forbidden();
  }
  return ok({ ok: true });
}
