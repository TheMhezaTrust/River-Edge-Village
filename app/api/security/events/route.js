import { guard } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { parseCappedPagination, paged } from "@/lib/diode";
import { listSecurityEvents, SEVERITY, EVENT_TYPES } from "@/lib/security-events";

const SEVERITIES = new Set(Object.values(SEVERITY));
const TYPES = new Set(Object.values(EVENT_TYPES));

// Read-only. There is no POST, PUT or DELETE for security events anywhere in the
// app: a log that a signed-in user could edit or clear is not evidence, so the only
// way to remove a row is to remove it in the database as the owner.
export async function GET(req) {
  const { error } = await guard("security:view", { pathname: "/api/security/events", method: "GET" });
  if (error) return error;

  const sp = req.nextUrl.searchParams;
  const { page, pageSize, skip, take } = parseCappedPagination(sp);

  const severity = (sp.get("severity") || "").toUpperCase();
  const eventType = (sp.get("eventType") || "").toUpperCase();
  if (severity && !SEVERITIES.has(severity)) return bad("Unknown severity.");
  if (eventType && !TYPES.has(eventType)) return bad("Unknown event type.");

  const days = parseInt(sp.get("days") || "0", 10);
  const since = Number.isFinite(days) && days > 0 ? new Date(Date.now() - days * 86_400_000) : null;

  const { events, total, highLast24h } = await listSecurityEvents({
    severity: severity || null,
    eventType: eventType || null,
    since,
    take,
    skip,
  });

  return ok({ ...paged(events, { page, pageSize }, total), highLast24h });
}
