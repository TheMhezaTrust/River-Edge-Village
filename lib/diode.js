// The data diode. Two controls live here and nowhere else:
//
//   1. safeFetch() — the only function in the codebase permitted to make an
//      outbound HTTP request from the server. Every destination must be on the
//      allowlist below, so a request to an unknown host fails closed rather than
//      carrying member data out to it.
//   2. parseCappedPagination() — the hard ceiling on how many Member or Payment
//      rows any single API response may contain.
//
// This is a choke point, not a sandbox: code that imports global fetch directly
// still works. What it buys is that every legitimate outbound call is visible in
// one file and fails closed by default, so a new integration cannot quietly open
// a channel, and an unexpected destination shows up as a refused request rather
// than as traffic nobody reviewed.

// --- Outbound allowlist -----------------------------------------------------

// Hosts the Trust has approved for server-side requests. Matched exactly, or as a
// subdomain when the entry starts with a dot.
const ALLOWED_HOSTS = [
  "api.resend.com", // transactional email
  "api.deepseek.com", // the Mheza chat assistant
  ".blob.vercel-storage.com", // certificate vault + profile photo proxies
];

// The LLM base URL is an environment variable set by the owner in the Vercel
// console, not something a request can influence, so its host is trusted when
// present. That keeps a self-hosted or alternative model endpoint working without
// widening the list for everybody.
function envLlmHost() {
  const raw = process.env.LLM_BASE_URL;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

function hostMatches(hostname, pattern) {
  if (pattern.startsWith(".")) return hostname.endsWith(pattern);
  return hostname === pattern;
}

export function isAllowedOutboundHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (!host) return false;
  const extra = envLlmHost();
  const patterns = extra ? [...ALLOWED_HOSTS, extra] : ALLOWED_HOSTS;
  return patterns.some((p) => hostMatches(host, p));
}

// Resolves a URL against the allowlist. Returns the parsed URL, or null when the
// request must not be made.
export function checkOutboundUrl(input) {
  let url;
  try {
    url = new URL(typeof input === "string" ? input : input?.url);
  } catch {
    return null;
  }
  // http: is refused outright — member data must never leave in the clear.
  if (url.protocol !== "https:") return null;
  return isAllowedOutboundHost(url.hostname) ? url : null;
}

export class OutboundBlockedError extends Error {
  constructor(hostname) {
    super(`Outbound request to "${hostname}" is blocked by the data diode allowlist`);
    this.name = "OutboundBlockedError";
    this.hostname = hostname;
  }
}

// Drop-in replacement for fetch() in server-side code. Throws OutboundBlockedError
// for any destination that is not allowlisted, so a caller cannot accidentally
// ignore the result the way it could ignore a returned null.
export async function safeFetch(input, init) {
  const url = checkOutboundUrl(input);
  if (!url) {
    let host = "unknown";
    try {
      host = new URL(typeof input === "string" ? input : input?.url).hostname;
    } catch {}
    throw new OutboundBlockedError(host);
  }
  return fetch(url.toString(), init);
}

// --- Payload limits ---------------------------------------------------------

// No API response may carry more than this many Member or Payment rows. A single
// request therefore cannot lift the roster, and scraping it means issuing one
// request per page — which is what the rate limiter and the security log are for.
export const MAX_PAGE_SIZE = 50;
export const DEFAULT_PAGE_SIZE = 50;

export function clampPageSize(raw) {
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_PAGE_SIZE;
  return Math.min(MAX_PAGE_SIZE, n);
}

// Reads ?page and ?pageSize, clamped so a caller cannot ask for more than the cap
// or page zero. Returns everything a route needs to slice and to build the
// response envelope.
export function parseCappedPagination(searchParams) {
  const pageRaw = parseInt(searchParams.get("page") || "1", 10);
  const page = Number.isFinite(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const pageSize = clampPageSize(searchParams.get("pageSize") || searchParams.get("perPage"));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

// The standard shape for a paginated list response. Callers spread `meta` into the
// body so the client can render a pager without a second request.
export function paged(data, { page, pageSize }, total) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return {
    data,
    page: Math.min(page, totalPages),
    pageSize,
    total,
    totalPages,
  };
}
