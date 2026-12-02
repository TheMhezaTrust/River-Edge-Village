import { NextResponse } from "next/server";
import { jwtVerify } from "jose";

const STAFF_COOKIE = "mheza_staff";
const VIEW963_OWNER = "VIEW963_OWNER";
const PLOTS = "PLOTS";

// The software owner's role audits the Trust's records and writes only to its own
// module. Nearly every write route already refuses it through guard() in lib/auth.js,
// because the role holds no :manage permission at all. This catches the rest — the
// handful of routes that were never permission-gated (sending an internal message,
// marking a notification read) — in one place, so "purely auditing" cannot be
// defeated by a new route forgetting its guard.
//
// Kept standalone on purpose: middleware runs on the Edge, and lib/auth.js pulls in
// Node's crypto and next/headers.
function isOwnerWrite(pathname) {
  return pathname === "/api/ads" || pathname.startsWith("/api/ads/");
}

function isOwnSession(pathname) {
  return pathname.startsWith("/api/auth/");
}

// The assistant and the page-view beacon belong to the public website, not to the
// Trust's records. Blocking them would only break the owner's own browsing.
function isPublicTelemetry(pathname) {
  return pathname === "/api/chat" || pathname === "/api/track";
}

// Operations / Site Manager (POPIA). Member personal information and the Trust's
// financial records must be unreachable for this role, not just unlinked: the role
// holds none of the relevant :view permissions (lib/roles.js), so every route guard
// already refuses it, and the two lists below stop a direct URL or a future
// unguarded route from leaking the same data. Everything else the role may read —
// plots, projects, departments, website content, internal communication, tasks,
// inquiries, support and site reports — is left to those guards. Settings stays
// reachable because it doubles as the profile page where a user changes their own
// password; everything beyond the profile tab inside it is permission-gated in the
// page.
const PLOTS_PAGES = [
  "/workstation/plots",
  "/workstation/projects",
  "/workstation/departments",
  "/workstation/content",
  "/workstation/communication",
  "/workstation/tasks",
  "/workstation/inquiries",
  "/workstation/site-reports",
  "/workstation/support",
  "/workstation/settings",
];

function plotsPageAllowed(pathname) {
  if (pathname === "/workstation") return true;
  return PLOTS_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

// /api/inquiries is deliberately absent: the role works incoming leads, reading
// them through inquiries:view and writing status/notes through inquiries:progress.
// Creating, deleting, reassigning and emailing a lead all stay behind
// inquiries:manage, and converting one to a member behind members:manage, so each
// of those routes still refuses this role on its own guard.
const PLOTS_BLOCKED_API = [
  "/api/members",
  "/api/finance",
  "/api/payments",
  "/api/documents",
  "/api/member-documents",
  "/api/reports",
  "/api/admin",
];

function plotsApiBlocked(pathname) {
  return PLOTS_BLOCKED_API.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export async function middleware(req) {
  const { pathname } = req.nextUrl;
  const isApi = pathname.startsWith("/api/");
  const isWorkstation = pathname.startsWith("/workstation/");
  if (!isApi && !isWorkstation) return NextResponse.next();

  const token = req.cookies.get(STAFF_COOKIE)?.value;
  if (!token) return NextResponse.next();

  let role = null;
  try {
    const { payload } = await jwtVerify(
      token,
      new TextEncoder().encode(process.env.JWT_SECRET || "mheza-dev-secret"),
    );
    if (payload.scope !== "staff") return NextResponse.next();
    role = payload.role;
  } catch {
    // An unreadable token is the route handler's problem, not this middleware's.
    return NextResponse.next();
  }

  if (role === PLOTS) {
    if (isWorkstation && !plotsPageAllowed(pathname)) {
      return NextResponse.redirect(new URL("/workstation", req.url));
    }
    if (isApi && plotsApiBlocked(pathname)) {
      return NextResponse.json(
        { error: "Your role does not have access to member or financial records." },
        { status: 403 },
      );
    }
    return NextResponse.next();
  }

  const isWrite = req.method !== "GET" && req.method !== "HEAD" && req.method !== "OPTIONS";
  if (!isWrite || role !== VIEW963_OWNER) return NextResponse.next();
  if (isOwnerWrite(pathname) || isOwnSession(pathname) || isPublicTelemetry(pathname)) return NextResponse.next();

  return NextResponse.json(
    { error: "Your role can audit every module but cannot change Trust records." },
    { status: 403 },
  );
}

export const config = { matcher: ["/api/:path*", "/workstation/:path*"] };
