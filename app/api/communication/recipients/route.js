import { prisma } from "@/lib/prisma";
import { guard, getCurrentStaffRole, unauthorized } from "@/lib/auth";
import { addressableUserWhere } from "@/lib/roles";
import { ok } from "@/lib/api";

// Who the compose form may address.
//
// This used to be read off /api/admin/users, which cannot carry the restriction:
// that endpoint reports the Software Owner as a plain administrator, because the
// designation is backend-only, so a browser holding that list has no way to tell
// them apart in order to hide them. It is also refused outright for any role without
// users:view, which left the compose form falling back to a bare "recipient user ID"
// number box. Computing the list here puts both problems on the server, next to the
// send route that enforces the same rule.
export async function GET() {
  const { user, error } = await guard("communication:view");
  if (error) return error;
  // Read from the database, not the token: a designation withdrawn while somebody is
  // signed in has to shrink this list immediately, not when their cookie expires.
  const role = await getCurrentStaffRole(user);
  if (!role) return unauthorized();
  const staff = await prisma.user.findMany({
    where: { isActive: true, ...addressableUserWhere({ ...user, role }) },
    select: { id: true, name: true, title: true },
    orderBy: { name: "asc" },
  });
  return ok(staff);
}
