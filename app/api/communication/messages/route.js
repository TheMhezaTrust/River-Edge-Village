import { prisma } from "@/lib/prisma";
import { guard, forbidden, unauthorized, getCurrentStaffRole } from "@/lib/auth";
import { BROADCAST_ALL_STAFF, mayAddress, addressableUserWhere } from "@/lib/roles";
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
  if (!b.subject || b.toId === "" || b.toId == null) return bad("Recipient and subject are required");

  // The caller's role comes from the database, not the token, so the check below
  // keeps working in both directions: a Main Administrator designated after their
  // session was signed still reaches the Software Owner, and one whose designation
  // was withdrawn stops reaching them at once.
  const role = await getCurrentStaffRole(user);
  if (!role) return unauthorized();
  const caller = { ...user, role };

  // Only two shapes are accepted: one recipient id, or the broadcast sentinel. The
  // audience of a "Select All" send is resolved here rather than posted by the
  // browser, because a caller supplying their own list of ids could add the Software
  // Owner to a broadcast the dropdown never offered them.
  let toIds;
  if (String(b.toId) === BROADCAST_ALL_STAFF) {
    const staff = await prisma.user.findMany({
      where: { isActive: true, id: { not: user.id }, ...addressableUserWhere(caller) },
      select: { id: true },
    });
    toIds = staff.map((s) => s.id);
    if (toIds.length === 0) return bad("There is no other active staff to send to");
  } else {
    const toId = Number(b.toId);
    if (!Number.isInteger(toId)) return bad("Recipient not found");
    const target = await prisma.user.findFirst({
      where: { id: toId, isActive: true },
      select: { id: true, role: true },
    });
    if (!target) return bad("Recipient not found");
    if (!mayAddress(caller, target.role)) {
      // A 403 rather than a 404: the caller is signed-in staff and the account
      // exists, so pretending otherwise would send them hunting a bug that is not
      // there. Logged because the recipient list already excludes this target — the
      // only way to arrive here is to go around the UI.
      await logUnauthorizedAccess({
        user: caller,
        permission: "communication:manage",
        pathname: "/api/communication/messages",
        method: "POST",
        reason: "recipient is the Software Owner",
      });
      return forbidden();
    }
    toIds = [target.id];
  }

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
