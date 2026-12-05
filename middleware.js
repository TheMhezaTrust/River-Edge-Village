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

// Operations / Site Manager (POPIA). The Trust's financial records must be
// unreachable for this role, not just unlinked: it holds none of the relevant :view
// permissions (lib/roles.js), so every route guard already refuses it, and the two
// lists below stop a direct URL or a future unguarded route from leaking the same
// data. Member records are reached as a contact list only — see the read exception
// under PLOTS_BLOCKED_API. Everything else the role may read — plots, projects,
// departments, website content, internal communication, tasks, inquiries, support,
// site reports and traffic analytics — is left to those guards. Settings stays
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
  "/workstation/members",
  "/workstation/inquiries",
  "/workstation/site-reports",
  "/workstation/support",
  "/workstation/analytics",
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
//
// One consequence worth knowing: a refusal that happens here never reaches a route
// handler, so it is not written to the security log. Denials recorded by guard() in
// lib/auth.js — the large majority — are logged; a PLOTS request stopped by this
// list is answered 403 and leaves no SecurityEvent row, because the Edge runtime
// this runs in cannot reach Prisma.
const PLOTS_BLOCKED_API = [
  "/api/members",
  "/api/finance",
  "/api/payments",
  "/api/documents",
  "/api/member-documents",
  "/api/reports",
  "/api/admin",
  "/api/security",
];

// The single opening in the /api/members block: reading the list and reading one
// member's row, both of which lib/popia.js reduces to name, phone, email and plot
// number for a role that cannot see financials. Reads only, and only those two
// shapes — so the routes underneath stay 403 here even though several of them
// guard on members:view and would otherwise answer: payments, documents, the
// profile photo, portal access, the payment-audit log and the change-request
// queue all carry balances, certificates or ID numbers.
function plotsMemberContactRead(pathname, method) {
  if (method !== "GET" && method !== "HEAD") return false;
  return pathname === "/api/members" || /^\/api\/members\/\d+$/.test(pathname);
}

function plotsApiBlocked(pathname, method) {
  if (plotsMemberContactRead(pathname, method)) return false;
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
    if (isApi && plotsApiBlocked(pathname, req.method)) {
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
