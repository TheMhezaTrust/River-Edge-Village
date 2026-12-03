import { prisma } from "./prisma.js";

// Additive tables are created on first use so a feature works in any
// environment without a manual `prisma db push` (mirrors the existing
// SiteContent / TermsAcceptance / GalleryImage pattern). The DDL matches
// Prisma's PostgreSQL mapping for the model in prisma/schema.prisma, and the
// promise is cached per server instance so the statements run at most once.

const SECURITY_QUESTION_DDL = [
  `CREATE TABLE IF NOT EXISTS "SecurityQuestion" (
    "id" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "question1" TEXT NOT NULL,
    "answer1Hash" TEXT NOT NULL,
    "question2" TEXT NOT NULL,
    "answer2Hash" TEXT NOT NULL,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SecurityQuestion_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "SecurityQuestion_userId_key" ON "SecurityQuestion"("userId")`,
];

const PAGE_VIEW_DDL = [
  `CREATE TABLE IF NOT EXISTS "PageView" (
    "id" SERIAL NOT NULL,
    "path" TEXT NOT NULL,
    "ipHash" TEXT NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PageView_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "PageView_timestamp_idx" ON "PageView"("timestamp")`,
  `CREATE INDEX IF NOT EXISTS "PageView_path_idx" ON "PageView"("path")`,
  // Added later than the table it belongs to, so it has to be idempotent on its own:
  // every existing database already has PageView and CREATE TABLE IF NOT EXISTS will
  // skip straight past the constraint list inside it.
  `CREATE INDEX IF NOT EXISTS "PageView_ipHash_idx" ON "PageView"("ipHash")`,
];

// The foreign keys are declared inline rather than with separate ALTER TABLE
// statements so the whole thing stays idempotent: once the table exists,
// CREATE TABLE IF NOT EXISTS skips the constraints too. Names and referential
// actions match what `prisma migrate diff` generates for the model.
const INQUIRY_REPLY_DDL = [
  `CREATE TABLE IF NOT EXISTS "InquiryReply" (
    "id" SERIAL NOT NULL,
    "inquiryId" INTEGER NOT NULL,
    "toEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SENT',
    "providerId" TEXT,
    "error" TEXT,
    "sentById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InquiryReply_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InquiryReply_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "Inquiry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "InquiryReply_sentById_fkey" FOREIGN KEY ("sentById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "InquiryReply_inquiryId_idx" ON "InquiryReply"("inquiryId")`,
];

// Multi-assignee + response-SLA tracking for inquiries. Two additive columns on the
// existing Inquiry table, a new join table, and a one-time backfill that copies each
// inquiry's legacy single assignee into the join table so nobody loses the leads they
// were already working. Everything is idempotent: ADD COLUMN / CREATE TABLE IF NOT
// EXISTS skip what is already there, and the backfill uses ON CONFLICT DO NOTHING
// against the (inquiryId,userId) unique index, so re-running it on a warm database —
// or after an assignee was deliberately removed — never resurrects or duplicates a
// row. The legacy assignedTo column is left in place, never dropped.
const INQUIRY_SLA_DDL = [
  `ALTER TABLE "Inquiry" ADD COLUMN IF NOT EXISTS "markedContactedAt" TIMESTAMP(3)`,
  `ALTER TABLE "Inquiry" ADD COLUMN IF NOT EXISTS "slaAlertSent" BOOLEAN NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS "InquiryAssignee" (
    "id" SERIAL NOT NULL,
    "inquiryId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InquiryAssignee_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InquiryAssignee_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "Inquiry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "InquiryAssignee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "InquiryAssignee_inquiryId_userId_key" ON "InquiryAssignee"("inquiryId", "userId")`,
  `CREATE INDEX IF NOT EXISTS "InquiryAssignee_userId_idx" ON "InquiryAssignee"("userId")`,
  `CREATE INDEX IF NOT EXISTS "Inquiry_createdAt_idx" ON "Inquiry"("createdAt")`,
  `INSERT INTO "InquiryAssignee" ("inquiryId", "userId")
     SELECT "id", "assignedTo" FROM "Inquiry"
     WHERE "assignedTo" IS NOT NULL
     ON CONFLICT DO NOTHING`,
  // Communication log + follow-up tracking. nextFollowUpDate/followUpAlertSent live
  // on Inquiry (mirrored from the newest log) so the Follow-ups Due view and the
  // escalation cron filter on one column; InquiryLog is the append-only history.
  `ALTER TABLE "Inquiry" ADD COLUMN IF NOT EXISTS "nextFollowUpDate" TIMESTAMP(3)`,
  `ALTER TABLE "Inquiry" ADD COLUMN IF NOT EXISTS "followUpAlertSent" BOOLEAN NOT NULL DEFAULT false`,
  `CREATE INDEX IF NOT EXISTS "Inquiry_nextFollowUpDate_idx" ON "Inquiry"("nextFollowUpDate")`,
  `CREATE TABLE IF NOT EXISTS "InquiryLog" (
    "id" SERIAL NOT NULL,
    "inquiryId" INTEGER NOT NULL,
    "userId" INTEGER,
    "authorName" TEXT NOT NULL,
    "notes" TEXT NOT NULL,
    "followUpRequired" BOOLEAN NOT NULL DEFAULT false,
    "nextFollowUpDate" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InquiryLog_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InquiryLog_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "Inquiry"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "InquiryLog_inquiryId_idx" ON "InquiryLog"("inquiryId")`,
  `CREATE INDEX IF NOT EXISTS "InquiryLog_nextFollowUpDate_idx" ON "InquiryLog"("nextFollowUpDate")`,
];

// Portal access needs two columns on the Member table that already exists in
// production, plus two new tables. CREATE TABLE IF NOT EXISTS cannot add
// columns, so those use ADD COLUMN IF NOT EXISTS — also idempotent.
const MEMBER_ACCESS_DDL = [
  `ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "mustChangePassword" BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "lastLoginAt" TIMESTAMP(3)`,
  `CREATE TABLE IF NOT EXISTS "MemberToken" (
    "id" TEXT NOT NULL,
    "memberId" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT 'ACTIVATE',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MemberToken_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MemberToken_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MemberToken_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "MemberToken_tokenHash_key" ON "MemberToken"("tokenHash")`,
  `CREATE INDEX IF NOT EXISTS "MemberToken_memberId_idx" ON "MemberToken"("memberId")`,
  `CREATE TABLE IF NOT EXISTS "MemberChangeRequest" (
    "id" SERIAL NOT NULL,
    "memberId" INTEGER NOT NULL,
    "field" TEXT NOT NULL,
    "currentValue" TEXT,
    "proposedValue" TEXT NOT NULL,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MemberChangeRequest_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MemberChangeRequest_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MemberChangeRequest_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "MemberChangeRequest_memberId_idx" ON "MemberChangeRequest"("memberId")`,
  `CREATE INDEX IF NOT EXISTS "MemberChangeRequest_status_idx" ON "MemberChangeRequest"("status")`,
];

// The Right of Use status shown to a member turns on whether the Trust has
// issued the Certificate of Land Use for that erf, which is a fact about the
// plot rather than about its payment balance — so it needs its own column.
const PLOT_CERTIFICATE_DDL = [
  `ALTER TABLE "Plot" ADD COLUMN IF NOT EXISTS "certificateIssuedAt" TIMESTAMP(3)`,
];

// Correcting a member's record against their signed contract needs a purchase
// date on both the member and each plot (a member's erven were often bought at
// different times), plus a link from the income row a payment generates back to
// that payment — without it, editing or deleting a captured payment would leave
// the cashflow report disagreeing with the member's statement. The archive flag
// rides along here because this is the one Member-column DDL that every member
// read path already awaits, so a cold start provisions it before any query that
// now selects it.
const MEMBER_RECORD_DDL = [
  `ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "purchaseDate" TIMESTAMP(3)`,
  `ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "isArchived" BOOLEAN NOT NULL DEFAULT false`,
  `ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "photoUrl" TEXT`,
  `ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "nationality" TEXT`,
  // Withdrawal/refund record for members who left and were paid back. These ride along
  // here because every member read path already awaits this DDL, so a cold start
  // provisions them before any query selects them.
  `ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "dateOfWithdrawal" TIMESTAMP(3)`,
  `ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "refundPaidBy" TEXT`,
  `ALTER TABLE "Member" ADD COLUMN IF NOT EXISTS "refundProofUrl" TEXT`,
  `ALTER TABLE "Plot" ADD COLUMN IF NOT EXISTS "purchasedAt" TIMESTAMP(3)`,
  `ALTER TABLE "Income" ADD COLUMN IF NOT EXISTS "paymentId" INTEGER`,
  // Which legal entity received/paid each operational row, so the Cash Flow and the
  // formal statements can be filtered per entity. Rides here because every income and
  // expense read path already awaits this DDL.
  `ALTER TABLE "Income" ADD COLUMN IF NOT EXISTS "receivedBy" TEXT`,
  `ALTER TABLE "Expense" ADD COLUMN IF NOT EXISTS "paidBy" TEXT`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "Income_paymentId_key" ON "Income"("paymentId")`,
  // ADD CONSTRAINT has no IF NOT EXISTS, so guard it against the catalog.
  `DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'Income_paymentId_fkey') THEN
      ALTER TABLE "Income" ADD CONSTRAINT "Income_paymentId_fkey"
        FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
  END $$`,
];

// A member's vault holds the signed paperwork the Trust issues them, with the file
// itself in Vercel Blob. The table has been in the schema since the start, but
// whether it exists in a given database cannot be checked from here, so the
// CREATE TABLE stays in front as idempotent insurance and the two new columns are
// added separately — they are what the client selects on every read of the table.
const MEMBER_DOCUMENT_DDL = [
  `CREATE TABLE IF NOT EXISTS "MemberDocument" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "memberId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MemberDocument_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "MemberDocument_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE RESTRICT ON UPDATE CASCADE
  )`,
  `ALTER TABLE "MemberDocument" ADD COLUMN IF NOT EXISTS "sizeKb" INTEGER`,
  `ALTER TABLE "MemberDocument" ADD COLUMN IF NOT EXISTS "uploadedById" INTEGER`,
  `CREATE INDEX IF NOT EXISTS "MemberDocument_memberId_idx" ON "MemberDocument"("memberId")`,
  `DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'MemberDocument_uploadedById_fkey') THEN
      ALTER TABLE "MemberDocument" ADD CONSTRAINT "MemberDocument_uploadedById_fkey"
        FOREIGN KEY ("uploadedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
  END $$`,
];

// The formal bookkeeping the Income/Expense operational rows post into: a chart of
// accounts, double-entry transactions with balanced journal lines, the budget "jars"
// each incoming payment is split across, period locking, opening balances and
// beneficiary distributions. Tables are created in FK-safe order — parents before the
// rows that reference them — because a fresh database starts with none of them.
const LEDGER_DDL = [
  `CREATE TABLE IF NOT EXISTS "Account" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Account_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Account_code_key" UNIQUE ("code")
  )`,
  `CREATE TABLE IF NOT EXISTS "Transaction" (
    "id" SERIAL NOT NULL,
    "txnNo" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "periodKey" TEXT NOT NULL,
    "sourceType" TEXT,
    "sourceId" INTEGER,
    "vatApplicable" BOOLEAN NOT NULL DEFAULT false,
    "vatRate" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "vatAmount" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "reversesId" INTEGER,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Transaction_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Transaction_txnNo_key" UNIQUE ("txnNo")
  )`,
  `CREATE INDEX IF NOT EXISTS "Transaction_periodKey_idx" ON "Transaction"("periodKey")`,
  `CREATE INDEX IF NOT EXISTS "Transaction_date_idx" ON "Transaction"("date")`,
  `CREATE INDEX IF NOT EXISTS "Transaction_type_idx" ON "Transaction"("type")`,
  // Which legal entity the entry moved cash for, carried from its source row so the
  // ledger-derived statements can be filtered per entity. Additive and nullable: an
  // entry with no single entity (opening balances, jar transfers) keeps null.
  `ALTER TABLE "Transaction" ADD COLUMN IF NOT EXISTS "entity" TEXT`,
  `CREATE TABLE IF NOT EXISTS "BudgetCategory" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "percentage" DOUBLE PRECISION NOT NULL,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BudgetCategory_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BudgetCategory_name_key" UNIQUE ("name")
  )`,
  `CREATE TABLE IF NOT EXISTS "JournalLine" (
    "id" SERIAL NOT NULL,
    "transactionId" INTEGER NOT NULL,
    "accountId" INTEGER NOT NULL,
    "debit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "credit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "memo" TEXT,
    "budgetCategoryId" INTEGER,
    CONSTRAINT "JournalLine_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "JournalLine_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "JournalLine_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "JournalLine_transactionId_idx" ON "JournalLine"("transactionId")`,
  `CREATE INDEX IF NOT EXISTS "JournalLine_accountId_idx" ON "JournalLine"("accountId")`,
  `CREATE TABLE IF NOT EXISTS "Allocation" (
    "id" SERIAL NOT NULL,
    "transactionId" INTEGER NOT NULL,
    "budgetCategoryId" INTEGER NOT NULL,
    "percentage" DOUBLE PRECISION NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Allocation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Allocation_budgetCategoryId_fkey" FOREIGN KEY ("budgetCategoryId") REFERENCES "BudgetCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Allocation_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "Allocation_transactionId_idx" ON "Allocation"("transactionId")`,
  `CREATE INDEX IF NOT EXISTS "Allocation_budgetCategoryId_idx" ON "Allocation"("budgetCategoryId")`,
  `CREATE TABLE IF NOT EXISTS "FinancialPeriod" (
    "id" SERIAL NOT NULL,
    "periodKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "closedById" INTEGER,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FinancialPeriod_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FinancialPeriod_periodKey_key" UNIQUE ("periodKey")
  )`,
  `CREATE TABLE IF NOT EXISTS "OpeningBalance" (
    "id" SERIAL NOT NULL,
    "accountId" INTEGER NOT NULL,
    "asAt" TIMESTAMP(3) NOT NULL,
    "debit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "credit" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "note" TEXT,
    "transactionId" INTEGER,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "OpeningBalance_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OpeningBalance_accountId_asAt_key" UNIQUE ("accountId","asAt"),
    CONSTRAINT "OpeningBalance_transactionId_key" UNIQUE ("transactionId"),
    CONSTRAINT "OpeningBalance_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS "Distribution" (
    "id" SERIAL NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "recipientName" TEXT NOT NULL,
    "recipientIdNumber" TEXT,
    "memberId" INTEGER,
    "amount" DOUBLE PRECISION NOT NULL,
    "nature" TEXT NOT NULL,
    "note" TEXT,
    "transactionId" INTEGER,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Distribution_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Distribution_transactionId_key" UNIQUE ("transactionId")
  )`,
  `CREATE INDEX IF NOT EXISTS "Distribution_date_idx" ON "Distribution"("date")`,
  // Which legal entity paid the beneficiary, so the register and the Cash Flow can be
  // filtered per entity. Additive and nullable for rows recorded before it existed.
  `ALTER TABLE "Distribution" ADD COLUMN IF NOT EXISTS "paidBy" TEXT`,
];

// The audit log gained the before/after columns an auditor reads directly, plus a
// tamper-evident hash chain. ALTER TABLE (not CREATE) because AuditLog already exists
// in every database; the columns are additive and default to null on existing rows.
const AUDIT_TRAIL_DDL = [
  `ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "oldValue" TEXT`,
  `ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "newValue" TEXT`,
  `ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "entryHash" TEXT`,
  `ALTER TABLE "AuditLog" ADD COLUMN IF NOT EXISTS "prevHash" TEXT`,
];

// The Ad Manager's own tables: the creatives the software owner sells and what
// each advertiser has paid. Deliberately not linked to Income/Transaction — this is
// the ad revenue tracker, not part of the Trust's formal books.
const AD_MANAGER_DDL = [
  `CREATE TABLE IF NOT EXISTS "Advertisement" (
    "id" SERIAL NOT NULL,
    "companyName" TEXT NOT NULL,
    "contactName" TEXT,
    "contactPhone" TEXT,
    "contactEmail" TEXT,
    "imageUrl" TEXT,
    "destinationUrl" TEXT,
    "displayDurationMs" INTEGER NOT NULL DEFAULT 3000,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "notes" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Advertisement_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "Advertisement_isActive_idx" ON "Advertisement"("isActive")`,
  `CREATE TABLE IF NOT EXISTS "AdPayment" (
    "id" SERIAL NOT NULL,
    "advertisementId" INTEGER NOT NULL,
    "amount" DOUBLE PRECISION NOT NULL,
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "method" TEXT NOT NULL DEFAULT 'EFT',
    "status" TEXT NOT NULL DEFAULT 'RECEIVED',
    "reference" TEXT,
    "note" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdPayment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AdPayment_advertisementId_fkey" FOREIGN KEY ("advertisementId") REFERENCES "Advertisement"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "AdPayment_advertisementId_idx" ON "AdPayment"("advertisementId")`,
  `CREATE INDEX IF NOT EXISTS "AdPayment_date_idx" ON "AdPayment"("date")`,
];

// The member support desk: a ticket per message a member sends from the portal, the
// thread of messages under it, and the staff it was routed to. Assignment is its own
// table because a ticket goes to two or three people at once, not one.
const SUPPORT_DESK_DDL = [
  `CREATE TABLE IF NOT EXISTS "SupportTicket" (
    "id" SERIAL NOT NULL,
    "memberId" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupportTicket_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupportTicket_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "SupportTicket_memberId_idx" ON "SupportTicket"("memberId")`,
  `CREATE INDEX IF NOT EXISTS "SupportTicket_status_idx" ON "SupportTicket"("status")`,
  `CREATE TABLE IF NOT EXISTS "SupportMessage" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "body" TEXT NOT NULL,
    "senderType" TEXT NOT NULL DEFAULT 'MEMBER',
    "senderId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupportMessage_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupportMessage_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SupportMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "SupportMessage_ticketId_idx" ON "SupportMessage"("ticketId")`,
  `CREATE TABLE IF NOT EXISTS "SupportTicketAssignee" (
    "id" SERIAL NOT NULL,
    "ticketId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SupportTicketAssignee_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SupportTicketAssignee_ticketId_fkey" FOREIGN KEY ("ticketId") REFERENCES "SupportTicket"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SupportTicketAssignee_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "SupportTicketAssignee_ticketId_userId_key" ON "SupportTicketAssignee"("ticketId", "userId")`,
  `CREATE INDEX IF NOT EXISTS "SupportTicketAssignee_userId_idx" ON "SupportTicketAssignee"("userId")`,
];

// Work logged from the ground by the Operations / Site Manager and read by the Main
// Administrator. createdById is SET NULL rather than CASCADE so a report outlives the
// staff account that wrote it — what was done on the site is the Trust's record, not
// the employee's. There is deliberately no updatedAt: reports are append-only.
const SITE_REPORT_DDL = [
  `CREATE TABLE IF NOT EXISTS "SiteReport" (
    "id" SERIAL NOT NULL,
    "workDate" TIMESTAMP(3) NOT NULL,
    "title" TEXT NOT NULL,
    "notes" TEXT,
    "photoUrl" TEXT,
    "photoName" TEXT,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SiteReport_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "SiteReport_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "SiteReport_createdById_idx" ON "SiteReport"("createdById")`,
  `CREATE INDEX IF NOT EXISTS "SiteReport_workDate_idx" ON "SiteReport"("workDate")`,
];

// Security monitoring. Append-only, and userId carries no foreign key: a row that
// reports on an account must still be readable after that account is deleted.
const SECURITY_EVENT_DDL = [
  `CREATE TABLE IF NOT EXISTS "SecurityEvent" (
    "id" SERIAL NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "eventType" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "userId" INTEGER,
    "ipAddress" TEXT,
    "details" JSONB NOT NULL DEFAULT '{}',
    CONSTRAINT "SecurityEvent_pkey" PRIMARY KEY ("id")
  )`,
  `CREATE INDEX IF NOT EXISTS "SecurityEvent_timestamp_idx" ON "SecurityEvent"("timestamp")`,
  `CREATE INDEX IF NOT EXISTS "SecurityEvent_severity_idx" ON "SecurityEvent"("severity")`,
  `CREATE INDEX IF NOT EXISTS "SecurityEvent_eventType_idx" ON "SecurityEvent"("eventType")`,
];

// Maker-checker for the books: the queue a non-approver's change waits in, plus the
// per-person designation that says who may empty it. The flag rides on User rather
// than in the role matrix because the two people who sign off the books are not the
// two people whose role label says "Finance".
const FINANCE_APPROVAL_DDL = [
  `ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "isFinancialApprover" BOOLEAN NOT NULL DEFAULT false`,
  `CREATE TABLE IF NOT EXISTS "PendingFinancialApproval" (
    "id" SERIAL NOT NULL,
    "target" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "entityId" TEXT,
    "summary" TEXT NOT NULL,
    "snapshot" TEXT,
    "payload" TEXT NOT NULL,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "requestedById" INTEGER NOT NULL,
    "decidedById" INTEGER,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PendingFinancialApproval_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PendingFinancialApproval_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PendingFinancialApproval_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "PendingFinancialApproval_status_idx" ON "PendingFinancialApproval"("status")`,
  `CREATE INDEX IF NOT EXISTS "PendingFinancialApproval_target_entityId_idx" ON "PendingFinancialApproval"("target", "entityId")`,
];

// Mapped geometry for the erven, the farm boundary and the plan features (roads,
// dams, open space). Geometry sits in its own table keyed by plotId rather than as
// new columns on Plot: the generated client selects every column of a model, so a
// Plot column would have to exist before every Plot read in the app (portal,
// members, reports, public project page). A separate table is read only by the
// routes that ask for it, so nothing else has to await this DDL. Polygons are WKT
// in EPSG:4326 TEXT columns, not PostGIS: Neon may not have the extension and the
// client has no native type for it. baseWkt keeps each derived shape exactly as it
// was imported, so every re-fit to locked GPS corners starts from the original
// rather than compounding on the last fit. GeoFit records each re-fit. geomSource records how good the shape is
// (DERIVED < GPS < SURVEYED); the importer never replaces a better source with a
// weaker one. x and y on Plot stay exactly as they are: the legacy map needs them.
const GEOSPATIAL_DDL = [
  `CREATE TABLE IF NOT EXISTS "PlotGeometry" (
    "id" SERIAL NOT NULL,
    "plotId" INTEGER NOT NULL,
    "boundaryWkt" TEXT NOT NULL,
    "baseWkt" TEXT,
    "centroidLat" DOUBLE PRECISION NOT NULL,
    "centroidLng" DOUBLE PRECISION NOT NULL,
    "areaSqmMapped" DOUBLE PRECISION NOT NULL,
    "areaSqmSurveyed" DOUBLE PRECISION,
    "geomSource" TEXT NOT NULL DEFAULT 'DERIVED',
    "geomNote" TEXT,
    "geomVerifiedAt" TIMESTAMP(3),
    "importBatch" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlotGeometry_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PlotGeometry_plotId_fkey" FOREIGN KEY ("plotId") REFERENCES "Plot"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PlotGeometry_plotId_key" ON "PlotGeometry"("plotId")`,
  `CREATE TABLE IF NOT EXISTS "FarmBoundary" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "wkt" TEXT NOT NULL,
    "baseWkt" TEXT,
    "areaHa" DOUBLE PRECISION,
    "crs" TEXT NOT NULL DEFAULT 'EPSG:4326',
    "source" TEXT NOT NULL,
    "geomSource" TEXT NOT NULL DEFAULT 'DERIVED',
    "importBatch" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FarmBoundary_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "FarmBoundary_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "FarmBoundary_projectId_idx" ON "FarmBoundary"("projectId")`,
  `CREATE TABLE IF NOT EXISTS "PlanFeature" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "label" TEXT,
    "wkt" TEXT NOT NULL,
    "baseWkt" TEXT,
    "widthM" DOUBLE PRECISION,
    "geomSource" TEXT NOT NULL DEFAULT 'DERIVED',
    "importBatch" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlanFeature_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PlanFeature_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "PlanFeature_projectId_idx" ON "PlanFeature"("projectId")`,
  `CREATE TABLE IF NOT EXISTS "GeoFit" (
    "id" SERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "params" TEXT NOT NULL,
    "plotsUsed" INTEGER NOT NULL,
    "pairs" INTEGER NOT NULL,
    "rmsM" DOUBLE PRECISION NOT NULL,
    "maxShiftM" DOUBLE PRECISION NOT NULL,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GeoFit_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "GeoFit_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "GeoFit_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS "GeoFit_projectId_idx" ON "GeoFit"("projectId")`,
];

// What a member tells the Trust about their own erf: the house they plan (enough
// for the 3D massing), any GPS corner readings they took, and a note. A member
// fills it in once; submitting locks it. Only staff with plots:manage can unlock
// it for one more round of changes. Corner coordinates lock separately and for
// good: once staff lock them (coordsLockedAt), the plot's GPS shape is part of the
// map fit and only staff can revise it — unlocking the details never reopens them, and every lock, unlock and staff edit is
// audited, because these details feed the record of what was built where.
// modelUrl is staff-only: a link to a full 3D model or render prepared for them.
const PLOT_OWNER_DETAIL_DDL = [
  `CREATE TABLE IF NOT EXISTS "PlotOwnerDetail" (
    "id" SERIAL NOT NULL,
    "plotId" INTEGER NOT NULL,
    "memberId" INTEGER NOT NULL,
    "building" TEXT,
    "corners" TEXT,
    "notes" TEXT,
    "modelUrl" TEXT,
    "coordsLockedAt" TIMESTAMP(3),
    "coordsLockedById" INTEGER,
    "submittedAt" TIMESTAMP(3),
    "lockedAt" TIMESTAMP(3),
    "unlockedAt" TIMESTAMP(3),
    "unlockedById" INTEGER,
    "unlockNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PlotOwnerDetail_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PlotOwnerDetail_plotId_fkey" FOREIGN KEY ("plotId") REFERENCES "Plot"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PlotOwnerDetail_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "Member"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "PlotOwnerDetail_unlockedById_fkey" FOREIGN KEY ("unlockedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "PlotOwnerDetail_coordsLockedById_fkey" FOREIGN KEY ("coordsLockedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS "PlotOwnerDetail_plotId_key" ON "PlotOwnerDetail"("plotId")`,
  `CREATE INDEX IF NOT EXISTS "PlotOwnerDetail_memberId_idx" ON "PlotOwnerDetail"("memberId")`,
];

function cached(ddl) {
  let pending = null;
  return () => {
    if (!pending) {
      pending = (async () => {
        for (const sql of ddl) await prisma.$executeRawUnsafe(sql);
      })().catch((e) => {
        pending = null;
        throw e;
      });
    }
    return pending;
  };
}

export const ensureSecurityQuestionTable = cached(SECURITY_QUESTION_DDL);
export const ensurePageViewTable = cached(PAGE_VIEW_DDL);
export const ensureInquiryReplyTable = cached(INQUIRY_REPLY_DDL);
export const ensureInquirySla = cached(INQUIRY_SLA_DDL);
export const ensureMemberAccessTables = cached(MEMBER_ACCESS_DDL);
export const ensurePlotCertificateColumn = cached(PLOT_CERTIFICATE_DDL);
export const ensureMemberRecordColumns = cached(MEMBER_RECORD_DDL);
export const ensureMemberDocumentColumns = cached(MEMBER_DOCUMENT_DDL);
export const ensureLedgerTables = cached(LEDGER_DDL);
export const ensureAuditTrailColumns = cached(AUDIT_TRAIL_DDL);
export const ensureAdManagerTables = cached(AD_MANAGER_DDL);
export const ensureSupportDeskTables = cached(SUPPORT_DESK_DDL);
export const ensureSiteReportTable = cached(SITE_REPORT_DDL);
export const ensureSecurityEventTable = cached(SECURITY_EVENT_DDL);
export const ensureFinanceApprovalTable = cached(FINANCE_APPROVAL_DDL);
export const ensureGeospatialTables = cached(GEOSPATIAL_DDL);
export const ensurePlotOwnerDetailTable = cached(PLOT_OWNER_DETAIL_DDL);
