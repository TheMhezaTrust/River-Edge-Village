export const SUPER_ADMIN = "SUPER_ADMIN";

// The software owner's own auditing role. It sits above the Main Administrator in
// seniority but below it in reach: it can open every module and read everything,
// and it may write only to the Ad Manager (which is its own module). It is never
// assignable through the UI — lib/owner-account.js designates it from the
// environment, so no administrator can grant it to themselves.
export const VIEW963_OWNER = "VIEW963_OWNER";

// SUPER_ADMIN is a backend-only designation: it must read exactly like ADMIN
// everywhere a role label is rendered, so the public site and the workstation
// never reveal which account holds it.
//
// The key below is still PLOTS even though the label is Operations / Site Manager.
// Live staff rows store the key, so renaming it would need a data migration for no
// gain — the label is the only thing anybody reads.
export const ROLES = {
  VIEW963_OWNER: "Software Owner",
  SUPER_ADMIN: "Administrator",
  ADMIN: "Administrator",
  FINANCE_ADMIN: "Finance Admin",
  FINANCE: "Finance & Member Records",
  PLOTS: "Operations / Site Manager",
};

// Roles an administrator may hand out from Settings. SUPER_ADMIN and
// VIEW963_OWNER are deliberately absent — they are assigned by
// lib/super-admin.js and lib/owner-account.js, not through the UI or the API.
export const ASSIGNABLE_ROLES = Object.fromEntries(
  Object.entries(ROLES).filter(([key]) => key !== SUPER_ADMIN && key !== VIEW963_OWNER)
);

export function isAdminRole(role) {
  return role === SUPER_ADMIN || role === "ADMIN";
}

export function isOwnerRole(role) {
  return role === VIEW963_OWNER;
}

// Who may apply a change to the Trust's books on their own authority, and who may
// only ask for one.
//
// A predicate over the user row rather than a permission, because the designation is
// per person: the two staff who sign off the books are not the two whose role label
// says "Finance", and promoting one to a different role to get there would strip the
// member- and plot-keeping permissions their day job needs.
//
// The Main Administrator is an approver whatever the flag says. Every other route to
// this answer runs through a column an administrator can switch off, and a ledger
// nobody can write to is worse than a ledger one person can.
export function isFinancialApprover(user) {
  if (!user) return false;
  return user.role === SUPER_ADMIN || user.isFinancialApprover === true;
}

// What being an approver adds on top of a role. Somebody designated to sign off the
// books has to be able to actually write the change they are signing, and the
// designation is per person precisely so that it does not have to be bought with a
// role change that would drag the rest of that person's permissions with it.
const FINANCE_APPROVER_GRANTS = ["finance:admin", "payments:correct"];

// The permission list a caller effectively holds, which is what the UI is shown and
// what guard() falls back to. Identical to the role's list for everybody who is not
// a designated approver.
export function effectivePermissions(user) {
  const base = ROLE_PERMISSIONS[user?.role] || [];
  if (!isFinancialApprover(user)) return base;
  return [...new Set([...base, ...FINANCE_APPROVER_GRANTS])];
}

// Who may address the Software Owner in an internal message.
//
// A rule about a *target* rather than a module, which is why it is a predicate and
// not a permission: the Finance officer who may write to anybody else in the office
// may not write to the account whose job is to audit them. It is enforced twice, on
// the recipient list and again on the send route, because a dropdown is a convenience
// and not a control — the route is the only place the restriction actually holds.
export function mayAddress(user, targetRole) {
  if (targetRole !== VIEW963_OWNER) return true;
  return user?.role === SUPER_ADMIN;
}

// The query half of the same rule, returned as a partial where-clause so the list
// endpoint can add its own conditions without re-deriving it and the two cannot
// drift apart.
export function addressableUserWhere(user) {
  return mayAddress(user, VIEW963_OWNER) ? {} : { role: { not: VIEW963_OWNER } };
}

const ALL_PERMS = [
  "members:view", "members:manage",
  "plots:view", "plots:manage",
  "finance:view", "finance:manage",
  // Rewriting or deleting a payment that has already been captured changes the
  // Trust's recorded income, so it is deliberately not a :manage permission that
  // Finance & Member Records inherits — only the two administrator roles hold it.
  "payments:correct",
  // The right to *ask* for a change to the books, as distinct from making one. A
  // money-moving route admits a caller holding this or the permission that guarded
  // it before this split existed, then hands them to lib/finance-approvals.js —
  // which applies the change outright for a designated approver and queues it,
  // unwritten, for everybody else. Not a :view permission, so the read-only
  // Software Owner does not inherit it through VIEW_ALL.
  "finance:propose",
  "payroll:view", "payroll:manage",
  "documents:view", "documents:manage",
  "departments:view", "departments:manage",
  "inquiries:view", "inquiries:manage",
  // The member support desk. Every role may open the inbox, but what it shows is
  // scoped in the API: an administrator reads every ticket, anybody else only the
  // ones routed to them. Answering a member is the write, and it is held by the
  // roles the routing actually names — see lib/support.js.
  "support:view", "support:manage",
  "tasks:view", "tasks:manage",
  "communication:view", "communication:manage",
  "announcements:manage",
  "reports:view",
  // Public-website traffic: page views and hashed-IP visitor counts for pages that
  // are already readable without signing in. It carries no member record and no Trust
  // financial, so it is a normal :view permission in this list and reaches every
  // office role — including Operations / Site Manager, which is built on its own
  // allowlist below and so has to name it explicitly. It used to be a hardcoded
  // Main-Administrator-and-owner check on the page instead; making it a permission is
  // what lets the sidebar, the route and the role matrix all read the same rule.
  "analytics:view",
  "projects:view", "projects:manage",
  "users:view", "users:manage", "settings:manage", "audit:view",
];

// Deliberately NOT in ALL_PERMS, so an ordinary Administrator does not inherit it.
// Moving money between jars, changing an allocation percentage, logging an expense
// against the formal books and closing an accounting period are all held behind
// this, which only the Main Administrator and the Finance Admin role carry. Reading
// the books stays open to every role through finance:view.
const FINANCE_ADMIN_ONLY = "finance:admin";

// Designating who may sign off the Trust's books. Kept out of ALL_PERMS and granted
// to the Main Administrator alone, because the flag it sets is what turns a
// dual-authorisation control into a single one: whoever can hand it out can appoint
// themselves the second pair of eyes. An ordinary Administrator can still manage
// every other field on a staff account through users:manage. The software owner does
// not hold it — this is a write, and the owner writes only to the Ad Manager.
const APPROVERS_MANAGE = "approvers:manage";

// Reading the two tabs that publish to the public website. Kept out of ALL_PERMS
// so the money- and plot-focused roles still do not see them; the administrator
// roles and the software owner are granted them explicitly. Writing to either tab
// stays behind settings:manage, which the software owner does not hold.
const PUBLIC_CONTENT_VIEWS = ["content:view", "gallery:view"];

// The Ad Manager is the software owner's own module: no other role carries it.
const AD_PERMS = ["ads:view", "ads:manage"];

// The Security Center. Kept out of ALL_PERMS so that not even an ordinary
// Administrator inherits it: the event log records failed-login attempts with their
// source addresses, forbidden-route probes naming the account that made them, and
// the before-and-after values of payment and beneficiary edits. That is sensitive in
// its own right, so it follows the Traffic Analytics pattern and opens only for the
// Main Administrator and the software owner. Read-only for both — there is no
// :manage permission at all, because nothing in the app may edit or clear a row.
const SECURITY_VIEW = "security:view";

// Ground-work logging. Kept out of ALL_PERMS so the office roles do not inherit the
// tab — Site Reports is for whoever is physically on the site and whoever reads up
// on it, which is Operations and the administrators. Both permissions are held by
// those three roles, but they do not mean the same thing in each: an administrator
// reads every report, while a site manager reads only their own. That split is
// enforced in the query, not the permission — see lib/site-reports.js.
const SITE_REPORT_PERMS = ["sitereports:view", "sitereports:manage"];

// Bringing an erf onto the plan and taking one off it for good. Deliberately NOT in
// ALL_PERMS, so not even an ordinary Administrator inherits them: reshaping a plot,
// correcting its number, size, price or colour stays a plots:manage power, but the
// two irreversible acts that change how many erven the estate has are held by the
// Main Administrator alone. The UI hides the Add and Delete controls from everybody
// else and the API refuses them, so the restriction holds even if a button is shown.
const PLOT_LIFECYCLE = ["plots:create", "plots:delete"];

// Redrawing the outer boundary of the farm itself. Everything inside it is a records
// correction an Administrator may make; the outline is the one shape that decides
// what the Trust owns, so it is held by the Main Administrator alone and is kept out
// of ALL_PERMS. The read-only Software Owner never receives it.
const GEO_BOUNDARY = "geo:boundary";

// Moving an inquiry to Contacted and writing the staff-only notes on it, split out
// of inquiries:manage — which also creates and deletes leads, reassigns them,
// rewrites the prospect's own contact details and emails them. Kept out of
// ALL_PERMS so the permission is granted by name only; the roles that hold
// inquiries:manage do not need it, because that permission covers the same fields.
// Enforced field by field in PUT /api/inquiries/[id].
const INQUIRY_PROGRESS = "inquiries:progress";

// Every office role can open and read every module; only writes are restricted.
// The single exception is PLOTS, which is built on an explicit allowlist below
// because the Trust's financial records must stay unreachable for it (POPIA), and
// it is also the only role whose member rows are reduced by lib/popia.js — the
// reduction is gated on finance:view, which every VIEW_ALL role above holds.
const VIEW_ALL = ALL_PERMS.filter((p) => p.endsWith(":view"));

export const ROLE_PERMISSIONS = {
  // Auditing reach, not managing reach: every module opens for reading and no
  // write permission is held at all, so every Save/Edit/Delete/Approve control the
  // UI gates on a permission disappears. middleware.js enforces the same rule on
  // the API for the few writes that were never permission-gated. The Ad Manager is
  // the single exception — it is the owner's own module. Site Reports is read-only
  // here too, so the owner can see what was done on the ground without being able
  // to log it. The Security Center is likewise read-only, and is the one place the
  // owner sees that an ordinary Administrator does not.
  VIEW963_OWNER: [...VIEW_ALL, ...PUBLIC_CONTENT_VIEWS, ...AD_PERMS, "sitereports:view", SECURITY_VIEW],
  SUPER_ADMIN: [...ALL_PERMS, FINANCE_ADMIN_ONLY, APPROVERS_MANAGE, ...PUBLIC_CONTENT_VIEWS, ...SITE_REPORT_PERMS, ...PLOT_LIFECYCLE, GEO_BOUNDARY, SECURITY_VIEW],
  ADMIN: [...ALL_PERMS, ...PUBLIC_CONTENT_VIEWS, ...SITE_REPORT_PERMS],
  // Focused on the money: reads everything, writes the ledger and payroll. It does
  // not carry payments:correct — rewriting a payment a member has already made stays
  // an administrator power — nor member or content management. It does carry
  // finance:propose, so it can ask for such a rewrite; whether the request is ever
  // applied turns on the per-person approver flag, not on this role.
  FINANCE_ADMIN: [
    ...VIEW_ALL,
    FINANCE_ADMIN_ONLY,
    "finance:manage", "finance:propose", "payroll:manage",
    // Composing internal messages and posting team announcements. Neither carries a
    // member record or a Trust financial — they are staff-to-staff — so the money
    // role may coordinate with the office like every other office role.
    "communication:manage", "announcements:manage",
    "support:manage",
  ],
  // The office's day-to-day record keepers. They carry plots:manage as well as the
  // member permissions, because the same person who captures a sale has to be able
  // to correct the erf, size and price it was sold against.
  FINANCE: [
    ...VIEW_ALL,
    "finance:manage", "finance:propose", "payroll:manage",
    "members:manage", "inquiries:manage",
    "plots:manage",
    "documents:manage",
    "communication:manage", "announcements:manage",
    "tasks:manage",
    "support:manage",
  ],
  // Operations / Site Manager: the ground-work role, and the only role built on an
  // explicit allowlist instead of VIEW_ALL. POPIA: the Trust's financial records are
  // out of reach entirely, not merely hidden in the sidebar — dropping finance:view
  // (and payroll, documents, reports, users, audit) makes every one of those API
  // guards refuse this role, and middleware.js redirects it away from the pages and
  // 403s the data routes as a second wall.
  //
  // What remains is the daily job plus the context it needs: read the plot plan,
  // work the assigned task list, answer the member tickets lib/support.js routes
  // to it, log the physical work done on site, and work the incoming inquiries —
  // read them, mark them Contacted and note what was said. Projects, Departments,
  // Website Content and Traffic Analytics are read-only context — what is being
  // built, which government department is being chased, what the Trust advertises
  // and how many people are reaching the public website. None of those four modules
  // holds member records or Trust financials, and each gates its own writes on a
  // :manage permission this role does not hold (Content's on settings:manage), so
  // they open with every Save/Delete control hidden.
  //
  // Communication is the one office module this role writes as well as reads: site
  // staff coordinate with the office by message, so it may compose internal messages
  // and post team announcements (communication:manage, announcements:manage). Both
  // are staff-to-staff and carry no member record or Trust financial, and the
  // Software Owner stays out of every recipient list but the Main Administrator's
  // (mayAddress below), so opening the write leaks nothing this role is walled off
  // from. The read-only Software Owner is the single role that holds neither.
  //
  // Inquiries is the same shape one level down: the module holds prospects, not
  // members, so reading it is safe, but its :manage permission is broad enough to
  // create, delete and email leads — so this role gets the narrow progress write
  // instead. Convert stays closed because that route guards on members:manage.
  //
  // Members opens as a contact list and nothing more. Site staff have to reach the
  // person standing on the erf they are working on, so members:view is granted, but
  // lib/popia.js reduces the query itself for any role that cannot see financials —
  // the response carries name, phone, email and plot number, and the ID number,
  // address, beneficiaries, prices, payments and balances are never selected. It is
  // the only role that gets the reduction, because it is the only one without
  // finance:view, and members:manage is still absent so every write is refused.
  PLOTS: [
    "plots:view",
    "projects:view",
    "departments:view",
    "content:view",
    "analytics:view",
    "communication:view", "communication:manage", "announcements:manage",
    "tasks:view",
    "members:view",
    "inquiries:view", INQUIRY_PROGRESS,
    "support:view", "support:manage",
    ...SITE_REPORT_PERMS,
  ],
};

export function can(user, permission) {
  if (!user) return false;
  return (ROLE_PERMISSIONS[user.role] || []).includes(permission);
}
