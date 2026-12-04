import { notFound } from "next/navigation";
import { getStaffSession, SUPER_ADMIN, VIEW963_OWNER } from "@/lib/auth";
import { ensureSuperAdmin } from "@/lib/super-admin";
import { ensureView963Owner } from "@/lib/owner-account";
import { prisma } from "@/lib/prisma";
import SecurityCenter from "@/components/ws/SecurityCenter";

export const metadata = { title: "Security Center", robots: { index: false } };
export const dynamic = "force-dynamic";

// Main Administrator and software owner only. Everyone else — including other
// administrators — gets a 404 rather than a 403, matching /workstation/analytics:
// the log records who tried to reach what, so it must not advertise its own address.
export default async function SecurityPage() {
  const session = await getStaffSession();
  if (!session) notFound();
  const user = await prisma.user.findUnique({
    where: { id: session.id },
    select: { id: true, name: true, email: true, isActive: true, role: true },
  });
  if (!user?.isActive) notFound();
  let role = await ensureView963Owner(user);
  if (role !== VIEW963_OWNER) role = await ensureSuperAdmin(user);
  if (role !== SUPER_ADMIN && role !== VIEW963_OWNER) notFound();

  return <SecurityCenter />;
}
