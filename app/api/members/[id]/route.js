import { prisma } from "@/lib/prisma";
import { guard, audit, verifyConfirmToken } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { memberTotals, plotEntitlement } from "@/lib/member-totals";
import { ensureMemberRecordColumns } from "@/lib/provision";
import { MEMBER_CONTACT_SELECT, seesMemberFinancials } from "@/lib/popia";
import { isRefundProofUrl, REFUND_PAID_BY_OPTIONS } from "@/lib/member-refund-proofs";
import { logSensitiveDataChange } from "@/lib/security-events";
import { clientIp } from "@/lib/rate-limit";

export async function GET(req, { params }) {
  const { user, error } = await guard("members:view", { pathname: "/api/members/[id]", method: "GET" });
  if (error) return error;
  const { id } = await params;
  const memberId = Number(id);

  // POPIA. Same projection as the list: a role that cannot see financials gets the
  // contact details and the erf number, and the query behind it never asks for the
  // rest — no ID number, no address, no beneficiaries, no prices, no payments, no
  // balances, no entitlement walk.
  if (!seesMemberFinancials(user)) {
    const contact = await prisma.member.findUnique({
      where: { id: memberId },
      select: MEMBER_CONTACT_SELECT,
    });
    if (!contact) return bad("Member not found", 404);
    return ok(contact);
  }

  // The client selects Member.purchaseDate and Plot.purchasedAt, so on a cold start
  // the columns have to exist before this query rather than merely having been asked for.
  await ensureMemberRecordColumns();
  const member = await prisma.member.findUnique({
    where: { id: memberId },
    include: { plots: { include: { project: true } }, payments: { orderBy: { date: "desc" } } },
  });
  if (!member) return bad("Member not found", 404);
  // The refund proof is a permanent public Blob link, so it never reaches the browser:
  // the detail view learns only whether one exists and downloads it through the
  // /api/members/:id/refund-proof proxy. dateOfWithdrawal and refundPaidBy are plain
  // values and stay in the payload.
  const { password, refundProofUrl, ...safe } = member;
  const { price, totalPaid, outstandingBalance } = memberTotals(member);
  // Computed here rather than in the browser so the member profile and the member's
  // own portal are working from the same walk of the same numbers.
  const entitlement = plotEntitlement(member);
  // Staff need to know whether a member can sign in yet, but the hash itself never
  // leaves the server.
  return ok({ ...safe, price, totalPaid, outstandingBalance, entitlement, hasPortalPassword: Boolean(password), hasRefundProof: Boolean(refundProofUrl) });
}

export async function PUT(req, { params }) {
  const { user, error } = await guard("members:manage", { pathname: "/api/members/[id]", method: "PUT" });
  if (error) return error;
  const { id } = await params;
  const b = await req.json();
  const allowed = ["fullName", "idNumber", "dateOfBirth", "gender", "maritalStatus", "nationality", "physicalAddress", "postalAddress", "phone", "email", "purchasePrice", "paymentPlan", "notes", "isActive", "isArchived"];
  const data = {};
  for (const k of allowed) if (k in b) data[k] = b[k];
  if ("isArchived" in b) data.isArchived = Boolean(b.isArchived);
  if ("beneficiaries" in b) data.beneficiaries = typeof b.beneficiaries === "string" ? b.beneficiaries : JSON.stringify(b.beneficiaries);
  // An empty field means "no override, fall back to the sum of the plot prices" —
  // not R0, which would wipe the member's balance from every screen.
  if ("purchasePrice" in b) {
    const raw = b.purchasePrice;
    if (raw === "" || raw == null) data.purchasePrice = null;
    else {
      const n = Number(raw);
      if (Number.isNaN(n) || n < 0) return bad("Purchase price must be zero or more.");
      data.purchasePrice = n;
    }
  }
  // Handled separately from `allowed`: it arrives as "YYYY-MM-DD" from a date
  // input and has to become a Date, or null when the contract date is unknown.
  if ("purchaseDate" in b) {
    if (!b.purchaseDate) data.purchaseDate = null;
    else {
      const d = new Date(b.purchaseDate);
      if (Number.isNaN(d.getTime())) return bad("Date of purchase is not a valid date.");
      data.purchaseDate = d;
    }
  }
  // Withdrawal/refund corrections, for an archived member whose details were captured
  // wrong. Same date coercion as purchaseDate; "paid by" stays one of the two entities.
  if ("dateOfWithdrawal" in b) {
    if (!b.dateOfWithdrawal) data.dateOfWithdrawal = null;
    else {
      const d = new Date(b.dateOfWithdrawal);
      if (Number.isNaN(d.getTime())) return bad("Date of withdrawal is not a valid date.");
      data.dateOfWithdrawal = d;
    }
  }
  if ("refundPaidBy" in b) {
    if (!b.refundPaidBy) data.refundPaidBy = null;
    else if (!REFUND_PAID_BY_OPTIONS.includes(b.refundPaidBy)) return bad("Choose which entity paid the refund.");
    else data.refundPaidBy = b.refundPaidBy;
  }
  // Attaching the uploaded proof of payment. This is the second half of the create flow:
  // the browser has already put the file in Blob under a presigned, password-confirmed
  // token, and now persists the URL it got back. Re-checked here so the confirmation
  // cannot be skipped on the client, and the URL must point inside *this* member's own
  // refund-proof folder — a value from anywhere else is refused rather than stored.
  if ("refundProofUrl" in b) {
    if (!(await verifyConfirmToken(b.confirmToken))) {
      return bad("Password confirmation required or expired. Please try again.", 401);
    }
    const url = b.refundProofUrl;
    if (!url || !isRefundProofUrl(url, Number(id))) {
      return bad("That file location is not a valid proof-of-payment URL for this member.");
    }
    data.refundProofUrl = url;
  }
  await ensureMemberRecordColumns();
  // Who inherits a plot, and how much the Trust believes it is owed, are the two
  // fields on this route worth capturing before-and-after for. Read before the
  // update because the update is what overwrites them.
  const sensitive = ["beneficiaries", "purchasePrice"].filter((k) => k in data);
  const before = sensitive.length
    ? await prisma.member.findUnique({
        where: { id: Number(id) },
        select: Object.fromEntries(sensitive.map((k) => [k, true])),
      })
    : null;
  try {
    const member = await prisma.member.update({ where: { id: Number(id) }, data });
    const action = "refundProofUrl" in data
      ? "MEMBER_REFUND_PROOF_ATTACHED"
      : "isArchived" in data
        ? (data.isArchived ? "MEMBER_ARCHIVED" : "MEMBER_RESTORED")
        : "MEMBER_UPDATED";
    await audit(user, action, "Member", member.id, member.fullName);
    if (before) {
      await logSensitiveDataChange({
        user,
        action: "MEMBER_SENSITIVE_CHANGE",
        entity: "Member",
        entityId: member.id,
        oldValue: before,
        newValue: Object.fromEntries(sensitive.map((k) => [k, member[k]])),
        ipAddress: clientIp(req),
      });
    }
    const { password: _password, refundProofUrl, ...safe } = member;
    return ok({ ...safe, hasRefundProof: Boolean(refundProofUrl) });
  } catch (e) {
    return bad(e.message);
  }
}

export async function DELETE(req, { params }) {
  const { user, error } = await guard("members:manage", { pathname: "/api/members/[id]", method: "DELETE" });
  if (error) return error;
  const { id } = await params;
  const memberId = Number(id);
  await prisma.plot.updateMany({ where: { memberId }, data: { memberId: null, status: "AVAILABLE" } });
  await prisma.payment.deleteMany({ where: { memberId } });
  await prisma.memberDocument.deleteMany({ where: { memberId } });
  await prisma.member.delete({ where: { id: memberId } });
  await audit(user, "MEMBER_DELETED", "Member", memberId);
  return ok({ ok: true });
}
