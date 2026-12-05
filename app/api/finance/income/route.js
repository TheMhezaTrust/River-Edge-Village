import { prisma } from "@/lib/prisma";
import { guard, audit } from "@/lib/auth";
import { ok, bad, created } from "@/lib/api";
import { ensureMemberRecordColumns } from "@/lib/provision";
import { zarFull } from "@/lib/format";
import { gateFinancialWrite } from "@/lib/finance-approvals";
import { isLegalEntity } from "@/lib/entities";
import { ledgerReady, postIncome, splitIntoJars, assertPeriodOpen } from "@/lib/ledger";

export async function GET(req) {
  const { error } = await guard("finance:view");
  if (error) return error;
  const sp = req.nextUrl.searchParams;
  const where = {};
  if (sp.get("from")) where.date = { ...where.date, gte: new Date(sp.get("from")) };
  if (sp.get("to")) where.date = { ...where.date, lte: new Date(sp.get("to")) };
  if (sp.get("category")) where.category = sp.get("category");
  const entity = sp.get("entity");
  if (entity && entity !== "ALL") {
    if (!isLegalEntity(entity)) return bad("That legal entity is not recognised.");
    where.receivedBy = entity;
  }
  await ensureMemberRecordColumns();
  const income = await prisma.income.findMany({ where, orderBy: { date: "desc" }, take: 500 });
  return ok(income);
}

export async function POST(req) {
  const { user, error } = await guard("finance:manage");
  if (error) return error;
  try {
    const b = await req.json();
    if (!b.description || !b.amount) return bad("Description and amount are required");
    // Which of the Trust's two legal entities received this money is required, so the
    // Cash Flow can be filtered per entity on the inflow side as well as the outflow.
    const receivedBy = b.receivedBy;
    if (!isLegalEntity(receivedBy)) return bad("Choose which entity received this income.");
    const date = b.date ? new Date(b.date) : new Date();
    await assertPeriodOpen(date);
    await ensureMemberRecordColumns();
    const accountIds = await ledgerReady();
    const record = await prisma.$transaction(async (tx) => {
      const inc = await tx.income.create({
        data: {
          date,
          description: b.description,
          project: b.project || "River Edge Rural Village",
          amount: Number(b.amount),
          category: b.category || "OTHER",
          method: b.method || null,
          reference: b.reference || null,
          receivedBy,
        },
      });
      const txn = await postIncome(tx, inc, accountIds, user.id);
      await splitIntoJars(tx, txn.id, inc.amount);
      return inc;
    });
    await audit(user, "INCOME_CREATED", "Income", record.id, record);
    return created(record);
  } catch (e) {
    if (e.code === "PERIOD_LOCKED") return bad(e.message, 409);
    return bad(e.message);
  }
}

export async function DELETE(req) {
  const { user, error } = await guard("finance:manage");
  if (error) return error;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return bad("id is required");
  await ensureMemberRecordColumns();
  const record = await prisma.income.findUnique({ where: { id: Number(id) } });
  if (!record) return bad("Income record not found", 404);
  // This row is the accounting side of a member's payment. Removing it here would
  // leave the member's statement showing money the Trust's books no longer have, so
  // it has to be corrected on the member's record, where both sides move together.
  if (record.paymentId != null) {
    return bad("This income record came from a member payment. Correct or delete the payment on the member's record instead, so the statement and the books stay in step.");
  }
  try {
    await assertPeriodOpen(record.date);
  } catch (e) {
    if (e.code === "PERIOD_LOCKED") return bad(e.message, 409);
    throw e;
  }

  // A maker cannot destroy an accounting row alone; an approver can, but only after
  // proving they are the person holding the session.
  const gate = await gateFinancialWrite({
    user,
    req,
    target: "INCOME",
    action: "DELETE",
    entityId: record.id,
    summary: `Delete the ${zarFull(record.amount)} income entry "${record.description}"`,
    snapshot: record,
    method: "DELETE",
    path: `/api/finance/income?id=${record.id}`,
  });
  if (gate.response) return gate.response;

  await prisma.$transaction(async (tx) => {
    // The ledger posting and its jar allocations go with it, or the reports would
    // still count income the Trust's books no longer hold. Allocations cascade from
    // the transaction, so deleting the transaction is enough.
    await tx.transaction.deleteMany({ where: { sourceType: "INCOME", sourceId: record.id } });
    await tx.income.delete({ where: { id: record.id } });
  });
  await audit(user, "INCOME_DELETED", "Income", id, null, record, null);
  return ok({ ok: true });
}
