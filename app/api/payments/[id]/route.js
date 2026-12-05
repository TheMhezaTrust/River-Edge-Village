import { prisma } from "@/lib/prisma";
import { guardAny, audit } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureMemberRecordColumns } from "@/lib/provision";
import { incomeDescription } from "@/lib/payment-income";
import { METHOD_LABELS, zarFull } from "@/lib/format";
import { resyncIncomeTransaction, deleteSourceTransaction, assertPeriodOpen } from "@/lib/ledger";
import { gateFinancialWrite } from "@/lib/finance-approvals";
import { logSensitiveDataChange } from "@/lib/security-events";
import { clientIp } from "@/lib/rate-limit";

// A locked accounting period cannot be edited, so both handlers check the lock and
// turn it into a 409 rather than letting the write through.
async function periodGuard(...dates) {
  for (const d of dates) {
    if (!d) continue;
    try {
      await assertPeriodOpen(d);
    } catch (e) {
      if (e.code === "PERIOD_LOCKED") return bad(e.message, 409);
      throw e;
    }
  }
  return null;
}

// Correcting a payment that has already been captured rewrites the Trust's recorded
// income. Whoever applies it must hold payments:correct and re-enter their password;
// whoever may only ask for it holds finance:propose, and their request is lodged for
// an approver instead of written. Which of the two happens is decided by
// gateFinancialWrite at the point each handler would otherwise write.
async function authorize(req, params) {
  const { user, error } = await guardAny(["payments:correct", "finance:propose"]);
  if (error) return { error };

  // The body is read once here and handed back, because a request stream cannot be
  // parsed twice. DELETE callers send the token as a query parameter instead.
  const body = await req.json().catch(() => ({}));

  const { id } = await params;
  // Awaited before the query: `include: { income }` selects Income.paymentId.
  await ensureMemberRecordColumns();
  const payment = await prisma.payment.findUnique({
    where: { id: Number(id) },
    include: { member: { include: { plots: true } }, plot: true, income: true },
  });
  if (!payment) return { error: bad("Payment not found", 404) };

  return { user, payment, body };
}

export async function PUT(req, { params }) {
  const { user, payment, body: b, error } = await authorize(req, params);
  if (error) return error;
  const member = payment.member;

  const data = {};
  if ("amount" in b) {
    const n = Number(b.amount);
    if (!Number.isFinite(n) || n <= 0) return bad("A positive amount is required.");
    data.amount = n;
  }
  if ("date" in b) {
    const d = new Date(b.date);
    if (!b.date || Number.isNaN(d.getTime())) return bad("Payment date is not a valid date.");
    data.date = d;
  }
  // The original period must be open to correct it at all, and a changed date must
  // not land in a closed period either.
  const locked = await periodGuard(payment.date, data.date);
  if (locked) return locked;
  if ("method" in b) {
    if (!(b.method in METHOD_LABELS)) return bad("That payment method is not recognised.");
    data.method = b.method;
  }
  if ("reference" in b) data.reference = b.reference ? String(b.reference).trim() : null;
  if ("note" in b) data.note = b.note ? String(b.note).trim() : null;
  if ("plotId" in b) {
    if (b.plotId === "" || b.plotId == null) data.plotId = null;
    else {
      // A correction must not be able to move money onto an erf this member does not
      // hold, which would silently change somebody else's balance.
      const pid = Number(b.plotId);
      if (!member.plots.some((p) => p.id === pid)) return bad("That plot does not belong to this member.");
      data.plotId = pid;
    }
  }
  if (Object.keys(data).length === 0) return bad("Nothing to update.");

  const before = {
    amount: payment.amount,
    date: payment.date,
    method: payment.method,
    reference: payment.reference,
    note: payment.note,
    plotId: payment.plotId,
  };

  // Validated, period-checked and with the before-image in hand: everything an
  // approver needs to judge it, and nothing written to the books yet.
  const gate = await gateFinancialWrite({
    user,
    req,
    target: "PAYMENT",
    action: "UPDATE",
    entityId: payment.id,
    summary: `Correct the ${zarFull(payment.amount)} payment from ${member.fullName}`,
    snapshot: before,
    method: "PUT",
    path: `/api/payments/${payment.id}`,
    body: data,
  });
  if (gate.response) return gate.response;

  const nextPlot =
    "plotId" in data ? member.plots.find((p) => p.id === data.plotId) ?? null : payment.plot;

  const updated = await prisma.$transaction(async (tx) => {
    const p = await tx.payment.update({ where: { id: payment.id }, data });
    // The income row this payment generated has to follow it, or the cashflow report
    // and the member's statement would disagree about money the Trust received.
    if (payment.income) {
      const description = incomeDescription(member.fullName, nextPlot?.number);
      await tx.income.update({
        where: { id: payment.income.id },
        data: {
          date: p.date,
          amount: p.amount,
          method: p.method,
          reference: p.reference,
          description,
        },
      });
      // And the formal ledger posting behind that income row follows too, rescaling
      // its journal lines and jar allocations by the snapshotted percentages.
      await resyncIncomeTransaction(tx, payment.income.id, {
        amount: p.amount,
        date: p.date,
        description,
      });
    }
    return p;
  });

  await audit(user, "PAYMENT_CORRECTED", "Payment", payment.id, {
    memberId: member.id,
    before,
    after: data,
    incomeSynced: Boolean(payment.income),
  });
  // The hash-chained audit trail answers "what changed"; this row answers "who was
  // watching the money", which is what the Security Center surfaces.
  await logSensitiveDataChange({
    user,
    action: "PAYMENT_CORRECTED",
    entity: "Payment",
    entityId: payment.id,
    oldValue: before,
    newValue: data,
    ipAddress: clientIp(req),
  });
  // incomeSynced is false for payments captured before the link existed: their income
  // row cannot be matched reliably, so Finance has to correct that one by hand.
  return ok({ ...updated, incomeSynced: Boolean(payment.income) });
}

export async function DELETE(req, { params }) {
  const { user, payment, error } = await authorize(req, params);
  if (error) return error;

  const locked = await periodGuard(payment.date);
  if (locked) return locked;

  const gate = await gateFinancialWrite({
    user,
    req,
    target: "PAYMENT",
    action: "DELETE",
    entityId: payment.id,
    summary: `Delete the ${zarFull(payment.amount)} payment from ${payment.member.fullName}`,
    snapshot: {
      amount: payment.amount,
      date: payment.date,
      method: payment.method,
      reference: payment.reference,
      note: payment.note,
      plotId: payment.plotId,
    },
    method: "DELETE",
    path: `/api/payments/${payment.id}`,
  });
  if (gate.response) return gate.response;

  await prisma.$transaction(async (tx) => {
    // Deleted explicitly rather than left to the ON DELETE SET NULL on the link: an
    // income row with no payment would keep counting money the Trust never received.
    if (payment.income) {
      // Its ledger posting and jar allocations go with it, so the books and the jar
      // balances stop counting the reversed payment.
      await deleteSourceTransaction(tx, "INCOME", payment.income.id);
      await tx.income.delete({ where: { id: payment.income.id } });
    }
    await tx.payment.delete({ where: { id: payment.id } });
  });

  await audit(user, "PAYMENT_DELETED", "Payment", payment.id, {
    memberId: payment.memberId,
    amount: payment.amount,
    date: payment.date,
    reference: payment.reference,
    incomeDeleted: Boolean(payment.income),
  });
  await logSensitiveDataChange({
    user,
    action: "PAYMENT_DELETED",
    entity: "Payment",
    entityId: payment.id,
    oldValue: {
      memberId: payment.memberId,
      amount: payment.amount,
      date: payment.date,
      method: payment.method,
      reference: payment.reference,
    },
    newValue: null,
    ipAddress: clientIp(req),
  });
  return ok({ ok: true, incomeSynced: Boolean(payment.income) });
}
