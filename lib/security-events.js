// Security monitoring. Writes to the SecurityEvent table, which is append-only:
// nothing in the app updates or deletes a row, so the log cannot be cleaned up by
// the same session it is reporting on.
//
// Every function here is fire-and-forget and swallows its own errors. A monitoring
// write must never turn a working request into a 500, and must never leak a
// database problem back to the caller that triggered it.

import { prisma } from "./prisma.js";
import { ensureSecurityEventTable } from "./provision.js";

export const SEVERITY = { HIGH: "HIGH", MEDIUM: "MEDIUM", LOW: "LOW" };

export const EVENT_TYPES = {
  LOGIN_FAILED: "LOGIN_FAILED",
  LOGIN_BRUTE_FORCE: "LOGIN_BRUTE_FORCE",
  UNAUTHORIZED_ACCESS: "UNAUTHORIZED_ACCESS",
  IDOR_ATTEMPT: "IDOR_ATTEMPT",
  SENSITIVE_DATA_CHANGE: "SENSITIVE_DATA_CHANGE",
  OUTBOUND_BLOCKED: "OUTBOUND_BLOCKED",
};

// More than this many failed logins for one identifier inside the window below
// escalates the next failure to a HIGH severity brute-force event.
export const BRUTE_FORCE_THRESHOLD = 5;
export const BRUTE_FORCE_WINDOW_MS = 15 * 60_000;

// Prisma's Json column distinguishes "no value" from "JSON null", and only the
// former is wanted here, so anything absent becomes an empty object.
function normalizeDetails(details) {
  if (details == null) return {};
  if (typeof details === "object") return details;
  return { value: String(details) };
}

export async function logSecurityEvent({ eventType, severity = SEVERITY.LOW, userId = null, ipAddress = null, details = null }) {
  try {
    await ensureSecurityEventTable();
    await prisma.securityEvent.create({
      data: {
        eventType: String(eventType),
        severity: String(severity),
        userId: userId == null ? null : Number(userId),
        ipAddress: ipAddress ? String(ipAddress).slice(0, 45) : null,
        details: normalizeDetails(details),
      },
    });
  } catch {
    // Never propagate: monitoring is best-effort and must not break the request.
  }
}

// A failed sign-in. Logged at LOW on its own, because one wrong password is normal;
// the count over the last 15 minutes is what makes it interesting, and that count is
// read from the database rather than from process memory so it holds across
// serverless instances instead of resetting on every cold start.
//
// `identifier` is the email address attempted, or the IP when no address was given.
export async function logFailedLogin({ scope, identifier, ipAddress, userId = null, reason = null }) {
  const key = String(identifier || ipAddress || "unknown").toLowerCase();
  await logSecurityEvent({
    eventType: EVENT_TYPES.LOGIN_FAILED,
    severity: SEVERITY.LOW,
    userId,
    ipAddress,
    details: { scope, identifier: key, reason },
  });

  try {
    const since = new Date(Date.now() - BRUTE_FORCE_WINDOW_MS);
    const attempts = await prisma.securityEvent.count({
      where: {
        eventType: EVENT_TYPES.LOGIN_FAILED,
        timestamp: { gte: since },
        ipAddress: ipAddress || null,
        details: { path: ["identifier"], equals: key },
      },
    });
    if (attempts <= BRUTE_FORCE_THRESHOLD) return attempts;

    // One escalation per window, otherwise every further failure adds another red
    // row and buries the event that matters.
    const alreadyEscalated = await prisma.securityEvent.findFirst({
      where: {
        eventType: EVENT_TYPES.LOGIN_BRUTE_FORCE,
        timestamp: { gte: since },
        details: { path: ["identifier"], equals: key },
      },
      select: { id: true },
    });
    if (alreadyEscalated) return attempts;

    await logSecurityEvent({
      eventType: EVENT_TYPES.LOGIN_BRUTE_FORCE,
      severity: SEVERITY.HIGH,
      userId,
      ipAddress,
      details: { scope, identifier: key, attempts, windowMinutes: BRUTE_FORCE_WINDOW_MS / 60_000 },
    });
  } catch {
    // Escalation is best-effort; the LOGIN_FAILED row above is already written.
  }
  return null;
}

// A signed-in user reached for something their role does not allow. HIGH: the
// session is authenticated, so this is either a bug in the UI or somebody probing
// the boundaries of the access they were given.
export async function logUnauthorizedAccess({ user, permission, pathname, method, reason = "forbidden" }) {
  await logSecurityEvent({
    eventType: EVENT_TYPES.UNAUTHORIZED_ACCESS,
    severity: SEVERITY.HIGH,
    userId: user?.id ?? null,
    details: {
      role: user?.role ?? null,
      email: user?.email ?? null,
      permission: permission ?? null,
      pathname: pathname ?? null,
      method: method ?? null,
      reason,
    },
  });
}

// A member asked for a record that belongs to somebody else. HIGH and separate from
// UNAUTHORIZED_ACCESS because the session is valid and the check that caught it is
// an ownership check, not a role check.
export async function logIdorAttempt({ member, pathname, resourceId, ownerMemberId }) {
  await logSecurityEvent({
    eventType: EVENT_TYPES.IDOR_ATTEMPT,
    severity: SEVERITY.HIGH,
    userId: member?.id ?? null,
    details: {
      scope: "portal",
      memberEmail: member?.email ?? null,
      pathname: pathname ?? null,
      resourceId: resourceId == null ? null : String(resourceId),
      ownerMemberId: ownerMemberId == null ? null : Number(ownerMemberId),
    },
  });
}

// A change to money or to who inherits a plot. MEDIUM: these are legitimate actions
// by authorised staff, recorded so a later reviewer can see the before and after
// without reading the hash-chained AuditLog.
export async function logSensitiveDataChange({ user, action, entity, entityId, oldValue, newValue, ipAddress = null }) {
  await logSecurityEvent({
    eventType: EVENT_TYPES.SENSITIVE_DATA_CHANGE,
    severity: SEVERITY.MEDIUM,
    userId: user?.id ?? null,
    ipAddress,
    details: {
      action,
      entity,
      entityId: entityId == null ? null : String(entityId),
      actorRole: user?.role ?? null,
      oldValue: oldValue ?? null,
      newValue: newValue ?? null,
    },
  });
}

// An outbound request refused by the data diode allowlist. HIGH: nothing legitimate
// in the app talks to a host that is not on the list.
export async function logOutboundBlocked({ hostname, pathname }) {
  await logSecurityEvent({
    eventType: EVENT_TYPES.OUTBOUND_BLOCKED,
    severity: SEVERITY.HIGH,
    details: { hostname: hostname ?? null, pathname: pathname ?? null },
  });
}

// Events for the Security Center, newest first. `severity` and `since` are optional
// filters; `take` is capped by the caller.
export async function listSecurityEvents({ severity = null, eventType = null, since = null, take = 100, skip = 0 } = {}) {
  await ensureSecurityEventTable();
  const where = {};
  if (severity) where.severity = severity;
  if (eventType) where.eventType = eventType;
  if (since) where.timestamp = { gte: since };
  const [events, total, highLast24h] = await Promise.all([
    prisma.securityEvent.findMany({
      where,
      orderBy: { timestamp: "desc" },
      take: Math.min(Math.max(1, take), 200),
      skip: Math.max(0, skip),
    }),
    prisma.securityEvent.count({ where }),
    prisma.securityEvent.count({
      where: { severity: SEVERITY.HIGH, timestamp: { gte: new Date(Date.now() - 24 * 3_600_000) } },
    }),
  ]);
  return { events, total, highLast24h };
}
