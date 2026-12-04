import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { signToken, setSessionCookie, STAFF_COOKIE, ROLES, VIEW963_OWNER } from "@/lib/auth";
import { ensureSuperAdmin } from "@/lib/super-admin";
import { ensureView963Owner, provisionView963Owner } from "@/lib/owner-account";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { logFailedLogin } from "@/lib/security-events";
import { ok, bad } from "@/lib/api";

// Staff sign-in. Rate limited per IP-and-address, mirroring the portal login: the
// pair is the key so that one person on a shared office connection cannot be locked
// out by somebody else's attempts, while an attacker rotating addresses still hits
// the per-address bucket. Every failure is written to the security log, which is what
// escalates a run of them to a HIGH severity brute-force event.
const LIMIT = 8;
const WINDOW_MS = 5 * 60_000;

export async function POST(req) {
  const ip = clientIp(req);
  let email = "";
  let password = "";
  try {
    const body = await req.json();
    email = String(body?.email || "").toLowerCase().trim();
    password = String(body?.password || "");
  } catch {
    return bad("Invalid request");
  }

  const limited = rateLimit(`staff-login:${ip}:${email}`, { limit: LIMIT, windowMs: WINDOW_MS });
  if (!limited.allowed) {
    return bad(`Too many attempts. Please try again in ${limited.retryAfterSeconds} seconds.`, 429);
  }

  try {
    // The software owner's account is created from the environment, so it has to
    // exist before the credentials below are checked against it. Memoised and
    // never throws; a no-op when the owner variables are not configured.
    await provisionView963Owner();
    const user = await prisma.user.findUnique({ where: { email } });
    if (!user || !user.isActive || !(await bcrypt.compare(password, user.password))) {
      // One generic answer for an unknown address, a deactivated one and a wrong
      // password, so the response cannot be used to enumerate staff accounts. The
      // security log records which of the three it was, because that distinction is
      // exactly what makes a probe visible.
      const reason = !user ? "unknown-account" : !user.isActive ? "inactive-account" : "wrong-password";
      await logFailedLogin({ scope: "staff", identifier: email, ipAddress: ip, userId: user?.id ?? null, reason });
      return bad("Invalid email or password", 401);
    }
    // Applies the backend-only designations. The software owner outranks the Main
    // Administrator, so it is resolved first and the other is skipped for it.
    let role = (await ensureView963Owner(user)) || user.role;
    if (role !== VIEW963_OWNER) role = (await ensureSuperAdmin(user)) || role;
    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const token = await signToken({ scope: "staff", id: user.id, name: user.name, email: user.email, role });
    await setSessionCookie(STAFF_COOKIE, token);
    return ok({
      user: { id: user.id, name: user.name, email: user.email, role, roleLabel: ROLES[role], title: user.title, lastLoginAt: user.lastLoginAt },
    });
  } catch (e) {
    return bad(e.message);
  }
}
