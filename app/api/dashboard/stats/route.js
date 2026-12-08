import { prisma } from "@/lib/prisma";
import { getStaffSession, unauthorized } from "@/lib/auth";
import { ok } from "@/lib/api";
import { can } from "@/lib/roles";
import { memberPrice } from "@/lib/member-totals";
import { NOT_DEMO_MEMBER, NOT_DEMO_PLOT, NOT_DEMO_PAYMENT } from "@/lib/demo";
import { ensureMemberRecordColumns, ensureAuditTrailColumns } from "@/lib/provision";

export async function GET() {
  const user = await getStaffSession();
  if (!user) return unauthorized();

  // POPIA: a role without finance:view (Operations / Site Manager) must never be
  // sent member balances, income or payment figures, so those queries simply do
  // not run for it — and the same for the audit trail behind Recent Activity.
  // The dashboard hides the matching cards on the same two permissions.
  const seesMoney = can(user, "finance:view");
  const seesAudit = can(user, "audit:view");

  // Member and Plot both gained a column, and the balance query below selects every
  // column of each. AuditLog gained the audit-trail columns, selected by the recent
  // activity query.
  await Promise.all([ensureMemberRecordColumns(), ensureAuditTrailColumns()]);

  // The demonstration member and their erf are training records, not the Trust's, so
  // every figure here is built without them (lib/demo.js). The Members module still
  // lists the account — that is what it is for — which is why the roster count does
  // not carry the same exclusion.
  const [
    totalPlots, available, reserved, sold,
    totalMembers, inquiries, tasks, notifications,
  ] = await Promise.all([
    prisma.plot.count({ where: NOT_DEMO_PLOT }),
    prisma.plot.count({ where: { status: "AVAILABLE", ...NOT_DEMO_PLOT } }),
    prisma.plot.count({ where: { status: "RESERVED", ...NOT_DEMO_PLOT } }),
    prisma.plot.count({ where: { status: "SOLD", ...NOT_DEMO_PLOT } }),
    prisma.member.count(),
    prisma.inquiry.count({ where: { status: "NEW" } }),
    prisma.task.findMany({ where: { OR: [{ assignedTo: user.id }, { assignedTo: null }] }, take: 5, orderBy: { dueDate: "asc" } }),
    prisma.notification.findMany({ where: { OR: [{ userId: user.id }, { userId: null }], isRead: false }, orderBy: { createdAt: "desc" }, take: 6 }),
  ]);

  let outstanding = 0;
  let monthlyRevenue = 0;
  let totalIncome = 0;
  let totalExpenses = 0;
  const trend = [];

  if (seesMoney) {
    const [incomeAgg, expenseAgg, payments] = await Promise.all([
      prisma.income.aggregate({ _sum: { amount: true } }),
      prisma.expense.aggregate({ _sum: { amount: true } }),
      prisma.payment.findMany({ where: NOT_DEMO_PAYMENT, select: { amount: true, date: true }, orderBy: { date: "desc" }, take: 500 }),
    ]);

    const membersWithBalance = await prisma.member.findMany({
      where: NOT_DEMO_MEMBER,
      include: { payments: true, plots: true },
    });
    outstanding = membersWithBalance.reduce((s, m) => {
      const paid = m.payments.reduce((a, p) => a + p.amount, 0);
      const price = memberPrice(m);
      return s + Math.max(0, price - paid);
    }, 0);

    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    monthlyRevenue = payments.filter((p) => p.date >= monthStart).reduce((s, p) => s + p.amount, 0);
    totalIncome = incomeAgg._sum.amount || 0;
    totalExpenses = expenseAgg._sum.amount || 0;

    // 12-month sales trend
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const end = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
      const sum = payments.filter((p) => p.date >= d && p.date < end).reduce((s, p) => s + p.amount, 0);
      trend.push({ label: d.toLocaleString("en-ZA", { month: "short" }), amount: sum });
    }
  }

  const recentActivity = seesAudit
    ? await prisma.auditLog.findMany({ include: { user: { select: { name: true } } }, orderBy: { createdAt: "desc" }, take: 8 })
    : [];

  return ok({
    stats: {
      totalPlots, available, reserved, sold, totalMembers,
      outstanding, monthlyRevenue,
      totalIncome, totalExpenses,
      newInquiries: inquiries,
      progressPercent: Math.round(((sold + reserved) / totalPlots) * 100),
    },
    trend,
    myTasks: tasks,
    recentActivity,
    notifications,
  });
}
