import { prisma } from "@/lib/prisma";
import { guard, guardAny, audit } from "@/lib/auth";
import { ok, bad, created } from "@/lib/api";
import { zarFull } from "@/lib/format";
import { gateFinancialWrite } from "@/lib/finance-approvals";
import { ensureMemberRecordColumns } from "@/lib/provision";
import { isLegalEntity } from "@/lib/entities";
import { ledgerReady, postExpense, assertJarHasFunds, assertPeriodOpen } from "@/lib/ledger";

// Reading the expense list stays open to every administrator; logging or removing an
// expense moves money in the formal books and draws down a budget jar, so it is held
// behind finance:admin (Main Administrator and Finance Admin only). Staff who hold
// only finance:propose may ask for one — the request is queued, never written.
export async function GET(req) {
  const { error } = await guard("finance:view");
  if (error) return error;
  const sp = req.nextUrl.searchParams;
  // Expense gained the paidBy column, selected by the findMany below, so the DDL that
  // adds it must have run before the query fires.
  await ensureMemberRecordColumns();
  const where = {};
  if (sp.get("from")) where.date = { ...where.date, gte: new Date(sp.get("from")) };
  if (sp.get("to")) where.date = { ...where.date, lte: new Date(sp.get("to")) };
  if (sp.get("category")) where.category = sp.get("category");
  const entity = sp.get("entity");
  if (entity && entity !== "ALL") {
    if (!isLegalEntity(entity)) return bad("That legal entity is not recognised.");
    where.paidBy = entity;
  }
  const expenses = await prisma.expense.findMany({ where, orderBy: { date: "desc" }, take: 500 });
  return ok(expenses);
}

export async function POST(req) {
  const { user, error } = await guardAny(["finance:admin", "finance:propose"]);
  if (error) return error;
  try {
    const b = await req.json();
    if (!b.description || !b.amount) return bad("Description and amount are required");
    const amount = Number(b.amount);
    if (!Number.isFinite(amount) || amount <= 0) return bad("A positive amount is required");
    const budgetCategoryId = b.budgetCategoryId ? Number(b.budgetCategoryId) : null;
    if (!budgetCategoryId) return bad("Choose the budget category this expense is paid from.");
    // Which of the Trust's two legal entities paid this expense is required, so the
    // expense list and the per-entity Cash Flow can both attribute it.
    const paidBy = b.paidBy;
    if (!isLegalEntity(paidBy)) return bad("Choose which entity paid this expense.");

    // Expense.paidBy is added by the member-record DDL, so it must exist before the
    // create below writes it. ledgerReady only provisions the ledger tables; a cold,
    // direct hit here (an approval replay, say) never runs the GET that would have.
    await ensureMemberRecordColumns();
    const accountIds = await ledgerReady();
    const date = b.date ? new Date(b.date) : new Date();
    await assertPeriodOpen(date);

    const gate = await gateFinancialWrite({
      user,
      req,
      target: "EXPENSE",
      action: "CREATE",
      summary: `Log the ${zarFull(amount)} expense "${String(b.description).trim()}"`,
      snapshot: { description: b.description, amount, date, category: b.category || "OTHER", vendor: b.vendor || null, budgetCategoryId, paidBy },
      method: "POST",
      path: "/api/finance/expenses",
      body: b,
    });
    if (gate.response) return gate.response;

    const record = await prisma.$transaction(async (tx) => {
      // Draw-down check runs inside the transaction so the balance reflects any
      // concurrent posting. Throws INSUFFICIENT_FUNDS when the jar cannot cover it.
      await assertJarHasFunds(tx, budgetCategoryId, amount);
      const expense = await tx.expense.create({
        data: {
          date,
          description: b.description,
          category: b.category || "OTHER",
          amount,
          vendor: b.vendor || null,
          project: b.project || "River Edge Rural Village",
          paidBy,
        },
      });
      // The expense journal line carries the jar, which is what reduces its
      // available balance in every report derived from the ledger.
      await postExpense(tx, expense, accountIds, { createdById: user.id, budgetCategoryId });
      return expense;
    });

    await audit(user, "EXPENSE_CREATED", "Expense", record.id, record, null, { ...record, budgetCategoryId });
    return created(record);
  } catch (e) {
    if (e.code === "INSUFFICIENT_FUNDS") return bad("Insufficient funds in this category.");
    if (e.code === "PERIOD_LOCKED") return bad(e.message, 409);
    return bad(e.message);
  }
}

export async function DELETE(req) {
  const { user, error } = await guardAny(["finance:admin", "finance:propose"]);
  if (error) return error;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return bad("id is required");
  // The findUnique below selects every Expense column including paidBy, so the DDL
  // that adds it must have run even on a cold, direct hit on this route.
  await ensureMemberRecordColumns();
  const expense = await prisma.expense.findUnique({ where: { id: Number(id) } });
  if (!expense) return bad("Expense not found", 404);

  try {
    await assertPeriodOpen(expense.date);
  } catch (e) {
    if (e.code === "PERIOD_LOCKED") return bad(e.message, 409);
    throw e;
  }

  const gate = await gateFinancialWrite({
    user,
    req,
    target: "EXPENSE",
    action: "DELETE",
    entityId: expense.id,
    summary: `Delete the ${zarFull(expense.amount)} expense "${expense.description}"`,
    snapshot: expense,
    method: "DELETE",
    path: `/api/finance/expenses?id=${expense.id}`,
  });
  if (gate.response) return gate.response;

  await prisma.$transaction(async (tx) => {
    // Remove the ledger posting with it, so the expense stops drawing down its jar
    // and drops out of the reports. Journal lines cascade from the transaction.
    await tx.transaction.deleteMany({ where: { sourceType: "EXPENSE", sourceId: expense.id } });
    await tx.expense.delete({ where: { id: expense.id } });
  });
  await audit(user, "EXPENSE_DELETED", "Expense", id, null, expense, null);
  return ok({ ok: true });
}
