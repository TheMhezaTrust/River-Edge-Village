# Staff Training Material — The Mheza Trust Workstation

## Session 1: Orientation (30 min)

**Goal:** every staff member can sign in, understand their role's scope, and navigate the workstation.

1. Sign in at `/login` (choose **Administrator / Staff**) or go directly to `/workstation` with your issued credentials. Change your password immediately (Settings → Profile).
2. Tour the sidebar. Most modules are visible to every staff role — **Traffic Analytics** among them; three are not — the **Security Center** (Main Administrator / Software Owner), the **Ad Manager** (Software Owner) and **Site Reports** (Administrators and Operations / Site Managers). Operations / Site Manager is the mirror image: its sidebar holds Dashboard, Members (a contact list — name, cell number, email and plot number, nothing else), Plots, Projects, Site Reports, Inquiries, Departments, Tasks, Communication, Support Inbox, Website Content, Traffic Analytics and Settings — where Settings opens on your own profile and password only, with no user management — and no Finance or Reports, because the Trust's financial records are closed to that role.
3. Understand the permission model:
   - What you can **view** and what you can **change** both depend on your role — Administrator (everything, including staff accounts), Finance Admin (the formal books: jars, expenses, period locking, adjustments, distributions, opening balances), Finance & Member Records (finances, payroll, members, inquiries, plot records, documents, communications) or Operations / Site Manager (**the one role that cannot view everything**: a non-financial dashboard, Members as a read-only contact list, read-only Plots, Projects, Departments, Communication, Website Content and Traffic Analytics, plus Tasks, the Support Inbox and the Inquiries list, and a Settings page that holds nothing but its own profile and password — Finance, Reports, member documents and user management are closed to it, and the three things it can write are a Site Report, a reply to a *Plot Sales & Viewing* support ticket routed to it, and the status or note on an inquiry). Read-only pages say so with an amber banner and show no edit buttons.
   - Every create/update/delete is written to the audit log, which every role with audit access (all except Operations / Site Manager) can read at Settings → Audit.
4. Dashboard walkthrough: stats, sales trend, quick actions, notifications bell, your tasks.

**Exercise:** log in, locate your assigned tasks, mark one notification as read.

## Session 2: Sales Pipeline (45 min — Finance & Member Records, Administrator; Operations / Site Managers for step 2 only)

**Goal:** handle an inquiry from arrival to converted member.

1. Public forms (Express Interest, Register Interest, Viewing Request, Contact) create **Inquiries** with status NEW and notify the Finance & Member Records team.
2. Workflow: New → assign to yourself → Contacted (after first call) → Converted (member created) or Closed. **Operations / Site Managers see this list too**, because they are the ones meeting a prospective buyer on the farm: they may move an inquiry to Contacted or Closed and write the internal note. Assigning, emailing, converting and deleting stay with Finance & Member Records and the Administrator — hand those over.
3. **Convert to Member** pre-fills the member record; the interested plot moves to Reserved (or Sold when payment clears).
4. Plot status discipline — the map is the single source of truth:
   - Green Available · Yellow Reserved (deposit received) · Red Sold (paid in full or on an approved plan).
   - Only **Finance & Member Records** (Thandile, Sisanda, Nokuthula) and the **Administrator** can change plot size, price or availability; Operations / Site Managers and everyone else can read it. Ask Finance & Member Records before promising a status change.
   - **Nobody can move a plot on the map.** The positions are transcribed from the official survey layout plan and are not an editable field anywhere in the workstation. If a plot is in the wrong place, report it to the Administrator, who will have it corrected against the plan — do not promise a buyer a different position.
   - Erf numbers follow the official survey layout plan, including subdivided erven (1A, 145A/145B, 165A, 186A, 203A). Always quote the erf number, not a row/column.
5. Promotional rules: R75,000 requires **full payment** before 30 Nov 2026; after that R90,000 with 6/12/24-month plans.

**Exercise:** convert a seeded inquiry into a member and reserve their plot.

## Session 3: Finance (45 min — Finance & Member Records, Finance Admin, Administrator)

**Goal:** record money accurately, keep member balances correct, and keep the formal books SARS-ready.

1. Recording a member payment (Members → member → Record Payment) automatically:
   - creates the Payment,
   - posts a matching Income entry,
   - splits it across the active budget jars by their current percentages,
   - notifies the team.
   Never create a duplicate manual Income row for the same money.
2. Reference format `Plot Number – Buyer Name` (Terms and Conditions of Sale clause 6.4) — reconcile weekly against the bank statement.
3. **Budget jars** (Finance → Budget, Finance Admin): each jar shows its %, allocated, spent and available. Percentages must total 100% and apply to *future* payments only. A jar with a balance cannot be deleted — move the money out with **Transfer** first. **Jars start at R0**: money is only allocated as payments come in, so fund them from the historical balance with a transfer before the first expense. The seeded percentages are placeholders (amber) until the Trust sets its real split.
4. Expenses (Finance Admin): pick the correct category **and** the jar to charge. If the jar cannot cover it you get **"Insufficient funds in this category."** — transfer funds in or charge a different jar; never force it.
5. **Period locking** (Finance → Periods & Audit, Finance Admin): **Close Period** permanently locks a month or year (password-confirmed). After that nobody — not even an Administrator — can edit or delete a transaction in it. The only fix is a balanced **Adjustment** posted into an open period. Close a month only once it is reconciled. **Verify chain** re-checks the hash-chained audit log for tampering.
6. **Reports** (Finance → Reports): Trial Balance, General Ledger, Income Statement, Balance Sheet and Cash Flow, plus an Accountant Export (single journal-line CSV for Sage/Xero/QuickBooks). Each is CSV-downloadable and print-to-PDF. **Opening balances** are keyed here once, from the Trust's real books — the sheet must balance.
7. **Distributions & IT3(t)** (Finance → Distributions, Finance Admin): record money paid *out* to a beneficiary (income distribution or capital return) with their ID number. The **IT3(t)** tab summarises a South African tax year (1 March – end February) per beneficiary for SARS — print or export it, and confirm figures with the accountant before submitting. The register is empty until a real payout exists, which is correct.
8. **Two signatures on the Trust's money** (Finance → Approvals): no one person changes the books alone. Editing or deleting a **payment**, deleting an **income row**, adding or deleting an **expense**, renaming or deleting a **budget jar**, changing the jar **percentages** or **transferring** between jars, posting an **adjustment**, recording a **distribution** or keying **opening balances** goes through a maker-checker gate:
   - **If you are a designated Financial Approver**, you are asked for your own password and the change is written immediately, under your name.
   - **If you are not**, nothing is written. The screen says **"Change submitted for approval."** and the request appears under **Finance → Approvals** for an approver to accept or decline. Tick **Include decided requests** to see what became of yours.
   - An approver **cannot decide a request they lodged themselves** — four eyes means four eyes.
   - Both outcomes are password-confirmed and may carry a note for the record. A decline closes the request and leaves the books as they are.
   - If the record changed after you lodged the request, approving it is refused with **"has since changed"** — raise the change again against what is on record now. If the books themselves refuse it (a period has since closed, a jar has since run dry) the request stays pending so the cause can be fixed; nothing was written.
   - **Not** queued: capturing a **new** payment or a **new** income row (that is ordinary member-facing work), creating an empty jar, payroll, and closing a period.
   - Approvers are designated by the **Main Administrator** in Settings → Users → **Financial Approver**. The Main Administrator is always an approver.
9. Payroll: gross less PAYE/UIF/SDL = net; generate payslips before month-end. Payroll sits outside the maker-checker gate.

**Exercise:** record a R7,500 instalment, watch it split across the jars on the Budget tab, then find it in the Trial Balance and the cash-flow chart. Then correct that payment's reference and watch it queue under **Finance → Approvals** rather than landing.

## Session 4: Compliance & Departments (45 min — Administrator; others attend to understand the record)

Only the Administrator can change department records and follow-up dates; every other role reads them. Operations / Site Managers can open this module — you are the ones meeting officials on site — but you cannot add to the log, so report any interaction with a government department to the Administrator the same day and it will be captured.

**Goal:** keep the approvals record complete and current.

1. Every department contact (BCMM, DALRRD, Sanitation, Waterworks, IEM, City Health, DWA, DEDEA, Roads, Engineering) has a status: Pending / In Progress / Approved / No Objection / Rejected.
2. **Log every interaction** the same day: date, method, summary, next steps, and set the follow-up date.
3. Overdue follow-ups show red — clear them before weekly meetings.
4. Documents module: upload submissions and responses to the Department folder with tags; set role visibility when sensitive.
5. These department records are **confidential — staff-only**. They no longer appear on the public website; the public Status page carries only the project timeline and public announcements. Treat contact officials, direct numbers and internal notes as sensitive.

**Exercise:** log a mock call with the Waterworks Division and set a follow-up two weeks out.

## Session 5: Members & Communication (30 min — all roles; Operations / Site Managers for steps 2 and 7–9 only, since their member access stops at the contact list)

1. Member records are legal records: capture ID numbers, beneficiaries and addresses exactly as on documents.
2. **Operations / Site Managers: your Members tab is a contact list.** You see the client name, cell number, email address and plot number, and that is all the system sends to your browser — the ID number, address, beneficiaries, price, payments and balance are not fetched for your role at all, so they cannot be copied, screenshotted from a developer tool or forwarded. There is no Export CSV, no Archived tab and no Add/Edit/Archive/Delete button, and opening a member shows the same four fields. Use it to reach the person standing on the erf you are working on; for anything about money, ask Finance & Member Records or the Administrator.
3. Member portal support: public self-registration has been removed — **staff create every member account** from the Workstation (`Members → + Add Member`). Members must be logged in to see anything; payments, balances and documents never appear publicly or to another member. When someone calls about a balance, read it from their member page — never quote from memory.
4. When you create a member, verify their identity against their documents first and capture the erf allocation. Until Finance records payments, the member's portal shows the full erf price as outstanding.
5. Issuing a member's portal login (setting their password) is a separate step handled by the administrator. Never share a password by email or SMS as the only step; verify who you are speaking to first.
6. Uploaded files are stored outside the web root and are only served through authenticated download routes; a member can fetch their own files, staff with member/document view rights can fetch any. Never email a document link as a way of sharing it.
7. Internal messages for one-to-one; announcements for team-wide news. The **Recipient** field is a list of **checkboxes**: tick everybody the message should reach, and the line above the list counts how many you have picked. **- Select All Staff -** at the top ticks or clears the whole office in one action. Picking several people is still not a group conversation — one send writes **one private thread per recipient**, each person gets it from you alone, and a **Reply** pre-fills that one sender and reaches nobody else who got the same words. The list is checked on the server: if it holds one account you may not address, the whole send is refused and nothing goes out to anybody. Only the Main Administrator sees the software owner in that list, and only the Main Administrator can message them.
8. Templates (Communication tab) standardize payment reminders and follow-ups.
9. The **Terms and Conditions of Sale** (`/terms`) are public and binding on every buyer — know where clause 6 (payment and the non-payment ladder), clause 7 (Right of Use Certificate and transfer fee) and clause 9 (Community Constitution) sit, because most member calls start there.
10. **Practise on the demonstration account, never on a real member.** The Main Administrator creates one from `Members → Demo member`: Mheza Demo (`mheza@demo.com`, temporary password `demo2026`), erf DEMO-001, a R25,000 payment, a beneficiary and a sample Certificate of Land Use. Signing in with it lands on **Choose your own password** first — that is the flow to show anybody being issued portal access. None of it reaches the books: the payment is never posted to the ledger, the jars or any report, and the erf is kept off the Plots list and the layout map. The same panel removes the account again.

## Session 6: Security & Governance (30 min — all roles)

- Never share credentials; Administrators issue and reset accounts.
- Role changes are made by the Administrator (Bongani Sifiniza) and recorded in the meeting minutes.
- **Changes to the Trust's money need two signatures.** A designated **Financial Approver** confirms a change under their own password; everybody else can only lodge it, and it lands when an approver accepts it (Session 3, step 8). Nobody may approve their own request. Approvers are designated by the **Main Administrator** in Settings → Users → **Financial Approver** — a privilege kept out of ordinary user management precisely because whoever can hand it out could appoint themselves the second pair of eyes. Revoking the flag takes effect immediately and is written to the audit log.
- Suspicious activity: check the audit log (Settings → Audit — every role except Operations / Site Manager, which has no audit access) and report to the Administrator. The audit log records **what changed**; the **Security Center** records **who tried to get in**.
- The **Security Center** is visible to the Main Administrator and the software owner only — no other role, not even another administrator, sees the tab. It records failed sign-ins (escalating to a HIGH alert after 5 failed attempts from one address in 15 minutes), attempts to open a page or API route the user's role forbids, attempts by one member to open another member's documents or tickets, and changes to payment or beneficiary records with the old and new values side by side. Red is an alert, orange is something to review, green is ordinary noise kept on record.
- **A security event cannot be edited or deleted by anybody, including the Main Administrator.** It is evidence. The only way to remove a row is to remove it in the database as the Trust owner, which is itself a decision to be explained rather than made quietly.
- Sessions expire after 12 hours; the workstation is for Trust devices/networks where possible.
- Backups: database file + `storage/uploads` directory are backed up per the deployment schedule.
- Member personal and financial data is never exposed on the public website: the public plot pages carry erf number, size, price and availability only.
- **There is no CSV export of members or payments anywhere in the workstation**, and every member list is capped at 50 records per screen. This is deliberate: a bulk download is the easiest thing for an intruder to carry out of the building, so the workstation does not offer one. Member lists page with Prev / Next under the table. The Finance → Reports and Finance → Distributions exports remain, because those are period-scoped accounting reports carrying no member rows. If a full extract of the roster is genuinely needed, the Trust owner takes it directly from the database provider — not through the app.

## Session 7: Site Reports (15 min — Operations / Site Managers, Administrator)

**Goal:** keep a permanent written record of the work done on the ground.

1. **Site Reports** is in the sidebar for Operations / Site Managers and Administrators only. The finance roles do not see it — site work is not their module.
2. Log each piece of work as you finish it: the **date the work was done** (you may write up a week's work on a Friday, so this is not necessarily today), a short **summary** the Administrator can read at a glance (*"Cleared trees on Road A"*, *"Fixed boundary fence"*), **notes** for the detail (what, where on the site, who did it, what is still outstanding), and a **photo** if you have one.
3. The photo is optional and uploads from your phone straight into the Trust's storage — there is a progress bar, and a report is still worth logging with no picture attached.
4. **You see only your own reports. The Administrator sees everyone's.**
5. **A report cannot be edited or deleted — by anybody, including the Administrator.** It is the Trust's record of work that already happened, so if you make a mistake, log a follow-up report that corrects it. Write the summary as though it will be read in two years by someone who was not there.
6. Site Reports is not a request channel. If you need a decision, a purchase or a plot status changed, that goes to the Administrator directly — logging a report does not notify anyone.

**Exercise:** log one real piece of work from this week, with a photo, then find it in the feed and confirm you cannot edit it.

## Quick-reference card

| I want to… | Go to |
|---|---|
| See today's new inquiries | Dashboard → Notifications, or Inquiries (status NEW) |
| Mark an inquiry Contacted | Inquiries → status dropdown *(Administrator, Finance & Member Records, Operations / Site Manager)* |
| Find a member's cell number or email | Members → search by name, email, phone or plot *(every role — Operations / Site Manager sees contact details and plot number only)* |
| Record a payment | Members → member → Record Payment *(Administrator, Finance Admin, Finance & Member Records)* |
| Correct or delete a payment | Members → member → payment row *(approver: password, applied now; anybody else: queued for approval)* |
| See changes waiting on you | Finance → Approvals *(designated Financial Approvers — you cannot decide a request you lodged)* |
| Track a change you asked for | Finance → Approvals → tick **Include decided requests** |
| Reserve a plot | Plots → click plot → Mark Reserved *(Administrator, Finance & Member Records)* |
| Check BCMM status | Departments → BCMM card |
| Post team news | Communication → Announcements *(every office role — Administrator, Finance Admin, Finance & Member Records, Operations / Site Manager)* |
| Message several people at once | Communication → Compose → tick each recipient, or **- Select All Staff -** for the whole office *(every office role)* — one send still writes a private thread per person, and replies come back to you alone |
| Message the software owner | Communication → Compose *(Main Administrator only — the account is not in anybody else's recipient list)* |
| Assign work | Tasks → Add Task *(Administrator, Finance & Member Records)* |
| Answer a member's ticket | Support Inbox → open the ticket → Reply *(your own routed tickets)* |
| Log work done on the site | Site Reports → Log work done *(Operations / Site Manager)* |
| Read the site work log | Site Reports *(Administrator — everyone's reports)* |
| Find a document | Not in the workstation yet — the Trust-level document library is disabled while storage is provisioned; member contracts live on the member's page *(not Operations / Site Manager)* |
| See who tried to get in | Security Center *(Main Administrator and software owner only)* |
| Download every member as a file | Not possible in the workstation, by design — the Trust owner takes the extract straight from the database provider |
| Add a staff user | Settings → Users (Admin only) |
| Designate a Financial Approver | Settings → Users → **Financial Approver** checkbox *(Main Administrator only — the column is not shown to anybody else)* |
