import { redirect, notFound } from "next/navigation";
import { prisma } from "./prisma.js";
import { getStaffSession, can } from "./auth.js";
import { ensureMemberAccessTables, ensurePlotCertificateColumn, ensureMemberRecordColumns } from "./provision.js";

// Loads a member for the administrator "View as Member" preview. This is the staff-side
// mirror of loadPortalMember(): the same provisioning, the same include shape, so the
// shared portal views render identically. The difference is who is authenticated — here
// it is a staff user with members:view, and the member id comes from the URL because the
// staff user is the one signed in, never the member being previewed. Nothing here creates
// a portal session or signs anybody in as the member; it is read-only.
export async function loadPreviewMember(memberId) {
  const session = await getStaffSession();
  if (!session) redirect("/workstation/login");
  // members:view alone is not enough any more: Operations / Site Manager holds it for
  // the contact list, and the preview renders the member's own portal — statements,
  // balances and certificate included. finance:view is the same gate lib/popia.js
  // reduces on, so the two can never disagree.
  if (!can(session, "members:view") || !can(session, "finance:view")) redirect("/workstation");

  const id = Number(memberId);
  if (!Number.isInteger(id)) notFound();

  await Promise.all([
    ensureMemberAccessTables(),
    ensurePlotCertificateColumn(),
    ensureMemberRecordColumns(),
  ]);

  const member = await prisma.member.findUnique({
    where: { id },
    include: {
      plots: {
        include: { project: true, payments: { where: { memberId: id }, orderBy: { date: "desc" } } },
        orderBy: { number: "asc" },
      },
      payments: { orderBy: { date: "desc" } },
    },
  });
  if (!member) notFound();

  return member;
}
