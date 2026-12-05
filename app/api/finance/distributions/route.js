import { prisma } from "@/lib/prisma";
import { guard, guardAny, audit } from "@/lib/auth";
import { ok, bad, created } from "@/lib/api";
import { zarFull } from "@/lib/format";
import { gateFinancialWrite } from "@/lib/finance-approvals";
import { ensureLedgerTables } from "@/lib/provision";
import { isLegalEntity } from "@/lib/entities";
import { ledgerReady, postDistribution, deleteSourceTransaction, assertPeriodOpen, saTaxYearRange } from "@/lib/ledger";

const NATURES = ["INCOME_DISTRIBUTION", "CAPITAL_RETURN"];

// The distributions register: money the Trust pays OUT to a beneficiary. This is
// what an annual IT3(t) is generated from, so it stays empty until a real payout is
// recorded — an empty register is the truthful state, not missing data.
export async function GET(req) {
  const { error } = await guard("finance:view");
  if (error) return error;
  const sp = req.nextUrl.searchParams;
  // Distribution is a ledger table and gained the paidBy column; both are provisioned
  // here so a cold, direct hit on this route never selects a column that is not there.
  await ensureLedgerTables();
  const where = {};
  const taxYear = sp.get("taxYear");
  if (taxYear) {
    const { start, end } = saTaxYearRange(taxYear);
    where.date = { gte: start, lte: end };
  }
  const entity = sp.get("entity");
  if (entity && entity !== "ALL") {
    if (!isLegalEntity(entity)) return bad("That legal entity is not recognised.");
    where.paidBy = entity;
  }
  const distributions = await prisma.distribution.findMany({ where, orderBy: { date: "desc" }, take: 500 });
  return ok(distributions);
}

export async function POST(req) {
  const { user, error } = await guardAny(["finance:admin", "finance:propose"]);
  if (error) return error;
  try {
    const b = await req.json();
    const recipientName = String(b.recipientName || "").trim();
    if (!recipientName) return bad("A recipient name is required.");
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0) return bad("A positive amount is required.");
    // Which of the Trust's two legal entities paid this beneficiary is required: the
    // register and the per-entity Cash Flow are only as good as this attribution.
    const paidBy = b.paidBy;
    if (!isLegalEntity(paidBy)) return bad("Choose which entity paid this distribution.");
    const nature = NATURES.includes(b.nature) ? b.nature : "INCOME_DISTRIBUTION";
    const date = b.date ? new Date(b.date) : new Date();
    if (Number.isNaN(date.getTime())) return bad("A valid date is required.");
    await assertPeriodOpen(date);

    // A distribution is money leaving the Trust for a beneficiary and the source of
    // an IT3(t), so it is not paid out on one person's say-so.
    const gate = await gateFinancialWrite({
      user,
      req,
      target: "DISTRIBUTION",
      action: "CREATE",
      summary: `Pay ${zarFull(amount)} to ${recipientName}`,
      snapshot: { date, recipientName, amount, nature, paidBy },
      method: "POST",
      path: "/api/finance/distributions",
      body: b,
    });
    if (gate.response) return gate.response;

    const accountIds = await ledgerReady();
    const record = await prisma.$transaction(async (tx) => {
      const dist = await tx.distribution.create({
        data: {
          date,
          recipientName,
          recipientIdNumber: b.recipientIdNumber ? String(b.recipientIdNumber).trim() : null,
          memberId: b.memberId ? Number(b.memberId) : null,
          amount,
          nature,
          note: b.note ? String(b.note).trim() : null,
          paidBy,
          createdById: user.id,
        },
      });
      const txn = await postDistribution(tx, dist, accountIds, user.id);
      return tx.distribution.update({ where: { id: dist.id }, data: { transactionId: txn.id } });
    });

    await audit(user, "DISTRIBUTION_CREATED", "Distribution", record.id, { recipientName, amount, nature, paidBy }, null, record);
    return created(record);
  } catch (e) {
    if (e.code === "PERIOD_LOCKED") return bad(e.message, 409);
    return bad(e.message);
  }
}

export async function DELETE(req) {
  const { user, error } = await guardAny(["finance:admin", "finance:propose"]);
  if (error) return error;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return bad("id is required");
  // The findUnique below selects every Distribution column including paidBy, so the
  // ledger tables and their additive columns must exist even on a cold, direct hit.
  await ensureLedgerTables();
  const dist = await prisma.distribution.findUnique({ where: { id: Number(id) } });
  if (!dist) return bad("Distribution not found", 404);
  try {
    await assertPeriodOpen(dist.date);
  } catch (e) {
    if (e.code === "PERIOD_LOCKED") return bad(e.message, 409);
    throw e;
  }

  const gate = await gateFinancialWrite({
    user,
    req,
    target: "DISTRIBUTION",
    action: "DELETE",
    entityId: dist.id,
    summary: `Delete the ${zarFull(dist.amount)} distribution to ${dist.recipientName}`,
    snapshot: dist,
    method: "DELETE",
    path: `/api/finance/distributions?id=${dist.id}`,
  });
  if (gate.response) return gate.response;

  await prisma.$transaction(async (tx) => {
    await deleteSourceTransaction(tx, "DISTRIBUTION", dist.id);
    await tx.distribution.delete({ where: { id: dist.id } });
  });
  await audit(user, "DISTRIBUTION_DELETED", "Distribution", dist.id, null, dist, null);
  return ok({ ok: true });
}
