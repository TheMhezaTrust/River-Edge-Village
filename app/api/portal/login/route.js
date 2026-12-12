import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { startPortalSession } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { ensureMemberAccessTables } from "@/lib/provision";
import { logFailedLogin } from "@/lib/security-events";

export async function POST(req) {
  const ip = clientIp(req);
  try {
    const { email, password } = await req.json();
    const address = String(email || "").toLowerCase().trim();
    const limited = rateLimit(`portal-login:${ip}:${address}`, { limit: 8, windowMs: 5 * 60_000 });
    if (!limited.allowed) {
      const minutes = Math.max(1, Math.ceil(limited.retryAfterSeconds / 60));
      return bad(`Too many sign-in attempts. Please try again in ${minutes} minute(s).`, 429);
    }

    await ensureMemberAccessTables();
    const member = await prisma.member.findUnique({ where: { email: address } });
    if (!member || !member.password || !(await bcrypt.compare(password || "", member.password))) {
      // userId stays null on a portal failure: SecurityEvent.userId refers to a
      // staff User row, and a member id in that column would point at the wrong
      // person. The email address identifies the member, and it is what the
      // brute-force counter is keyed on.
      const reason = !member ? "unknown-account" : !member.password ? "no-password-set" : "wrong-password";
      await logFailedLogin({ scope: "portal", identifier: address, ipAddress: ip, reason });
      return bad("Invalid email or password", 401);
    }
    // Archiving only writes isArchived — it leaves isActive alone — so a withdrawn
    // member has to be refused on that flag as well as on this one. Checked after the
    // password, so the reply cannot be used to find out which accounts exist.
    if (member.isArchived || !member.isActive) {
      const archived = Boolean(member.isArchived);
      await logFailedLogin({
        scope: "portal",
        identifier: address,
        ipAddress: ip,
        reason: archived ? "archived-account" : "inactive-account",
      });
      return bad(
        archived
          ? "This member account has been closed. Please contact the Trust office."
          : "This member account is inactive. Please contact the Trust office.",
        403,
      );
    }

    await startPortalSession(member);
    // Best-effort: a failed timestamp must not cost the member their session.
    await prisma.member.update({ where: { id: member.id }, data: { lastLoginAt: new Date() } }).catch(() => {});

    return ok({
      member: { id: member.id, name: member.fullName, email: member.email },
      mustChangePassword: member.mustChangePassword,
    });
  } catch (e) {
    return bad(e.message);
  }
}
