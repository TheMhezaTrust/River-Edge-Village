// Best-effort fixed-window limiter. On Vercel every serverless instance keeps
// its own counters, so this slows an attacker down rather than guaranteeing a
// global ceiling — the durable lockout for password recovery lives on the
// SecurityQuestion row (failedAttempts / lockedUntil).
const windows = new Map();

export function rateLimit(key, { limit = 5, windowMs = 60_000 } = {}) {
  const now = Date.now();
  if (windows.size > 5000) {
    for (const [k, v] of windows) if (now - v.start > 3_600_000) windows.delete(k);
  }
  const entry = windows.get(key);
  if (!entry || now - entry.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    return { allowed: true, remaining: limit - 1, retryAfterSeconds: 0 };
  }
  entry.count += 1;
  if (entry.count > limit) {
    return {
      allowed: false,
      remaining: 0,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.start + windowMs - now) / 1000)),
    };
  }
  return { allowed: true, remaining: limit - entry.count, retryAfterSeconds: 0 };
}

// The address every limiter and every security event is keyed on, so it has to be
// the client's real one. x-real-ip is set by the Vercel proxy and overwrites
// anything the caller sent. x-forwarded-for is appended to rather than replaced, so
// a caller who sends "X-Forwarded-For: 1.2.3.4" produces "1.2.3.4, <their real
// address>" — the trustworthy entry is the LAST one, not the first. Reading the
// first would let anyone rotate a spoofed header to get a fresh limiter bucket on
// every request, and would fill the security log with addresses they invented.
export function clientIp(req) {
  const headers = req?.headers;
  const real = headers?.get?.("x-real-ip");
  if (real) return real.trim().slice(0, 45);
  const xff = headers?.get?.("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1].slice(0, 45);
  }
  return "unknown";
}
