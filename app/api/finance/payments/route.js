import { prisma } from "@/lib/prisma";
import { guard } from "@/lib/auth";
import { ok } from "@/lib/api";
import { memberPrice } from "@/lib/member-totals";
import { NOT_DEMO_MEMBER } from "@/lib/demo";
import { ensureMemberRecordColumns } from "@/lib/provision";
import { parseCappedPagination, paged } from "@/lib/diode";

// Payment tracking: member balances + payment history.
//
// Paginated like every other route that returns member rows, so one request cannot
// carry the whole ledger of who owes what. The summary cards on the tab are
// Trust-wide figures, and a sum over one page would silently be wrong, so those are
// computed here over every member and returned alongside the page — as numbers only,
// never as the rows behind them.
export async function GET(req) {
  const { error } = await guard("finance:view", { pathname: "/api/finance/payments", method: "GET" });
  if (error) return error;
  const sp = req.nextUrl.searchParams;
  const q = (sp.get("q") || "").trim();
  const { page, pageSize, skip, take } = parseCappedPagination(sp);

  // Balances come from Member.purchasePrice and the plot prices, both of which are
  // selected in full by this query.
  await ensureMemberRecordColumns();

  // Deliberately no isArchived filter: an archived member who still owes money is
  // still part of the Trust's outstanding figure, and dropping them here would
  // quietly understate it. The Members module is where archiving hides a record.
  //
  // The demonstration member is the one exclusion: their payment is a training record
  // that was never posted to the books, and the cards below are Trust-wide figures
  // (lib/demo.js). Their own profile and portal still show it.
  const where = { ...NOT_DEMO_MEMBER };
  if (q) where.OR = [{ fullName: { contains: q } }, { email: { contains: q } }, { phone: { contains: q } }];

  // Only the numbers the totals need, so the Trust-wide sum is not built out of a
  // second copy of everybody's personal details.
  const figures = await prisma.member.findMany({
    where,
    select: { purchasePrice: true, plots: { select: { price: true } }, payments: { select: { amount: true } } },
  });
  const totals = { memberCount: figures.length, collected: 0, outstanding: 0, inArrears: 0 };
  for (const m of figures) {
    const price = memberPrice(m);
    const totalPaid = m.payments.reduce((s, p) => s + p.amount, 0);
    const outstanding = Math.max(0, price - totalPaid);
    totals.collected += totalPaid;
    totals.outstanding += outstanding;
    if (outstanding > 0) totals.inArrears += 1;
  }

  const [members, total] = await Promise.all([
    prisma.member.findMany({
      where,
      include: { plots: true, payments: { orderBy: { date: "desc" } } },
      orderBy: { fullName: "asc" },
      skip,
      take,
    }),
    prisma.member.count({ where }),
  ]);

  const rows = members.map((m) => {
    const totalPaid = m.payments.reduce((s, p) => s + p.amount, 0);
    const price = memberPrice(m);
    return {
      id: m.id,
      fullName: m.fullName,
      email: m.email,
      phone: m.phone,
      plotNumber: m.plots.length ? m.plots.map((p) => p.number).join(", ") : null,
      price,
      totalPaid,
      outstandingBalance: Math.max(0, price - totalPaid),
      lastPaymentDate: m.payments[0]?.date ?? null,
      payments: m.payments,
    };
  });

  return ok({ ...paged(rows, { page, pageSize }, total), totals });
}
