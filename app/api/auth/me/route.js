import { prisma } from "@/lib/prisma";
import { getStaffSession, ROLES, effectivePermissions, unauthorized } from "@/lib/auth";
import { ensureFinanceApprovalTable } from "@/lib/provision";
import { ok } from "@/lib/api";

export async function GET() {
  const session = await getStaffSession();
  if (!session) return unauthorized();
  // The approver flag is a provisioned column, and this endpoint is the first thing
  // a workstation page calls — so a cold start creates it before anything reads it.
  await ensureFinanceApprovalTable();
  const user = await prisma.user.findUnique({
    where: { id: session.id },
    select: { id: true, name: true, email: true, role: true, title: true, phone: true, lastLoginAt: true, isActive: true, isFinancialApprover: true },
  });
  if (!user || !user.isActive) return unauthorized();
  return ok({ ...user, roleLabel: ROLES[user.role], permissions: effectivePermissions(user) });
}
