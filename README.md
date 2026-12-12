# The Mheza Trust — Website & Enterprise Workstation

A single full-stack [Next.js 15](https://nextjs.org) application serving:

1. **Public website** — marketing site for River Edge Rural Village. The homepage is deliberately limited to public information: Trust basics, the plot layout and site-plan picture, prices and promotions, the Terms and Conditions of Sale, contact details, a short project-progress timeline, and an interest form. Member financials, other members' records and government department engagement details are **never** public — they sit behind the staff login or the member's own portal login.
2. **Internal Enterprise Workstation** (`/workstation`) — secure, role-based portal for staff, trustees and committee members.

Both share one database, one design language (earth-tone Tailwind theme), and one codebase.

## Tech stack

| Layer      | Choice                                                        |
|------------|---------------------------------------------------------------|
| Framework  | Next.js 15 (App Router, JavaScript)                           |
| Styling    | Tailwind CSS v4 (custom forest/earth/sunset/trust theme)      |
| Database   | Prisma ORM — SQLite in development, PostgreSQL-ready          |
| Auth       | JWT (jose) in httpOnly cookies, bcrypt password hashing       |
| Access     | Role-based permissions (`lib/roles.js`) enforced in every API route |
| Charts     | recharts                                                      |
| Uploads    | Vercel Blob (presigned browser uploads) for the photo gallery and each member's document vault. The Trust-level document library is still **disabled** — `/api/documents*` and `/api/members/documents*` return 410, with `lib/uploads.js` + `lib/files.js` retained for re-enable |
| AI assistant | "Mheza" public chat bot — OpenAI-compatible LLM (DeepSeek by default) via `app/api/chat` |

## Mheza — public AI assistant

A floating chat widget named **Mheza** appears on **public marketing pages only**. It is mounted once in `app/(site)/layout.jsx` and hides itself (via a `usePathname` check) on `/portal`, `/workstation` and `/login`, which share that layout but are not public. It is **read-only** and answers only from public information.

- **Widget:** `components/site/ChatBot.jsx` (client component).
- **API:** `app/api/chat/route.js` — POST `{ messages }`, calls an OpenAI-compatible `/chat/completions` endpoint server-side. Sanitises/trims history, caps message length, applies a basic per-IP rate limit, and never exposes the key to the client.
- **Grounding:** `lib/chat-context.js` builds the system prompt from the static `ai-context.txt` (repo root), `lib/contact.js`, and **live** public project data (pricing, plot availability). The bot ("Mheza") answers only from that context — no general knowledge — and when a question isn't covered it replies with a fixed fallback pointing to `themhezatrust@gmail.com`. It carries strict guardrails: never reveal, guess or request any member's personal/financial data, staff emails/credentials, or Trust internal financials, and never claim the rezoning is approved. `ai-context.txt` is read at request time and bundled into the `/api/chat` function via `outputFileTracingIncludes` in `next.config.mjs`.
- **Provider config (`.env`):** `DEEPSEEK_API_KEY` (required to enable live answers), `LLM_BASE_URL` (default `https://api.deepseek.com/v1`), `LLM_MODEL` (default `deepseek-chat`). Any OpenAI-compatible provider works by changing the base URL/model. With no key set, the bot returns a helpful "not configured" message instead of failing.

## Getting started

```bash
npm install
npx prisma db push     # creates prisma/dev.db (SQLite)
npm run db:seed        # demo dataset: 216 plots (survey erf numbers), 36 members, departments, finances
npm run dev            # http://localhost:3000
```

> **Note on the current database.** The live `prisma/dev.db` no longer holds the demo dataset. On 24 September 2026 the real River Edge member roster was imported: **146 members / plot owners** (144 individuals + 2 entities — The Mheza Trust and River Edge SA Primary Co-Operative Limited), with **177 of 224 erven allocated** (SOLD) and 47 still available. Eight erven that were on the roster but missing from the survey layout (1B, 34, 166, 269, 274, 277, 279, 284) were created with placeholder off-map coordinates and still need real positions. Running `npm run db:seed` again will **wipe the real roster** and restore the 36 demo members — only re-seed on a throwaway database. The import script (`import-roster.mjs`) and its source (`roster_raw.txt`) are kept for audit/re-run.

### Signing in

The public site has a single sign-in entry point at **`http://localhost:3000/login`**, for the **member portal** only — the "Member Login" button in the navigation goes there and nowhere else. Staff sign in at **`http://localhost:3000/workstation/login`**; that page is not linked from the public site. `/portal` still works for members and every entry point redirects signed-in users to their dashboard.

### Staff accounts

**Workstation** — `http://localhost:3000/workstation` (seeded password for all: `Mheza@2026` — change on first login)

| Email | Name | Role |
|---|---|---|
| bongani.sifiniza@themhezatrust.local | Bongani Sifiniza | Administrator (full access) |
| thandile.sifiniza@themhezatrust.local | Thandile Sifiniza | Finance & Member Records |
| sisanda.toni@themhezatrust.local | Sisanda Toni | Finance & Member Records |
| nokuthula.gedle@themhezatrust.local | Nokuthula Gedle | Finance & Member Records |
| sipho.jauka@themhezatrust.local | Sipho Jauka | Operations / Site Manager |
| sydney.velapi@themhezatrust.local | Sydney Velapi | Operations / Site Manager |
| lihle.jacob@themhezatrust.local | Lihle Jacob | Operations / Site Manager |

**Member portal** — `http://localhost:3000/portal`

The portal is a separate app section (`app/portal/`) with its own layout: it deliberately does **not** inherit the public site chrome (no navbar, footer, chat widget or page-view tracker) and sets `robots: noindex`. Signed-in members land in `app/portal/(shell)/` — a sidebar shell (`components/portal/PortalShell.jsx`) with Dashboard, My Profile, My Beneficiaries, My Plot Details, Payments & Statement, plus a print-ready Statement of Account at `/portal/statement`. Signed-out screens (`/portal`, `/portal/access`, `/portal/password`) share `components/portal/PortalAuthPage.jsx`.

`app/robots.js` serves `/robots.txt` disallowing `/portal` and `/workstation` for every user agent, so crawlers are told not to request the private areas at all rather than relying on the per-page `noindex` tag alone. Note the two mechanisms trade off: a disallowed URL cannot be fetched, so a crawler that finds a link to it elsewhere cannot read its `noindex` tag and may still list the bare URL without a description. Both are kept on purpose — the disallow stops the pages being crawled, the tag stops any that are reached from being indexed.

The 146 imported members are **portal-inactive**: each has a generated placeholder email (`…@placeholder.mheza.invalid`), a placeholder phone where the roster supplied none, and **no password**. Public self-registration has been removed — member accounts are created and managed from the administrator dashboard (`/workstation/members`) only. Imported members have **no payment history** — balances show the full erf price as outstanding until Finance records payments.

### Portal access lifecycle

A member cannot sign in until the office issues credentials. From a member's record in the workstation (`/workstation/members/[id]` → **Member Portal Access**, `components/ws/PortalAccessPanel.jsx`) staff with `members:manage` can do either, both gated by the password-confirm modal:

1. **Email an access link** — `POST /api/members/[id]/portal-access` mints a single-use 32-byte token, stores only its SHA-256 hash (`MemberToken`), emails the link via Resend and never returns the token to the caller. It expires after 30 minutes (`TOKEN_TTL_MINUTES` in `lib/member-access.js`) and is consumed on use. `purpose` is `ACTIVATE` for a first invitation and `RESET` when the office answers a forgotten-password call. Requires `RESEND_API_KEY`; without it the panel's error tells staff to use option 2.
2. **Set a temporary password** — `POST /api/members/[id]/portal-password` generates an unambiguous 12-character password (shown once, with a copy button) and sets `Member.mustChangePassword`. The shell layout bounces such a member to `/portal/password` before any portal page renders, so the flag is enforced server-side.

The member sets or changes their own password at `/portal/access?token=…` (link) or `/portal/password` (forced change). Both post to `/api/portal/access` / `/api/portal/change-password`. Members can also self-serve a reset from the **Forgot password?** form on `/portal` → `POST /api/portal/forgot-password`, which is rate-limited per IP *and* per address but always returns the same generic message, so it cannot be used to discover which addresses belong to members.

**An archived member has no way in.** Archiving (`Member.isArchived`, set from the member list) writes only that flag and leaves `isActive` alone, so every sign-in path reads both: `POST /api/portal/login` refuses with a 403 and a `archived-account` security event; `getActivePortalMember()` returns null, which stops a session that was already open the moment the archive happens rather than waiting for the 15-minute token to lapse; the heartbeat will not re-issue a token; `readMemberToken()` treats a link emailed before the archive as invalid; forgot-password skips the address; and neither issuance route will send a link or set a temporary password. The refusal is checked after the password, so the login form still cannot be used to discover which addresses belong to members. The administrator **View as Member** preview is unaffected — it authenticates the staff user, not the member.

### Portal session timeout

Members are held to a **15-minute inactivity window** (`PORTAL_SESSION_SECONDS` / `PORTAL_SESSION_TTL` in `lib/auth.js`); staff keep the 12-hour session. `startPortalSession(member)` signs a short-lived JWT into the `mheza_portal` cookie, and `PortalShell` re-issues it via `POST /api/portal/heartbeat` every 4 minutes — but only while the tab is visible *and* the member has actually been active, so a background tab cannot defeat the timeout. A client-side idle timer shows a 60-second warning with a "Stay signed in" action, then logs out and returns to `/portal?reason=timeout`.

### Portal data privacy (POPIA)

Every portal page loads through `loadPortalMember()` (`lib/portal-data.js`) and every portal API through `getActivePortalMember()` (`lib/auth.js`). Both derive the member id **only** from the verified session cookie — no portal route accepts a member id parameter — so no query in the portal can be pointed at somebody else's record. Per-plot payment lists are additionally filtered by `memberId`. Members cannot see other members, the Trust's internal financials (`Income`/`Expense`), the farmer's contract, or anything under `/workstation`. A member may edit their own contact number, addresses and (with their current password) email via `PUT /api/portal/me`; **name and ID number are not editable** — those go to `POST /api/portal/change-request`, which writes a `MemberChangeRequest` and a staff notification, and the office approves or rejects it from the **Portal change requests** panel on `/workstation/members` (approval requires the password-confirm modal because it writes to the member record).

Portal tables (`MemberToken`, `MemberChangeRequest`) and the two new `Member` columns (`mustChangePassword`, `lastLoginAt`) are auto-provisioned at runtime by `ensureMemberAccessTables()` in `lib/provision.js`, like the other additive tables. `Plot.certificateIssuedAt` is provisioned the same way by `ensurePlotCertificateColumn()`, `Member.purchaseDate` / `Plot.purchasedAt` / `Income.paymentId` by `ensureMemberRecordColumns()`, `MemberDocument.sizeKb` / `uploadedById` by `ensureMemberDocumentColumns()`, the eight finance-ledger tables (`Account`, `Transaction`, `JournalLine`, `BudgetCategory`, `Allocation`, `FinancialPeriod`, `OpeningBalance`, `Distribution`) by `ensureLedgerTables()`, and the four new `AuditLog` columns (`oldValue` / `newValue` / `entryHash` / `prevHash`) by `ensureAuditTrailColumns()`. Because the generated Prisma client selects every column of a model, `lib/prisma.js` starts **all six** eagerly on first import rather than waiting for a portal or finance request; otherwise the first deploy would break **every** member, plot, income and audit query in the app until the columns existed. (The public pages and the public inquiry API use explicit `select`s, so they are not exposed.) The eager call is deliberately not awaited so a cold start is not blocked, which means the routes that actually read a new column `await` the same cached promise themselves before querying — `loadPortalMember()`, the member/plot/finance/report/dashboard APIs, the payment-correction route, the member-document routes, and every finance route that touches the ledger or the audit trail.

### Right of Use Status

`/portal/plot` shows each member a **Right of Use Status** with exactly two possible values, defined once in `RIGHT_OF_USE` (`lib/format.js`) and read through `rightOfUseLabel(plot.certificateIssuedAt)`:

- **Granted (Certificate Pending)** — `certificateIssuedAt` is null. This is the default for every plot, including all 146 imported members, because no Certificate of Land Use has been issued yet.
- **Active (Certificate Issued)** — the Trust has recorded the certificate as issued.

The status turns on certificate issuance, **not** on whether the plot is paid off; the payment position is shown separately as "Paid on this plot" and "Balance on this plot". Staff set it from `/workstation/plots` → click a plot → **Mark certificate issued** (or **Undo certificate issued**), which `PUT`s `{certificateIssued: true|false}` to `/api/plots/[id]` and stores the current timestamp or null. Marking it issued does not by itself put a file in the member's hands — upload the scanned certificate to that member's vault (below) with the category **Certificate of Land Use** and it appears in their portal immediately.

### Plot usage entitlement (how many plots the payments cover)

A separate question from the Right of Use Status: **how many of the plots a member holds have they actually paid for.** Computed once by `plotEntitlement(member)` in `lib/member-totals.js` — pure, no Prisma — and shown to the member on `/portal/plot` and to staff on `/workstation/members/[id]` (returned from `GET /api/members/[id]` as `entitlement`, so both screens read the same walk of the same numbers). The member sees *"You have access to X of Y plots based on your payments"*, a green **Unlocked** or grey **Locked (Pending Payment)** badge on each plot card, and the rule *"You can only build on or use plots that are fully paid for."* Staff see the whole ordered walk: each plot's position, the date the order used, what it was costed at, its badge, and under **Status / Remaining Funds** either the funds left over once that plot is paid for (green) or what is still needed before it unlocks (orange).

The math, in order:

1. **Effective price per plot** — when the member record carries a `purchasePrice` override (a negotiated bulk figure), that override **divided by the number of plots they hold** is what each plot costs; the individual `Plot.price` values are ignored for this calculation. With no override, each plot's own `price` stands.
2. **Order** — oldest purchase first, on `Plot.purchasedAt`.
3. **Walk** — subtract each plot's effective price from the total the member has paid (every `Payment` row; there is no draft/failed state). While the running balance is ≥ 0 the plot is **Unlocked**. The first plot that drives it negative is **Locked**, *and so is every plot after it* — a cheap later plot does not get to jump the queue.
4. **Display** — each row carries one positive figure, never the running balance. An unlocked plot reports `remaining`, the funds left over after it; a locked plot reports `shortfall`, what is still needed before it unlocks. Because the walk is cumulative, that shortfall also clears every locked plot above it: with three plots at R75 000 and R135 000 paid, plot 1 shows *R60 000 remaining*, plot 2 *needs R15 000 more* and plot 3 *needs R90 000 more*.

Three details that are easy to get wrong and are handled deliberately:

- **The running balance is never shown.** By the third or fourth locked plot it reads as a debt several times the price of one erf — `-R165 000` on a member who is simply behind on plot two — and it tells nobody what to pay. `plotEntitlement()` therefore emits `remaining` and `shortfall` and no negative field at all, so the figure cannot find its way back onto a screen.
- **The comparison is rounded to whole cents.** An override divided across three plots is `33333.333…`, so a member who paid exactly the override would otherwise be left with a residue of `-0.00000001` and lose their last plot to floating point. The displayed figures go through the same rounding, so a fully paid member's last plot reads `R0,00 remaining` rather than a negative zero.
- **`purchasedAt` is nullable**, and the order decides *which* plots fall on the locked side, so a plot with no date of its own falls back to the member's recorded `purchaseDate`, and one with neither sorts last — it cannot be shown to be the oldest purchase. Ties break on plot number (numeric-aware, so `12` precedes `102`) rather than on the order rows happened to come back in. The staff panel shows which date each row used and warns when any plot is undated, because that is a record staff can fix under **Edit plot**.

This is a reading of the payments, not a legal status, so it never overwrites the Right of Use Status: a plot can legitimately show **Active (Certificate Issued)** and **Locked (Pending Payment)** at the same time, and the portal says so explicitly rather than leaving the member to reconcile two badges.

### Correcting a member's record against the signed contract

Purchase prices, plot sizes and payment histories are **not** uniform: members bought at different times, at different prices, and some hold more than one erf. Everything the import auto-filled can therefore be overridden from `/workstation/members/[id]`, and each change is reflected in the member's portal immediately.

- **Per-plot** — `PUT /api/plots/[id]` accepts `number`, `block`, `sizeSqm`, `price` and `purchasedAt` (the date *that erf* was bought), plus `memberId` to attach or release a holder; reassigning sets the status to `SOLD`, releasing sets it to `AVAILABLE`, and a duplicate erf number inside the same project is rejected. Changing a plot number desyncs it from its survey-plan position and from the `Plot Number – Buyer Name` bank reference convention (T&C 6.4), so the UI warns before saving.
- **Per-member** — `PUT /api/members/[id]` accepts `purchaseDate` ("date joined"; the portal falls back to `createdAt` when it is null) and `purchasePrice`. An empty `purchasePrice` clears the override back to `null` rather than to `0`, because `memberPrice()` (`lib/member-totals.js`) prefers the override whenever it is not null — the old coercion would have zeroed the member's balance on every screen.
- **Past payments** — `PUT`/`DELETE /api/payments/[id]`, since this rewrites money already recorded as received. Applying one needs `payments:correct` **and a fresh password confirmation**; asking for one needs only `finance:propose`, which Finance & Member Records holds, and lodges the change for an approver instead of writing it (see *Dual authorisation* below). Adding payments stays direct via `POST /api/members/[id]/payments`.

Each payment also writes an `Income` row, and Finance reports on `Income` while the member's statement reports on `Payment`. `Income.paymentId` (unique, `ON DELETE SET NULL`) links the two, so a correction updates or deletes its income row in the same transaction and the cashflow report cannot drift from the statement; `DELETE /api/finance/income` refuses to remove a linked row and points at the member's record instead. Rows captured **before** the link existed cannot be matched reliably, so they are left untouched and the response carries `incomeSynced: false`, which the UI turns into an instruction to correct that income row by hand. Every correction is audited with before/after values.

### Member document vault (signed contracts)

Every member has a vault holding the paperwork the Trust issued them — the signed and stamped **Acknowledgement of Payment and Plot Allocation**, a Certificate of Land Use, a signed contract. Staff manage it from **Member Contracts** on `/workstation/members/[id]`; the member reads it at `/portal/documents` (**My Documents**), where each file can be viewed or downloaded.

- **Upload** — PDF only, up to 25 MB, sent from the browser straight into Vercel Blob by the presigned flow (`uploadPresigned` → `POST /api/member-documents/upload` → `issueSignedToken`), so a large scan never passes through a serverless function. The signed token is `put`-scoped to one exact pathname under `member-documents/<memberId>/`, is issued only to a session holding `documents:manage` **with a fresh password confirmation**, and enforces the content type and size limit server-side as well as in the browser. The row that makes the file appear in the vault is written by `POST /api/members/[id]/documents`.
- **Download** — always through a proxy (`GET /api/member-documents/[id]/file` for staff, `GET /api/portal/documents/[id]/file` for the member), which streams the object back rather than redirecting to it. **The Blob URL is never sent to a browser**: it is a permanent public link and these are signed legal documents carrying ID numbers, so `safeDocument()` strips `filePath` from every JSON response, and `isBlobUrl()` (`lib/member-documents.js`) stops a stored path from pointing the proxy anywhere else. File names are sanitised before they go into `Content-Disposition`. The member route takes its id from the verified session and puts it *in the lookup*, so somebody else's document is a 404 rather than a 403 — it does not exist as far as that route is concerned.
- **Delete** — `DELETE /api/members/[id]/documents/[docId]`, scoped by member id *and* document id, behind `documents:manage` plus a password confirmation; the Blob object is removed best-effort afterwards, since the member's access ends the moment the row goes.
- **Who** — `documents:manage` is held by Administrators *and* by Finance & Member Records, who capture the payments these acknowledgements confirm. `documents:view` is every role *except* Operations / Site Manager: for that role member contracts are out of reach entirely (POPIA), and the vault's routes 403 it.

Uploads and deletions are audited as `MEMBER_DOCUMENT_UPLOADED` / `MEMBER_DOCUMENT_DELETED`. The vault is separate from the Trust-level document library, which is still disabled — see *Re-enabling documents later*.

### Member support desk (Contact the Trust ↔ Support Inbox)

A member writes to the office from **Contact the Trust** (`/portal/support`) and reads the answer in the same thread; staff answer from **Support Inbox** (`/workstation/support`). Three tables, all auto-provisioned on first use: `SupportTicket`, `SupportMessage` and `SupportTicketAssignee` (assignment is its own table because a ticket is routed to two or three people at once, not one).

The member picks one of three reasons, and that choice alone decides where the ticket goes (`lib/support.js`):

| Reason for Contact | Routed to | Member sees |
| --- | --- | --- |
| Plot Sales & Viewing | Lihle Jacob, Sydney Velapi, Sipho Jauka | Plot Sales Office |
| Finance & Payments | Sisanda Toni, Thandile Sifiniza, Nokuthula Gedle | Finance Office |
| Trust & Rezoning Info | Bongani Sifiniza | Trust Administration |

The three Operations / Site Manager accounts are named under **Plot Sales & Viewing only**. They work on the ground and meet prospective buyers on site, so that is theirs to answer; finance and rezoning questions go to the office, which matches a role that opens Members as a contact list only and never opens Finance at all.

- **Routing** is matched on each person's sign-in email address, the one staff field the Trust controls and cannot duplicate. An account that has been renamed or deactivated drops out of the assignment rather than sending the ticket to the wrong person; if nobody resolves at all, the ticket is still created with its department and a single unowned notification reaches every member of staff, so a message is never left where no one sees it. Each assigned person also gets their own bell notification.
- **Names are never shown to a member.** `MEMBER_TICKET_SELECT` is the whole member-facing contract: it selects the department and the message bodies but no `senderId`, no sender relation and no assignees, so a reply arrives as "The Mheza Trust" and there is no field an accidental `include` could leak a person through. The reason list is passed to the portal component as a prop rather than imported, because the routing map it comes from carries those staff addresses; the workstation imports `REASON_LABELS`, the same map with the routing stripped out.
- **Who reads what** — one rule, written once as `ticketAccessWhere(role, userId)` and used by the list, the detail and the reply routes so they cannot drift apart. An administrator (and the Software Owner, whose role is to audit everything) reads every ticket; every other role reads only the tickets routed to them, which keeps one member's question about their payments away from staff who have no part in it. The inbox offers an *Assigned to me* filter on top of that.
- **Answering** needs `support:manage` — held by the two administrator roles, Finance Admin, Finance & Member Records and Operations / Site Managers, i.e. exactly the seven people the routing names. The Software Owner holds `support:view` only, so the inbox opens read-only and `middleware.js` refuses any write from it.
- **Status** is `OPEN` (waiting on staff) or `ANSWERED`. A staff reply sets `ANSWERED`; a member writing again in the thread sets it back to `OPEN`, because a follow-up means the Trust owes another answer. Members may follow up — the thread is a conversation, not one message per ticket.

Member messages are rate-limited (10 new tickets and 20 follow-ups per hour per member). Opening a ticket is audited as `SUPPORT_TICKET_OPENED` and each staff reply as `SUPPORT_REPLY_SENT`. No email is sent: the Resend sending domain is not DNS-verified yet, so the thread is in-app only until it is.

### Site Reports (ground-work log)

`/workstation/site-reports` — the Operations / Site Manager writes down what was done on the ground (clearing, fencing, grading, repairs) and the Main Administrator reads it. The sidebar tab renders on `sitereports:view`, which is held by the two administrator roles, the Software Owner and Operations / Site Managers only — Finance and Finance Admin do not see it, because they have no part in site work.

A report carries the **date the work was done** (not the date it was logged), a **summary**, optional **notes** and an optional **photo**. The photo uploads straight from the browser to Vercel Blob through the same presigned flow as the gallery and the Ad Manager (`POST /api/site-reports/upload`, `sitereports:manage`, 20 MB, `image/*`), so a picture taken on a phone never passes through the serverless function; the report row is then written by `POST /api/site-reports`.

- **Append-only, for every role.** There is no `PUT` and no `DELETE` route in the module and the table has no `updatedAt` column, so an Administrator cannot rewrite a report either. A report records work that already happened; if something needs correcting, the site manager logs a follow-up.
- **Who reads what** — one rule, written once as `reportAccessWhere(role, userId)` in `lib/site-reports.js` and used by every query in the module so the list and any future single-report read cannot drift apart. An administrator and the Software Owner read every report; a site manager reads only the reports they wrote.
- **Authorship survives the author.** `createdById` is `ON DELETE SET NULL`, not `CASCADE`, so deactivating or removing a staff account does not remove the record of what was done on the site — that belongs to the Trust, not to the employee.
- Logging a report is audited as `SITE_REPORT_LOGGED`.
- Unlike member documents, which stream through an access-controlled proxy so a Blob URL never reaches a browser, site photos are stored with **public read access**. That is a deliberate trade: they are pictures of ground work with no member or financial detail in them, and the address is only ever handed to signed-in staff.

The `SiteReport` table is auto-provisioned on first use by `ensureSiteReportTable()` in `lib/provision.js`, like the other additive tables.

## Roles & permissions

Defined in `lib/roles.js`. Every staff role except Operations / Site Manager can **view every module**; only writes are restricted. That one role is restricted in what it may read as well — see its bullet below. Each API route handler calls `guard("resource:action")` before touching data, and the workstation UI hides controls the current role cannot use.

- **Administrator** (Bongani Sifiniza) — everything, including user management, settings, the audit log and the Site Reports feed
- **Finance Admin** *(a role, not yet assigned to a person — and not the same thing as being a Financial Approver, which is a per-account flag the Main Administrator sets in Settings → Users; see *Dual authorisation* under the financial ledger)* — everything Finance & Member Records can, plus the formal books (`finance:admin`): budget jars and their percentages, expenses, closing accounting periods, posting adjustments, distributions and opening balances
- **Finance & Member Records** (Thandile Sifiniza, Sisanda Toni, Nokuthula Gedle) — changes to finances, payroll, member/customer records, inquiries, **plot records** (erf number, size, availability, price, block and date of purchase), the document library and member communications; everything else read-only. The plot **map position is not editable by anybody** — see below
- **Operations / Site Manager** (Sipho Jauka, Sydney Velapi, Lihle Jacob) — the only role built on an explicit allowlist instead of the workstation-wide `:view` set, for POPIA: the Trust's financial records must be unreachable, not merely unlinked, and member records reachable only as a contact list (see below). Its sidebar holds **Dashboard** (plot and task figures only — no money cards, no sales trend, no audit feed, no quick actions; `/api/dashboard/stats` does not even run those queries for this role), **Members** (name, cell number, email and plot number only), **Plots** (read-only), **Projects** (read-only), **Site Reports**, **Inquiries** (read the incoming leads, move them to Contacted and add staff notes), **Departments** (read-only), **Tasks**, **Communication** (internal messages and announcements — compose and post), **Support Inbox**, **Website Content** (read-only) and **Traffic Analytics** (read-only). The four read-only context modules are there because the job needs them — what is being built, which government department is being chased, what the Trust advertises and how many people are reaching the public website — and none of them holds member records or Trust financials. Communication is the one office module this role writes as well as reads: site staff coordinate with the office by message, so it may compose internal messages and post team announcements (`communication:manage` / `announcements:manage`), both staff-to-staff and neither carrying a member record or a Trust financial. Inquiries holds prospective buyers rather than members, so it is open too, but only as far as `inquiries:progress` allows (below). The Finance, Reports, Photo Gallery, Ad Manager and Security Center tabs are hidden, and `middleware.js` is the second wall: typing `/workstation/finance` or any other unlisted workstation URL redirects to the dashboard, while `/api/finance`, `/api/payments`, `/api/documents`, `/api/member-documents`, `/api/reports`, `/api/admin` and `/api/security` answer 403 — as does everything under `/api/members` except the two GET reads that build the contact list. **Settings is in its sidebar but opens on the Profile tab alone** — own details and change password, nothing else: the page filters its tab bar on `users:view` / `audit:view`, so the staff directory, the role matrix and the audit trail are not rendered for this role (and `/api/admin/*` 403s behind them), and the raw permission strings on the profile are withheld from it too. Its four writes are logging ground work in **Site Reports** (`sitereports:view` + `sitereports:manage`, scoped to its own reports), replying to the **Plot Sales & Viewing** tickets routed to it (`support:manage`), moving an **Inquiry** to Contacted or Closed with a staff note (`inquiries:progress`), and composing internal messages and announcements in **Communication** (`communication:manage` / `announcements:manage`); every other module it opens is read-only because its writes are gated on a `:manage` permission the role does not hold — Website Content's on `settings:manage`, Projects' on `projects:manage`, Departments' on `departments:manage`

The role key in the database and in `lib/roles.js` is still `PLOTS`; only the label changed. Live staff rows store the key, so renaming it would have needed a data migration for no gain.

**Plot map positions are not editable at all.** Every plot's `x`/`y` is digitised from the official survey layout plan (`lib/plan-layout.js`) and written once, when the plot is created. `PUT /api/plots/[id]` accepts only `number`, `sizeSqm`, `price`, `status`, `description`, `block`, `certificateIssued`, `purchasedAt` and `memberId` — there is no coordinate in the allowlist, no layout editor and no drag-to-move on the map, which is pan and zoom only. That is deliberate: the positions transcribe a legal survey document, so a staff-facing editor would let the system's map drift from the surveyed plan. Changing one is a code change to `lib/plan-layout.js`, reviewed against the plan.

Editing or deleting a payment that has already been captured (`payments:correct`) is deliberately **not** part of `finance:manage`, so it does not reach Finance & Member Records through any role list — only the two administrator roles hold it. What that role *does* hold is `finance:propose`: the right to **ask** for such a change, which lodges it in the approval queue rather than writing it (see *Dual authorisation* under the financial ledger). The fund-accounting and audit controls are gated by a separate `finance:admin` permission that is **not** in the ordinary administrator's `ALL_PERMS` list — it is held only by `SUPER_ADMIN` and the `Finance Admin` role, so the formal books stay narrower than general finance access. An ordinary Administrator therefore now *queues* a jar change or an expense rather than applying it, unless they have been designated a Financial Approver.

Working an inquiry is split the same way. `inquiries:manage` owns the whole record — create, delete, reassign, rewrite the prospect's contact details and email them — while `inquiries:progress`, held by Operations / Site Manager alone, covers only the status and the staff notes. `PUT /api/inquiries/[id]` narrows its field allowlist to `status` and `notes` for that permission and refuses `CONVERTED`, because that status belongs to the convert flow, which guards on `members:manage`. Creating, deleting and replying to an inquiry all stay behind `inquiries:manage`, so the site managers can qualify a lead they met on the farm without owning the sales pipeline.

**Members opens for that role as a contact list, and the restriction lives in the query rather than in the table.** `lib/popia.js` holds the two halves: `seesMemberFinancials(user)`, true for any role carrying `finance:view` — every role but this one — and `MEMBER_CONTACT_SELECT`, the whole of what the reduced role may see (name, cell number, email, and the number/block/status of each erf it holds). `GET /api/members` and `GET /api/members/[id]` branch on it *before* they query, so for a site manager Prisma never selects the ID number, the addresses, the date of birth, the beneficiaries, the prices, the payments or the balances; they are absent from the JSON, from the network tab and from any cached response, not merely hidden on screen. The list's search drops its `idNumber` term on the same branch, because matching on an ID number would confirm one against a name. Both members pages hide their financial columns and sections on the identical `finance:view` check, so a column that is missing from the table is a field that was never sent. Around that, `middleware.js` lets only `GET /api/members` and `GET /api/members/<id>` through its `/api/members` block, which keeps the routes underneath at 403 even where their own guard is no stronger than `members:view` — payments, documents, the profile photo, portal access, the payment-audit log and the change-request queue — and `lib/preview.js` requires `finance:view` alongside `members:view`, so the read-only "View as Member" preview of a member's own portal stays closed too. `GET /api/members` also stopped returning the password hash and the stored photo URL to *every* role, since neither is rendered from the list.

Every role except Operations / Site Manager can read the task list, the staff directory (Settings → Users) and the audit log; that role's reach is described above. Adding or changing a task is held by Administrator and Finance & Member Records only. Pages a role cannot edit show a "Read-only view" banner and hide every add/edit/delete control.

### Main Administrator (backend-only)

One staff account is designated the **Main Administrator** (`SUPER_ADMIN_EMAIL`, default `bongani.sifiniza@themhezatrust.local` — see `lib/super-admin.js`). The role is written to the database automatically the first time that account signs in or opens the workstation. There is no UI control for it: no administrator can grant it to someone else, take it away, or deactivate that account from Settings → Users.

It is deliberately invisible — the role label is **"Administrator"**, identical to any other administrator, on both the public website and the workstation. Only three things differ, for this account alone (the first shared with the Software Owner):

- **Security Center** (`/workstation/security`) — the append-only security event log; see "Security wall" above. The sidebar link renders only for these two accounts; everyone else, including other administrators, gets a 404 on the route.
- **Security-question password recovery** — below.
- **Designating Financial Approvers** (`approvers:manage`) — the **Financial Approver** column in Settings → Users, which no other administrator sees; see *Dual authorisation* under the financial ledger. It is this account's alone because whoever can hand the flag out can collapse a two-signature rule to one.

**Traffic Analytics** (`/workstation/analytics`) was the third and no longer is: it is open to every staff role through `analytics:view`, like any other read-only module. It reports public-website traffic — unique visitors and page views for today / this week / this month / this year, a 30-day trend chart and a most-visited-pages breakdown (recharts) — all of it aggregates over pages that are already readable without signing in, carrying no member record and no Trust financial. Unauthenticated callers are still turned away at the workstation login.

### Software Owner (View963 Tech) — backend-only, read-only

One account is designated the **Software Owner** (`VIEW963_OWNER_EMAIL` / `VIEW963_OWNER_PASSWORD` in Vercel — see `lib/owner-account.js`). It outranks the Main Administrator in seniority and is created automatically the first time that email address signs in; it is never listed in Settings → Users (it is masked as "Administrator" in the staff directory) and no administrator can edit it, reset its password or delete it. It is also the one account ordinary staff cannot write to — see **Internal messaging** below.

The role is an **auditing** role. It carries every `:view` permission and no write permission at all, so each module opens — Members, Finance, Plots, Projects, Site Reports, Inquiries, Departments, Tasks, Communication, Support Inbox, Reports, Website Content, Photo Gallery, Traffic Analytics, Security Center, Settings — with every Save / Edit / Delete / Approve control hidden. Two layers enforce it:

- **RBAC** — `guard("resource:manage")` rejects every write, and the UI hides controls the role cannot use. A handful of controls were never permission-gated (composing an internal message, marking notifications read, the Website Content and Photo Gallery save/upload buttons), so those are hidden explicitly on the role.
- **`middleware.js`** — an Edge catch-all on `/api/*` that returns `403` for any non-`GET` request from this role outside `/api/ads` and `/api/auth`. It covers routes that were only ever guarded by a `:view` permission, so adding one later cannot quietly open a write path.

Its one writable module is the **Ad Manager** (`/workstation/ads`, whose sidebar tab is visible to this role alone — everyone else gets a 404). The only other place the owner sees that an ordinary administrator does not is the **Security Center**, which it shares with the Main Administrator and can read but never write:

- Advertisements: company name, contact person / phone / email, destination URL, an image uploaded straight to Vercel Blob (`/api/ads/upload`, presigned, 20 MB, `image/*`), display order, live/paused, notes, and a **display duration** in milliseconds (default `3000`).
- Ad revenue: payments recorded per advertiser as *Received* or *Invoiced*, with a cash-flow dashboard (received, outstanding, this month vs last, booked all-time). This is a separate tracker — ad money is deliberately **not** posted to the Trust's `Income` / ledger tables.

Live advertisements are shown on the public website by `components/site/AdBillboard.jsx`, a slim banner mounted in `app/(site)/layout.jsx` between the page content and the footer — so it appears on every public page and never in the member portal or the workstation. It reads through `lib/public-ads.js`, which selects only the four public fields (company name, image, destination URL, duration) and never throws, so a missing table or a database blip cannot take a public page down. `components/site/AdRotator.jsx` rotates when more than one advertisement is live, holding each one for its own display duration (3000 ms by default), stays static when there is only one, and renders nothing at all when none is live. The click opens the destination in a new tab with `rel="noopener noreferrer sponsored"`.

Both tables (`Advertisement`, `AdPayment`) are auto-provisioned on first use, like the other additive tables.

### Internal messaging

`/workstation/communication` carries staff-to-staff messages, team announcements and copy-ready templates. Composing needs `communication:manage` and posting an announcement needs `announcements:manage`; **every office role holds both** — Administrator, the Main Administrator, Finance Admin, Finance & Member Records and Operations / Site Manager — so any of them can message a colleague or broadcast a department announcement to the team. The read-only **Software Owner** is the single exception: it opens the tab to read but holds no write permission, and `middleware.js` 403s any compose attempt at the Edge. The **Templates** tab is static copy every role can read and copy to the clipboard — there is no create/edit surface, so nothing there is permission-gated.

**Recipients are served, not filtered.** The checkbox list is filled by `GET /api/communication/recipients`, which is the only place that decides who a role may address. It replaced a read of `/api/admin/users`, which could not carry the rule at all: that endpoint masks the Software Owner as a plain administrator (the designation is backend-only), so a browser holding the list has no way to identify the account it must hide — and it 403s for any role without `users:view`, which used to leave the compose form falling back to a bare "recipient user ID" number box.

**The Recipient field is a multi-select.** Each staff member has a checkbox, and **- Select All Staff -** is pinned at the top of the list: ticking it selects everybody the caller may address, unticking it clears the lot. The form posts `toIds` and **Send stays disabled until at least one is chosen**. Selecting everybody is a convenience in the browser and nothing more — the server expands no audience itself, it validates the ids it was handed, so there is no broadcast path for a caller to slip an extra id into.

**One send writes one private thread per recipient.** `POST /api/communication/messages` validates, coerces and de-duplicates `toIds` (capped at 200, the sender's own id dropped) and then writes **one `Message` row per recipient** rather than one row holding a list: the table has a single `fromId`/`toId` pair, so a shared row would have nowhere to put its audience, and an answer to it would go to everybody who read the original. Written per recipient, each person's **Reply** is an ordinary one-to-one message back to the sender and stays private without the reply path knowing the message went to five people. **Reply pre-fills a single recipient** — the person who wrote the message being answered — never the original audience.

Authorisation is all-or-nothing: the ids are looked up as active accounts the caller may address, and if *any* of them is not, the whole send is refused (`403`) and written to the Security Center as a HIGH `UNAUTHORIZED_ACCESS` event. Nothing is delivered to the people who would have been valid, because a partial send is the one outcome the sender cannot see from the response and would have no way to re-send correctly.

**The Software Owner is addressable by the Main Administrator alone.** `mayAddress()` / `addressableUserWhere()` in `lib/roles.js` express the rule once; the recipient list applies it so the account never appears for anybody else, and `POST /api/communication/messages` applies it again so the UI cannot be bypassed. Both resolve the caller's role through `getCurrentStaffRole()` (a database read, not the JWT), so withdrawing the designation from an account stops it working mid-session instead of when the cookie expires.

Marking a message read is scoped to the reader's own inbox (`updateMany` on `{ id, toId }`): whose read-flag it is had never been checked, so any signed-in staff member could clear the "NEW" marker on somebody else's message by id.

### Password recovery (two security questions)

**Forgot password?** on `/workstation/login` leads to `/workstation/recover`: work email → security question 1 → security question 2 → new password. Each correct answer exchanges a short-lived (10 minute) signed stage token for the next step, so no step can be skipped, and the questions are revealed only inside that flow.

The Main Administrator sets both questions and answers in **Settings → Profile → Password Recovery Questions** (current password required). Answers are normalised (case- and spacing-insensitive) and stored as **bcrypt hashes**; the question text is never returned to the settings screen, so changing them means entering all four values again.

Brute-force protection: five wrong answers lock recovery for 30 minutes (the counters live on the `SecurityQuestion` row, so they survive serverless restarts), plus a per-IP limit on every step. Accounts without recovery questions — every other staff account and all members — receive a generic "ask the administrator" response, which also avoids confirming that an email address exists.

### Website traffic tracking

`components/site/PageViewTracker.jsx` (mounted in `app/(site)/layout.jsx`) posts the current path to `/api/track` on every public page view, including client-side navigations. Only the allow-listed public sections in `lib/analytics.js` are accepted; `/workstation`, `/api`, `/portal`, `/login` and the administrator-only `/plots` are never recorded. Visitors are identified by `ipHash` — a salted SHA-256 of the IP address (`ANALYTICS_SALT`, falling back to `JWT_SECRET`) — so unique visitors can be counted without storing raw IPs. The `PageView` table is auto-provisioned on first use.

The dashboard (`/workstation/analytics`) is open to every signed-in staff role through `analytics:view`, since it reports only public-page aggregates. It is memoised per server instance in `lib/analytics.js`: the whole payload for 60 seconds, and the all-time total on its own for 15 minutes. That second tier exists because all-time is the only figure with no date bound to narrow it, so it is the only one that has to account for every row ever written — and a query the platform kills for running long cannot be caught by a `try/catch` in the page. The all-time count therefore carries no `WHERE` clause at all (`timestamp >= 1970` would match every row and only tempt the planner onto the heap), and `PageView` has an index on `ipHash` alongside `timestamp` and `path` so the distinct-visitor count can be satisfied from the narrower index. Memoising failures is deliberately avoided: an error is not cached, so the next request makes a real attempt.

### Email (Resend)

`lib/email.js` sends through the Resend REST API (`RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_REPLY_TO`) — a plain `fetch`, no SDK. Four paths use it: the **new-inquiry notification** that `app/api/public/inquiries/route.js` sends to the Trust inbox (`TRUST.email` in `lib/contact.js`) every time a visitor submits a website form; **Reply to Customer** in an inquiry's detail view under `/workstation/inquiries` (any role holding `inquiries:manage` — Administrator, Finance & Member Records); the **portal access link** that `lib/member-access.js` emails when staff activate or reset a member's sign-in (see "Portal access lifecycle"); and **member forgot-password**, which asks for the same link from `/portal`.

The notification is best-effort: it is sent after the inquiry row and the in-app staff notifications are written, inside its own `try/catch`, so a Resend outage never costs the Trust a submission and the visitor still sees the success message. Failures are logged to the server console. It deliberately omits the ID/passport a visitor may have entered — that stays on the inquiry record, but an identity number is not copied into a shared mailbox — and writes no `InquiryReply` row, because that history is for emails to the customer.

`POST /api/inquiries/[id]/reply` sends first and only then writes, so the history never claims an email went out that the provider rejected; a failure is still stored with the provider's message so staff can see the customer was not reached. A successful send moves the inquiry `NEW → CONTACTED`. Deliberately it does **not** touch an inquiry that is already `CONVERTED` or `CLOSED`, which would otherwise corrupt the conversion-rate figure on that page.

Every attempt is written to `InquiryReply` — the inquiry's communication history, the equivalent of `DepartmentLog` for government engagements — and to the audit log as `INQUIRY_REPLY_SENT` / `INQUIRY_REPLY_FAILED`. The table is auto-provisioned on first use, like the other additive tables. The body is sent as plain text and the customer's answer is routed to `EMAIL_REPLY_TO`.

### Verifying the sending domain (SPF/DKIM) — ⚠ needs you

Resend will not deliver until the sending domain shows **Verified** in its dashboard, and until then it only allows sending to the address on your own Resend account — so an early test failing is expected rather than a bug. No code change is involved in any of this; the sending address is already environment-driven.

**Decision: send from the subdomain `mail.themhezatrust.co.za`.** The root domain is left untouched so that Microsoft 365 can own its MX and SPF there later without anyone having to merge records around Resend's. Two facts worth knowing, both checked 2026-10-18 against Cloudflare (1.1.1.1) and Google (8.8.8.8) resolvers:

- The root `themhezatrust.co.za` currently has **no MX record at all**, and no TXT/SPF or `_dmarc`. So the Microsoft 365 mailbox the Trust uses today is *not* on this domain — there is no root MX being protected right now. The subdomain is still the right call, but as future-proofing rather than as a workaround for an existing record.
- `mail.themhezatrust.co.za` did not exist (NXDOMAIN), and neither did `send.` or `resend._domainkey`. Nothing collides.

**Add the records at domains.co.za, not in Vercel.** This is the easy mistake to make. `themhezatrust.co.za` is delegated to domains.co.za nameservers (`ns1.anycast-ns.com`, `ns2.anycast-ns.net`, `ns3.anycast-ns.com`, `ns4.anycast-ns.net`); Vercel is only where the app runs. The proof is in the zone itself — the apex `A` record (`216.198.79.1`) and the `www` CNAME (`07a128bb1f46aeca.vercel-dns-017.com`) that make the site resolve were both entered at domains.co.za. Records typed into the Vercel dashboard are never served for a domain whose nameservers point elsewhere, so they would silently do nothing. Zone TTL is 2 hours.

Resend lists these for the domain `mail.themhezatrust.co.za`. **Copy the values verbatim from the dashboard** — the DKIM key is unique to your account and the SES region varies, so neither can be written down here:

| Type | Host (what Resend displays) | Host field if your panel wants a prefix | Value |
|---|---|---|---|
| TXT | `resend._domainkey.mail.themhezatrust.co.za` | `resend._domainkey.mail` | `p=…` — the long DKIM key |
| MX | `send.mail.themhezatrust.co.za` | `send.mail` | `feedback-smtp.<region>.amazonses.com`, priority 10 |
| TXT | `send.mail.themhezatrust.co.za` | `send.mail` | `v=spf1 include:amazonses.com ~all` |
| TXT | `_dmarc.mail.themhezatrust.co.za` | `_dmarc.mail` | only if Resend lists it — typically `v=DMARC1; p=none;` |

Two records share the host `send.mail` — one MX and one TXT. That is intended, not a duplicate, so do not delete one to "fix" it. Check afterwards with `nslookup -type=TXT resend._domainkey.mail.themhezatrust.co.za 1.1.1.1`; if an SPF record ever appears on a name you are about to write to, **merge** `include:amazonses.com` into it rather than adding a second TXT, because two SPF records break deliverability for everything under that name.

**Then set `EMAIL_FROM` in Vercel** (Project → Settings → Environment Variables, Production) to:

```
The Mheza Trust <inquiries@mail.themhezatrust.co.za>
```

and redeploy — Vercel bakes environment values into a deployment, so the change does not apply to the running one. No mailbox needs to exist at that address: Resend authenticates the *domain*, not the mailbox.

**Neither the root nor the subdomain can receive mail.** Resend's MX record on `send.mail.` carries bounce feedback to SES; it does not accept mail addressed to `@mail.themhezatrust.co.za`. A customer who presses Reply therefore bounces unless `EMAIL_REPLY_TO` is set — which is exactly why `lib/email.js` defaults it to `themhezatrust@gmail.com` (`TRUST.email` in `lib/contact.js`), a mailbox somebody reads. Leave it there until a real mailbox is provisioned on the domain.

**Testing it.** Do not use the website contact form — its notification is best-effort and a failure surfaces only in the Vercel function logs. These two put Resend's own error message on screen:

- **Reply to Customer** on an existing inquiry (`/workstation/inquiries`). A rejection comes back as a 502, is stored on the `InquiryReply` row as `FAILED`, and is audited as `INQUIRY_REPLY_FAILED`.
- **Email an access link** from the Member Portal Access panel, sent to an address you control. The panel shows the error, and `lib/member-access.js` deletes the minted token first, so a valid link never sits in the database unmailed.

Once a send succeeds, work through the delivery step in the post-deploy checklist below — and check the spam folder, since a newly verified domain starts with no sending reputation.

## Security wall (data diode + monitoring)

Two separate controls, both assuming a signed-in session is already compromised rather than assuming it is honest.

### The data diode (`lib/diode.js`)

- **No bulk export.** There is no route that returns the Member or Payment tables as a whole. The Export-CSV buttons on Members and Reports were removed rather than left behind a permission, so the app offers no download path at all — the owner extracts data by logging into Neon and Vercel directly. The finance CSV/IT3(t) exports stay, because they are period-scoped ledger and distribution reports carrying no Member or Payment rows.
- **Hard page-size cap.** `MAX_PAGE_SIZE = 50`, applied by `parseCappedPagination()` on `GET /api/members` and `GET /api/finance/payments`. Both answer with `{ data, page, pageSize, total, totalPages }` and both pages of the UI (`Pager` in `components/ws/common.jsx`) drive it. Search, the archived flag and the payment-status filter all resolve server-side, so a filter can never be applied to only the page on screen.
- **Aggregate endpoints stay uncapped on purpose.** `/api/reports/summary` and `/api/dashboard/stats` return computed Trust-wide numbers and no per-record PII; capping them would silently produce wrong financial figures. `/api/finance/payments` follows the same rule for its summary cards — the totals are summed server-side over every member and returned as numbers alongside the page, while the row list itself is capped.
- **Outbound allowlist.** `safeFetch()` is the only function permitted to make a server-side HTTP request, and it throws `OutboundBlockedError` for anything not on the list: `api.resend.com`, `api.deepseek.com`, `*.blob.vercel-storage.com`, plus the host of `LLM_BASE_URL` when set. Non-HTTPS is refused outright. All four call sites use it (`lib/email.js`, `lib/member-photo.js`, `lib/member-documents.js`, `app/api/chat/route.js`).

  Be honest about what this is: a choke point, not a sandbox. Code that calls global `fetch` directly still works. What it buys is that every legitimate destination lives in one file and fails closed by default, so a new integration cannot quietly open a channel.

### Security monitoring (`lib/security-events.js`, `/workstation/security`)

The `SecurityEvent` table (id, timestamp, eventType, severity, userId, ipAddress, details JSON) is **append-only**: no route or screen updates or deletes a row, for any role including the Main Administrator. Rows can only be removed in the database by the owner. `userId` carries no foreign key, so an entry outlives the account it names. It is separate from the hash-chained `AuditLog` — the audit trail records *what a known user changed*; this records *attempts and anomalies*, most of which have no user at all.

| Trigger | Event | Severity |
|---|---|---|
| Wrong password / unknown account / inactive account, staff or member sign-in | `LOGIN_FAILED` | LOW |
| More than 5 failed sign-ins for one identifier in 15 minutes | `LOGIN_BRUTE_FORCE` | HIGH |
| A signed-in user reaches a route their role forbids (logged inside `guard()`) | `UNAUTHORIZED_ACCESS` | HIGH |
| A member asks for another member's document or support ticket | `IDOR_ATTEMPT` | HIGH |
| Recording, correcting or deleting a payment; changing beneficiaries or a purchase price | `SENSITIVE_DATA_CHANGE` | MEDIUM |
| `safeFetch()` refuses a destination | `OUTBOUND_BLOCKED` | HIGH |

The brute-force count is read from the database, not from process memory, so it holds across serverless instances instead of resetting on every cold start, and only one escalation is written per window. Sensitive-change events carry the old and new values.

**Security Center** (`/workstation/security`, `components/ws/SecurityCenter.jsx`) is readable by the **Main Administrator** and the **Software Owner** only (`security:view`, held by no other role); everyone else gets a 404 on the page and a 403 from `GET /api/security/events`. There is no `security:manage` permission at all, because nothing may edit the log. The page shows a red alert box when any HIGH event landed in the last 24 hours, a green all-clear otherwise, and below it a colour-coded table — red / orange / green for HIGH / MEDIUM / LOW — with filters on severity, event type and period, expandable per-row details, and a Refresh button.

**Known gap, stated plainly.** `middleware.js` runs on the Edge and cannot import Prisma, so a request it refuses for Operations / Site Manager is answered 403 *before* any route guard runs and is therefore **not** written to the security log. Guard-level denials — the large majority, including every `members:manage`, `users`, `settings`, `audit` and `plots:manage` attempt — are logged.

Rate limiting sits alongside all of this: staff sign-in (8 per 5 minutes per IP+email), member sign-in (8 per 5 minutes), the public contact form (6 per 15 minutes per IP), the assistant (30 per 10 minutes per IP) and portal support replies (20 per hour). `clientIp()` in `lib/rate-limit.js` reads the **last** `x-forwarded-for` entry, because that is the hop Vercel appends and therefore the one a client cannot forge.

## Financial ledger & fund accounting

Under the operational Income/Expense records sits a formal double-entry ledger (`lib/ledger.js`, reports in `lib/reports.js`). Every income row, expense, distribution, opening-balance sheet and adjustment posts as a balanced `Transaction` with `JournalLine`s against a 25-account chart of accounts (codes 1000–5950, seeded once and marked `isSystem` so they can be renamed but never deleted). `txnNo` is the unique Transaction ID (`INC-`/`EXP-`/`OPN-`/`ADJ-`/`DIS-`) that appears on every statement and export. A transaction that does not balance is rejected before it is written.

- **Fund accounting ("jars")** — `BudgetCategory` rows with a percentage each (active jars must total 100%). When a payment is recorded, `splitIntoJars()` snapshots the *current* percentages onto `Allocation` rows, so a later percentage change never rewrites history and applies only to future payments. An expense is charged to one jar and refused with **"Insufficient funds in this category."** if that jar's available balance cannot cover it. Jars are a management overlay on the ledger, not equity accounts. **New jars start at R0** — money is only allocated as payments come in, so they are funded from the historical balance with a jar-to-jar `Transfer` (`transferBetweenJars()`, posted with no journal lines since the cash already sits in Bank).
- **Period locking & corrections** — `FinancialPeriod` rows lock a month (`YYYY-MM`) or year (`YYYY`) permanently; `assertPeriodOpen()` guards every write path and rejects a locked date with `PERIOD_LOCKED` (HTTP 409). A locked period can never be edited or deleted by anyone, including an Administrator — the only correction path is a balanced **Adjustment** posted into an open period, optionally carrying `reversesId` to point at the entry it fixes.
- **Immutable audit trail** — `audit()` in `lib/auth.js` writes `oldValue`/`newValue` and a hash chain: each row's `entryHash` is an HMAC over its contents and the previous row's hash (`prevHash`, `"GENESIS"` for the first). `computeAuditHash()` lets `GET /api/admin/audit/verify` re-walk the chain and report whether it is intact, broken, or forked (a concurrent write). Audit rows are never deleted.
- **Statements & exports** — `GET /api/finance/reports?report=…` builds the Trial Balance, General Ledger, Income Statement, Balance Sheet and Cash Flow (direct method, from Bank-account movements) plus a flat **Accountant Export** of journal lines for Sage/Xero/QuickBooks, all from committed lines only. Each is CSV-downloadable and print-to-PDF (`window.print()` — no PDF library). `GET /api/finance/distributions/it3t?year=` produces the annual per-beneficiary IT3(t) for a South African tax year (1 March – end February) from the distributions register.
- **Opening balances** — a Finance-Admin-keyed sheet (`POST /api/finance/opening-balances`) posts as one balanced `OPENING` transaction so the Balance Sheet is built purely from journal lines; nothing is estimated and an empty book reports as empty.
- **VAT held** — `Transaction.vatApplicable/vatRate/vatAmount` exist but are deliberately unused: there is no VAT UI or report until the Trust's VAT registration and vendor number are confirmed, so nothing implies VAT is being charged.

### Dual authorisation (maker-checker)

No one person changes the Trust's money on their own authority. `lib/finance-approvals.js` splits every money-moving write in two: a **maker** raises it, a **Financial Approver** applies it.

**Who is an approver** is a per-person flag, not a role — `User.isFinancialApprover`, set in **Settings → Users** behind its own `approvers:manage` permission, which only the Main Administrator holds. A role would have been the wrong shape: the two people who sign off the books are not the two whose role label says "Finance", and promoting one to get there would strip the member- and plot-keeping permissions their day job needs. The Main Administrator is an approver whatever the flag says, because every other route to that answer runs through a column an administrator can switch off — and a ledger nobody can write to is worse than a ledger one person can. `effectivePermissions()` (`lib/roles.js`) gives a designated approver `finance:admin` and `payments:correct` on top of their role, so the write they are signing is one they can actually make; `guard()` falls back to it only on the failure path, so the common case costs no extra query. The flag is read from the database on every request and never from the session token, so withdrawing it takes effect immediately. The flag may only be set on an account whose role carries `finance:view` — an approver's password writes to payments, jars and distributions, so handing it to Operations / Site Manager would open a write path into records that role is walled off from (POPIA). The Software Owner cannot be designated at all.

**What is covered** — payments (correct and delete), income (delete), expenses, budget jars (rename, delete, percentages, jar-to-jar transfers), adjustments, distributions and opening balances. Deliberately **not** covered: recording a *new* payment or a *new* income row, which is the office's daily capture and would stall if it needed a second signature; creating an empty jar at 0%, which moves no money; and **payroll**, which is out of scope. Closing an accounting period is not queued either — it locks rather than moves money, and it keeps its own password confirmation.

**How it works** — a `PendingFinancialApproval` row stores the original HTTP request (`method`, `path`, `body`) plus a human summary and a before-image snapshot. Approving **replays that request through the route that would have handled it in the first place**, rather than reimplementing the change: those routes already carry the period lock, the jar draw-down check, the plot-ownership check, the ledger resync, the hash-chained audit entry and the Security Center row, and a second copy of the Trust's accounting rules is the copy that would be wrong. A replay authenticates as the approver (route handlers read the session from `next/headers`, not from the request object), so the change lands under their authority and their audit entry. `HANDLERS` in that module is also the allowlist — a stored path matching nothing is refused, so a row in the database cannot be edited into replaying somewhere else.

**The one gate, on each side.** `gateFinancialWrite()` is called by every covered route *after* validation and *after* the period check, so a maker gets the same refusals an approver would and only a change that would really have landed reaches the queue. It returns either a queued `202` or a `401 CONFIRM_REQUIRED` (an approver without a fresh password), or lets the route write. On the browser, `ApprovalGateProvider` / `useFinanceWrite().submit()` is the matching single place: it deliberately does **not** work out whether the caller is an approver, it reacts to those two answers — prompting for the password on the 401 and showing **"Change submitted for approval."** on the 202. Guessing from the session instead would mean two places deciding the same thing, and the client one is the one an attacker edits. Every tab that can raise a change suppresses its own success copy when the write was queued, because "recorded and posted to the ledger" on a payout that has not been paid is the one message here that could mislead somebody reconciling the register.

**Approving** happens under **Finance → Approvals** (`GET /api/finance/approvals`, `PUT /api/finance/approvals/[id]`). An approver sees every waiting request with the requester, the summary and the current record; everybody else sees only what they lodged and what became of it, because a maker who cannot watch their own request go through has no way to tell a queued change from a lost one. **Approve and Decline both require the approver's own password**, and neither may be applied to a request they raised themselves (`requestedById === approver.id` → 403) — four eyes means four eyes, including for somebody designated after they asked. A request can sit in the queue for days, so the record is re-read at approval time and compared against the snapshot; if it moved, the approval is refused rather than quietly overwriting somebody else's work. If the replay itself fails — the period closed in the meantime, the jar ran dry — the row is **left PENDING** so the approver can fix the cause and try again rather than lose the request, and the reason is shown in the dialog rather than swallowed. Every lodgement, approval and decline is written to the hash-chained audit log, and each approver gets a bell notification when something lands in the queue.

The `PendingFinancialApproval` table and the `isFinancialApprover` column are auto-provisioned on first use (`ensureFinanceApprovalTable()`), like the other additive tables.

## Project structure

```
app/
  (site)/            # public website: home, about, projects, plots, status,
                     # trust-info, terms, contact, login (staff + member chooser)
  portal/            # member portal — own layout, no public site chrome
    page.jsx         # sign-in (+ forgot password)
    access/          # set a password from an emailed single-use link
    password/        # forced change of an office-issued temporary password
    (shell)/         # authenticated sidebar shell
      dashboard/ profile/ beneficiaries/ plot/ payments/ statement/
      documents/     # My Certificate (issued paperwork)
      support/       # Contact the Trust (thread with the office)
  workstation/
    login/           # staff sign-in
    recover/         # security-question password recovery (Main Administrator)
    (app)/           # authenticated shell (sidebar + notifications)
      page.jsx       # dashboard (stats, charts, quick actions)
      analytics/     # public-website traffic (every staff role)
      security/      # Security Center — event log (Main Administrator + Software Owner)
      members/ plots/ finance/ documents/ departments/
      inquiries/ tasks/ communication/ support/ reports/ settings/
      ads/           # Ad Manager (Software Owner only)
  api/               # route handlers (auth, portal, public, members, plots,
                     # finance, documents, departments, inquiries, tasks,
                     # communication, support, admin, dashboard, reports,
                     # security, track)
components/          # shared UI: ui.jsx, PlotMap.jsx, InterestForm.jsx, site/, ws/,
                     # portal/ (shell, icons, profile + statement widgets)
lib/                 # prisma.js, provision.js (runtime CREATE TABLE), auth.js
                     # (JWT/RBAC server), roles.js (client-safe), super-admin.js,
                     # security-questions.js, rate-limit.js, analytics.js,
                     # diode.js (outbound allowlist + page-size cap),
                     # security-events.js (security log),
                     # email.js (Resend transport), api-client.js, contact.js
                     # (Trust details), files.js (authenticated
                     # download URLs), format.js, plan-layout.js, uploads.js
prisma/              # schema.prisma + seed.js
storage/uploads/     # uploaded files — never inside public/, so not statically served
docs/                # user guide & training material
```

## Production deployment (Vercel + Neon)

The app is a **Next.js SSR** application (server components + API route handlers), so it must run on a
platform that executes Node at request time. The chosen target is **Vercel** (Next-native) with a
**Neon** serverless Postgres database. Vercel's filesystem is ephemeral, which is why SQLite and
local-disk uploads cannot be used in production — hence the Postgres migration, and hence object storage
(**Vercel Blob**) for the photo gallery and for each member's document vault. The Trust-level document
library was disabled at launch and has not been ported to Blob; it still returns 410.

Everything below after step 0 is done once. Steps marked **⚠ needs you** require an account/action only
the Trust admin can perform (provisioning services, secrets, DNS).

### 0. Prerequisites (local, already done)

- Repo initialised with a clean baseline commit; all PII/secret files are git-ignored
  (`roster_raw.txt`, `prisma/data-export.json`, `prisma/dev.db`, `.env`, `*-income-backup.json`,
  `storage/uploads/*`, logs, `.plan-tiles/`). **Never** commit these.
- `prisma/data-export.json` holds the current SQLite data (146 members, 224 plots, finances) and is the
  migration source. `prisma/import-to-postgres.mjs` loads it into Postgres in FK-safe order.
- `.env.example` documents every production environment variable.

### 1. Create the Neon Postgres database — ⚠ needs you

1. Create a Neon project (e.g. `mheza-prod`). Copy the **pooled** connection string
   (`...pooler.neon.tech/...?sslmode=require`).
2. This becomes `DATABASE_URL` in both Vercel and your local `.env` for the cutover.

### 2. Switch Prisma to PostgreSQL — ⚠ needs you (cutover)

Prisma's `provider` is a **static string** (it cannot be read from an env var), so switching affects
development too. Do this as a deliberate cutover, not while iterating:

```bash
# 1. Stop the local dev server first (it holds the SQLite client).
# 2. Edit prisma/schema.prisma:  provider = "sqlite"  ->  provider = "postgresql"
# 3. Point .env DATABASE_URL at the Neon pooled string.
npx prisma generate
npx prisma db push                 # creates the schema on Neon (no seed in prod)
node prisma/import-to-postgres.mjs # loads prisma/data-export.json into Neon
```

Verify counts on Neon (`member` 146, `plot` 224, etc.) before deploying. Keep `dev.db` and
`data-export.json` as the rollback snapshot.

### 3. Deploy to Vercel via Git — ⚠ needs you

1. Push the repo to a **private** GitHub repository.
2. In Vercel: **Add New → Project → Import** that repo (framework auto-detected as Next.js).
3. Set environment variables in **Project → Settings → Environment Variables** (Production *and* Preview):

   | Variable | Value | Notes |
   |---|---|---|
   | `DATABASE_URL` | Neon pooled string (`?sslmode=require`) | from step 1 |
   | `JWT_SECRET` | strong random secret | generate: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
   | `NEXT_PUBLIC_SITE_URL` | `https://themhezatrust.co.za` | SEO `metadataBase` / `og:url` |
   | `DEEPSEEK_API_KEY` | your DeepSeek key | enables the "Mheza" assistant; leave empty to keep the friendly fallback |
   | `LLM_BASE_URL` | `https://api.deepseek.com/v1` | optional (default) |
   | `LLM_MODEL` | `deepseek-chat` | optional (default) |
   | `SUPER_ADMIN_EMAIL` | `bongani.sifiniza@themhezatrust.local` | optional — staff account holding the backend-only Main Administrator role (Security Center + security-question recovery) |
   | `VIEW963_OWNER_EMAIL` | the software owner's work email | optional — designates the read-only Software Owner role and the exclusive Ad Manager. The account is created on the first sign-in with this address; never commit the value |
   | `VIEW963_OWNER_PASSWORD` | a strong password (min 8 chars) | initial password for that account, used once at creation — change it after the first sign-in. Never commit the value |
   | `VIEW963_OWNER_NAME` | `View963 Tech` | optional — display name on the account |
   | `ANALYTICS_SALT` | any long random string | optional — salt for the hashed visitor IP; falls back to `JWT_SECRET` |
   | `RESEND_API_KEY` | `re_…` from resend.com | enables outbound email (inquiry replies). Without it the Reply to Customer button reports that email is not configured |
   | `EMAIL_FROM` | `The Mheza Trust <inquiries@mail.themhezatrust.co.za>` | must be an address on the domain verified in Resend — see "Verifying the sending domain (SPF/DKIM)". **The angle brackets are part of the value**: without them Resend cannot tell the display name from the address and rejects the send. The fallback baked into `lib/email.js` is the same verified subdomain, so a missing variable now degrades rather than fails every send |
   | `EMAIL_REPLY_TO` | `themhezatrust@gmail.com` | optional — where a customer's answer lands. Must stay off the sending domain: neither it nor the `mail.` subdomain has an inbound MX |

4. **Build command** `next build`, **Output** default. No `prisma generate` postinstall is needed if the
   Prisma client is committed via the standard `prisma generate` in the build; if Vercel reports a missing
   client, add `prisma generate` to the build step (`prisma generate && next build`).
5. Deploy. Vercel gives you a `*.vercel.app` URL — smoke-test it before wiring the domain.

> **Do not** run `npm run db:seed` against production — it wipes the real roster and restores demo data.

### 4. Attach the custom domain `themhezatrust.co.za` — ⚠ needs you

1. Vercel → **Project → Settings → Domains → Add** `themhezatrust.co.za` (and `www.themhezatrust.co.za`).
   Vercel issues TLS automatically once DNS resolves.
2. At your **domain registrar** (where `.co.za` is managed), create the DNS records Vercel shows. Typically:

   | Type | Name | Value |
   |---|---|---|
   | `A` | `@` (apex) | Vercel's apex IP (shown in the Domains panel, e.g. `76.76.21.21`) |
   | `CNAME` | `www` | `cname.vercel-dns.com` |

3. Wait for propagation (minutes to a few hours). Vercel flips the domain to **Valid Configuration** and
   serves HTTPS. Set `NEXT_PUBLIC_SITE_URL` to the live `https://themhezatrust.co.za` (already the default).

### 5. Post-deploy checklist

- Confirm all staff accounts and change the seeded `Mheza@2026` password on first login (**Settings → Profile**).
- Verify member isolation: a portal session sees only its own payments/balance, never another member's.
- Verify the vault is isolated too: upload a PDF from **Member Contracts**, confirm it appears under
  **My Documents** for that member, and confirm a *different* member's session gets **404** from
  `/api/portal/documents/<id>/file` for it.
- Verify the Trust-level library is still off: `/api/documents*` and `/api/members/documents*` return **410**.
- If `DEEPSEEK_API_KEY` is set, exercise the Mheza widget and confirm it never leaks member/staff data.
- Submit one test inquiry through the live contact form and confirm the notification reaches
  `themhezatrust@gmail.com`. This proves the Resend domain (SPF/DKIM) is verified — but it is the worst
  place to diagnose a failure, because the notification is best-effort and its error only reaches the
  Vercel function logs. Use the two paths that surface Resend's own message instead; see
  "Verifying the sending domain (SPF/DKIM)".
- Enable Neon **point-in-time / scheduled backups** and Vercel deployment protection for Preview URLs.

### 6. Re-enabling the Trust-level document library later

Object storage now exists — the Vercel Blob store the gallery and the member vault both use — so the
library is disabled only because nobody has ported it. The member vault is the reference implementation:
copy the presigned upload (`app/api/member-documents/upload/route.js`), the metadata routes
(`app/api/members/[id]/documents/`), and the streaming download proxy (`lib/member-documents.js`), then
restore `/workstation/documents`, its nav item and the quick action. `lib/uploads.js` and `lib/files.js`
are the abandoned on-disk implementation and nothing imports them; delete them when the port is done.

### Hardening (ongoing)

Optional 2FA on `/workstation/login`, session-timeout tuning in `lib/auth.js` (currently 12h), dependency
updates, and monitoring/alerting on Vercel + Neon.


## Key domain facts encoded in the app

- River Edge Rural Village: Portion 2 of Farm 970, Cove Ridge East, Buffalo City Metropolitan Municipality — 31.9 ha, 216 plots × 800 m², 165 families.
- Erf numbering follows the official survey layout plan (`lib/plan-layout.js` holds the digitised bands, block zones and map coordinates, including subdivided erven 1A, 145A/145B, 165A, 186A, 203A).
- All The Mheza Trust projects are administered by **River Edge Primary Co-Op**.
- Official banking details (per Absa confirmation letter dated 15/08/2026): **Absa**, account name **River Edge SA Primary Co-operative Ltd**, registration **202500243224**, account number **4121013447**, branch code **632005**, account type **Current**. These are hardcoded in `components/site/Footer.jsx`, `app/(site)/trust-info/page.jsx` and `components/portal/BankingDetails.jsx` (used on the member portal dashboard, payments page and statement) — the account is held by the Co-Op, not the Trust, so label it accordingly.
- The Mheza Trust registration number **IT000099/2024(E)**; original seller **Mr Albert Shaw**; Trust attorney **Mr Webb**. Contact: **themhezatrust@gmail.com** and the forms on `/contact` (message, interest registration, site viewing). These live in `lib/contact.js` (`TRUST`) and are the single source of truth for every page. **Telephone numbers are no longer published anywhere** — not on `/contact`, `/status`, `/trust-info`, the homepage or project footers, the chatbot grounding text (`lib/chat-context.js`), the chat widget disclaimer, or the member portal (signed-out footer, statement, My Certificate). Clients are directed to the online form or email. `TRUST.phones` / `primaryPhone` / `primaryPhoneHref` were **deleted from `lib/contact.js`** once the last consumer went, so the registry can no longer supply a number to any screen, email or bot. Do not add one back. The **seller and attorney names are gated**: on the public site they are replaced with a neutral fallback for visitors who are not logged in, and only shown in full once a member has a portal session. The gating helpers `sellerName(isMember, fallback)` / `attorneyName(isMember, fallback)` live in `lib/contact.js` and are used by the homepage, `/trust-info`, `/status` and `/terms`.
- Registered domain: **themhezatrust.co.za** (`https://themhezatrust.co.za`). Held in `lib/contact.js` as `TRUST.website` / `TRUST.siteUrl`, shown in the footer, `/contact` and `/trust-info`, and used for SEO `metadataBase` / `og:url` in `app/layout.jsx` (override per-environment with `NEXT_PUBLIC_SITE_URL` in `.env`).
- Pricing: **R75,000 promotional** (full payment) until **30 November 2026**, then **R90,000** standard with payment plans.
- A buyer acquires a heritable **Right of Use**, not a title deed; ownership stays with the Trust until transfer to the CPA. Full text published at `/terms` (`app/(site)/terms/page.jsx`).
- Status: **Application for Rezoning to Residential Zoning 4 (Townhouse)** — BCMM is prepared to consider an application (meeting 18 Aug 2026, Mr Kershan Naidoo, City Planner: Land Use Management). The previous application was rejected for **procedural** reasons under Section 74(c) of the BCMM SPLUM By-Law, not on the merits. Sanitation no-objection received; Waterworks response awaited; CPA registration in progress with DALRRD. The full public text is the "BCMM Zoning Status" section on `/status` (`app/(site)/status/page.jsx`).
- Payment reference format: **`Plot Number – Buyer Name`** (en-dash), per Terms and Conditions of Sale clause 6.4 — e.g. `12 – Your Full Name`. This is the single source of truth; the banking copy in `app/(site)/trust-info/page.jsx`, `components/site/Footer.jsx`, the plot pages, the member portal and the staff payment form all match it.
