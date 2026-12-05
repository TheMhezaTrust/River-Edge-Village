import { prisma } from "@/lib/prisma";
import { guard, audit, SUPER_ADMIN, VIEW963_OWNER } from "@/lib/auth";
import { ROLE_PERMISSIONS } from "@/lib/roles";
import { ensureFinanceApprovalTable } from "@/lib/provision";
import { ok, bad } from "@/lib/api";

// Designating a Financial Approver — the person whose password turns a queued
// request into a change on the Trust's books.
//
// Held behind its own permission rather than users:manage, because whoever can hand
// this out can collapse the dual-authorisation rule to a single signature: appoint a
// colleague, or appoint themselves. Only the Main Administrator holds it.
//
// The Main Administrator is an approver whatever this column says (lib/roles.js), so
// the flag is only ever interesting for the accounts that are not.
export async function PUT(req, { params }) {
  const { user, error } = await guard("approvers:manage");
  if (error) return error;

  const { id } = await params;
  const b = await req.json().catch(() => ({}));
  if (typeof b.isFinancialApprover !== "boolean") return bad("Say whether this account should be a Financial Approver.");

  await ensureFinanceApprovalTable();
  const target = await prisma.user.findUnique({
    where: { id: Number(id) },
    select: { id: true, name: true, role: true, isActive: true },
  });
  if (!target) return bad("User not found", 404);
  // The same neutral refusal the rest of the staff directory gives: the owner's
  // account is not administered from the workstation, and the wording does not
  // disclose that this is the account holding the designation.
  if (target.role === VIEW963_OWNER) return bad("This account cannot be changed from the workstation");
  if (target.role === SUPER_ADMIN) return bad("This account already signs off the books.");

  // POPIA: an approver's password applies changes to payments, jars and
  // distributions, so the designation may only go to somebody whose role can read
  // the Trust's financials at all. Operations / Site Manager cannot, and handing it
  // the flag would open a write path into records the role is walled off from.
  if (b.isFinancialApprover && !(ROLE_PERMISSIONS[target.role] || []).includes("finance:view")) {
    return bad("Only a role that can read the Trust's financials may sign off a change to them.");
  }
  if (b.isFinancialApprover && !target.isActive) return bad("An inactive account cannot sign off a change.");

  const updated = await prisma.user.update({
    where: { id: target.id },
    data: { isFinancialApprover: b.isFinancialApprover },
    select: { id: true, name: true, isFinancialApprover: true },
  });

  // Revocation has to be immediate and provable, so it is written to the audit chain
  // as well as to the column: lib/auth.js reads the flag from the database on every
  // request and never from the session token.
  await audit(
    user,
    b.isFinancialApprover ? "FINANCIAL_APPROVER_GRANTED" : "FINANCIAL_APPROVER_REVOKED",
    "User",
    updated.id,
    { name: updated.name, isFinancialApprover: updated.isFinancialApprover },
  );

  return ok(updated);
}
