import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { guard, audit, ROLES, SUPER_ADMIN, VIEW963_OWNER, isFinancialApprover } from "@/lib/auth";
import { ASSIGNABLE_ROLES } from "@/lib/roles";
import { ensureFinanceApprovalTable } from "@/lib/provision";
import { ok, bad, created } from "@/lib/api";

export async function GET() {
  const { error } = await guard("users:view");
  if (error) return error;
  await ensureFinanceApprovalTable();
  const users = await prisma.user.findMany({
    select: { id: true, name: true, email: true, role: true, title: true, phone: true, isActive: true, isFinancialApprover: true, lastLoginAt: true, createdAt: true },
    orderBy: { name: "asc" },
  });
  // The Main Administrator and software owner designations are backend-only, so
  // both are reported to the staff directory as a plain administrator role (label
  // and raw value alike). `approver` is derived rather than the raw column, so the
  // directory says who signs off the books without saying who holds which
  // designation — and so an account that is an approver by role reads the same as
  // one that was flagged.
  return ok(
    users.map(({ isFinancialApprover: flagged, ...u }) => {
      const role = u.role === SUPER_ADMIN || u.role === VIEW963_OWNER ? "ADMIN" : u.role;
      return { ...u, role, roleLabel: ROLES[role], approver: isFinancialApprover({ ...u, isFinancialApprover: flagged }) };
    })
  );
}

export async function POST(req) {
  const { user, error } = await guard("users:manage");
  if (error) return error;
  try {
    const b = await req.json();
    if (!b.name || !b.email || !b.role || !b.password) return bad("Name, email, role and password are required");
    if (!ASSIGNABLE_ROLES[b.role]) return bad("Invalid role");
    if (b.password.length < 8) return bad("Password must be at least 8 characters");
    const newUser = await prisma.user.create({
      data: {
        name: b.name,
        email: b.email.toLowerCase().trim(),
        role: b.role,
        title: b.title || null,
        phone: b.phone || null,
        password: await bcrypt.hash(b.password, 10),
      },
      select: { id: true, name: true, email: true, role: true },
    });
    await audit(user, "USER_CREATED", "User", newUser.id, newUser.email);
    return created(newUser);
  } catch (e) {
    return bad(e.code === "P2002" ? "A user with this email already exists" : e.message);
  }
}
