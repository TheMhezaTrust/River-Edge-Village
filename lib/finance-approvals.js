import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { ensureFinanceApprovalTable } from "@/lib/provision";
import { audit, verifyConfirmToken, getFinancialApprover, SUPER_ADMIN } from "@/lib/auth";

// Maker-checker for the Trust's books.
//
// A member of staff who is not a designated Financial Approver cannot write a
// change to a payment, a jar, an expense or any other money-moving record. What
// their Save button does instead is lodge the request here, unchanged and unapplied,
// for an approver to accept or decline under their own password.
//
// The lodged row carries the whole of the original HTTP request — method, path and
// body — and approving it replays that request through the route that would have
// handled it in the first place. That is deliberate. Those routes already carry the
// period lock, the jar draw-down check, the plot-ownership check, the ledger resync,
// the hash-chained audit entry and the Security Center row. Reimplementing any of it
// here would produce a second, subtly different copy of the Trust's accounting rules,
// and the copy is the one that would be wrong. Replaying means an approved change is
// applied by exactly the code that would have applied it had an approver made it.
//
// The path is built by the intercepting route from its own constants, never taken
// from the request body, so a maker cannot lodge a request that replays somewhere
// else. replay() re-checks that anyway, because the row sits in a database.

// Readable names for the queue. The key is what lands in the `target` column.
export const TARGET_LABELS = {
  PAYMENT: "Payment",
  INCOME: "Income",
  BUDGET_CATEGORY: "Budget category",
  BUDGET_PERCENTAGES: "Budget split",
  BUDGET_TRANSFER: "Jar transfer",
  EXPENSE: "Expense",
  ADJUSTMENT: "Adjustment",
  DISTRIBUTION: "Distribution",
  OPENING_BALANCE: "Opening balance",
};

export const ACTION_LABELS = { CREATE: "Create", UPDATE: "Change", DELETE: "Delete" };

// Fields compared between the snapshot taken when the change was requested and the
// live row at approval time. An approval can sit in the queue for days; if the record
// moved in the meantime the approver is looking at a diff that no longer exists, and
// applying it would quietly overwrite whatever somebody else did.
const STALE_CHECK = {
  PAYMENT: ["amount", "date", "method", "reference", "note", "plotId"],
  INCOME: ["date", "description", "amount", "category", "method", "reference"],
  BUDGET_CATEGORY: ["name", "percentage", "isActive"],
  EXPENSE: ["date", "description", "amount", "category", "vendor"],
  DISTRIBUTION: ["date", "recipientName", "amount", "nature"],
};

const LOADERS = {
  PAYMENT: (id) => prisma.payment.findUnique({ where: { id: Number(id) } }),
  INCOME: (id) => prisma.income.findUnique({ where: { id: Number(id) } }),
  BUDGET_CATEGORY: (id) => prisma.budgetCategory.findUnique({ where: { id: Number(id) } }),
  EXPENSE: (id) => prisma.expense.findUnique({ where: { id: Number(id) } }),
  DISTRIBUTION: (id) => prisma.distribution.findUnique({ where: { id: Number(id) } }),
};

function normalise(value) {
  return JSON.stringify(value instanceof Date ? value.toISOString() : value ?? null);
}

// Lodges a change instead of applying it. Called by a money-moving route the moment
// it has validated the request and knows it is about to write — so a maker gets the
// same "that date is in a closed period" answer an approver would, and only a
// request that would actually have succeeded reaches the queue.
export async function queueFinancialChange({
  user,
  target,
  action,
  entityId = null,
  summary,
  snapshot = null,
  method,
  path,
  body = null,
}) {
  await ensureFinanceApprovalTable();

  const id = entityId == null ? null : String(entityId);
  // Only a change to an identified record can duplicate: two different new expenses
  // share no entity id, and refusing the second would block the queue for everybody.
  if (id != null) {
    const duplicate = await prisma.pendingFinancialApproval.findFirst({
      where: { status: "PENDING", target, entityId: id },
      select: { id: true },
    });
    if (duplicate) {
      return NextResponse.json(
        { error: "That change is already waiting for approval." },
        { status: 409 },
      );
    }
  }

  const row = await prisma.pendingFinancialApproval.create({
    data: {
      target,
      action,
      entityId: id,
      summary,
      snapshot: snapshot == null ? null : JSON.stringify(snapshot),
      payload: JSON.stringify({ method, path, body }),
      requestedById: user.id,
    },
    include: { requestedBy: { select: { name: true } } },
  });

  await notifyApprovers(row);
  await audit(user, "FINANCE_CHANGE_REQUESTED", target, entityId, {
    action,
    summary,
    approvalId: row.id,
    method,
    path,
  }, snapshot, body);

  return NextResponse.json(
    { queued: true, approvalId: row.id, message: "Change submitted for approval." },
    { status: 202 },
  );
}

export const CONFIRM_REQUIRED = "Password confirmation required or expired. Please try again.";

// The one gate every money-moving route runs immediately before it would write.
// Returns `{ response }` when the caller must be stopped — either a queued 202 or a
// missing-password 401 — and `{ approver: true }` when the route may go ahead and
// write. Call it after validation and after the period check, so a maker gets the
// same refusals an approver would and only a change that would really have landed
// reaches the queue.
export async function gateFinancialWrite({ user, req, target, action, entityId, summary, snapshot, method, path, body = null }) {
  if (!(await getFinancialApprover(user))) {
    return {
      response: await queueFinancialChange({ user, target, action, entityId, summary, snapshot, method, path, body }),
    };
  }
  // Bound to the caller: a confirmation proves that *this* person knows *their*
  // password, so a token minted for somebody else proves nothing about them.
  const token = req.nextUrl.searchParams.get("confirmToken") || (body && typeof body === "object" ? body.confirmToken : null);
  const proof = await verifyConfirmToken(token);
  if (!proof || proof.id !== user.id) {
    return { response: NextResponse.json({ error: CONFIRM_REQUIRED }, { status: 401 }) };
  }
  return { approver: true };
}

async function notifyApprovers(row) {
  const approvers = await prisma.user.findMany({
    where: {
      isActive: true,
      OR: [{ role: SUPER_ADMIN }, { isFinancialApprover: true }],
    },
    select: { id: true },
  });
  if (approvers.length === 0) return;
  const text = `${row.requestedBy?.name || "A staff member"} submitted a ${TARGET_LABELS[row.target] || row.target} change for approval.`;
  await prisma.notification.createMany({
    data: approvers.map((a) => ({
      userId: a.id,
      text,
      type: "FINANCE_APPROVAL",
    })),
  });
}

// The queue, scoped to what the caller is allowed to see: an approver reads every
// pending request, anybody else only the ones they lodged themselves.
export async function listApprovals({ user, isApprover, status = "PENDING" }) {
  await ensureFinanceApprovalTable();
  const where = { status };
  if (!isApprover) where.requestedById = user.id;
  return prisma.pendingFinancialApproval.findMany({
    where,
    include: {
      requestedBy: { select: { id: true, name: true, title: true } },
      decidedBy: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}

// Applies or declines one lodged request. `decision` is APPROVE or REJECT.
//
// The approver's password is proved before this runs, by the same confirm-token the
// rest of the sensitive actions use; the token is then handed to the replayed
// request so the route underneath sees a normally-confirmed call.
export async function decideApproval({ approver, approvalId, decision, confirmToken, note = null }) {
  await ensureFinanceApprovalTable();

  const request = await prisma.pendingFinancialApproval.findUnique({
    where: { id: Number(approvalId) },
    include: { requestedBy: { select: { name: true } } },
  });
  if (!request) return { error: "That request no longer exists.", status: 404 };
  if (request.status !== "PENDING") {
    return { error: `That request was already ${request.status.toLowerCase()}.`, status: 409 };
  }
  // Four eyes means four eyes. An approver who lodged a request while they were not
  // designated, and was designated afterwards, may not be the one to accept it.
  if (request.requestedById === approver.id) {
    return { error: "You cannot approve a change you requested yourself.", status: 403 };
  }

  if (decision === "REJECT") {
    const row = await prisma.pendingFinancialApproval.update({
      where: { id: request.id },
      data: {
        status: "REJECTED",
        decidedById: approver.id,
        decidedAt: new Date(),
        decisionNote: note || null,
      },
    });
    await audit(approver, "FINANCE_CHANGE_REJECTED", request.target, request.entityId, {
      approvalId: request.id,
      requestedBy: request.requestedBy?.name,
      summary: request.summary,
      note: note || null,
    }, request.snapshot, null);
    return { row };
  }

  const stale = await findStaleFields(request);
  if (stale) return { error: stale, status: 409 };

  const replayed = await replay(request, confirmToken);
  if (replayed.status >= 400) {
    // Left PENDING on purpose: the change was not applied, so the approver can fix
    // the cause — a period that has since closed, a jar that has since run dry —
    // and try again rather than losing the request.
    let message = "The change could not be applied.";
    try {
      message = (await replayed.json()).error || message;
    } catch {
      // a non-JSON error body is still a failure; the generic message stands
    }
    return { error: message, status: replayed.status };
  }

  const row = await prisma.pendingFinancialApproval.update({
    where: { id: request.id },
    data: {
      status: "APPROVED",
      decidedById: approver.id,
      decidedAt: new Date(),
      decisionNote: note || null,
    },
  });
  await audit(approver, "FINANCE_CHANGE_APPROVED", request.target, request.entityId, {
    approvalId: request.id,
    requestedBy: request.requestedBy?.name,
    summary: request.summary,
    note: note || null,
  }, request.snapshot, request.payload);

  let result = null;
  try {
    result = await replayed.json();
  } catch {
    // the underlying route may return an empty body; nothing to forward
  }
  return { row, result };
}

// Compares the snapshot against the live row. Returns a refusal message, or null if
// the record still looks the way the approver was shown.
async function findStaleFields(request) {
  const fields = STALE_CHECK[request.target];
  if (!fields || !request.entityId || !request.snapshot) return null;
  const load = LOADERS[request.target];
  if (!load) return null;

  const live = await load(request.entityId);
  if (!live) {
    return "That record has been deleted since this change was requested.";
  }
  let before;
  try {
    before = JSON.parse(request.snapshot);
  } catch {
    return "This request's saved snapshot could not be read.";
  }
  const moved = fields.filter((f) => normalise(before[f]) !== normalise(live[f]));
  if (moved.length === 0) return null;
  return `This record changed after the request was made (${moved.join(", ")}). Ask for it to be submitted again.`;
}

// The routes a lodged request may be replayed against, by path shape. This list is
// the allowlist: a path that does not match one of these is refused rather than
// fetched, so a hand-edited row cannot turn the queue into a way of calling some
// other internal endpoint. Imported lazily because these same route modules import
// this file — by the time a replay runs, both sides are fully evaluated.
const HANDLERS = [
  { re: /^\/api\/payments\/(\d+)$/, load: () => import("@/app/api/payments/[id]/route"), params: (m) => ({ id: m[1] }) },
  { re: /^\/api\/finance\/income$/, load: () => import("@/app/api/finance/income/route"), params: () => ({}) },
  { re: /^\/api\/finance\/budget-categories\/(\d+)$/, load: () => import("@/app/api/finance/budget-categories/[id]/route"), params: (m) => ({ id: m[1] }) },
  { re: /^\/api\/finance\/budget-categories\/percentages$/, load: () => import("@/app/api/finance/budget-categories/percentages/route"), params: () => ({}) },
  { re: /^\/api\/finance\/budget-categories\/transfer$/, load: () => import("@/app/api/finance/budget-categories/transfer/route"), params: () => ({}) },
  { re: /^\/api\/finance\/expenses$/, load: () => import("@/app/api/finance/expenses/route"), params: () => ({}) },
  { re: /^\/api\/finance\/adjustments$/, load: () => import("@/app/api/finance/adjustments/route"), params: () => ({}) },
  { re: /^\/api\/finance\/distributions$/, load: () => import("@/app/api/finance/distributions/route"), params: () => ({}) },
  { re: /^\/api\/finance\/opening-balances$/, load: () => import("@/app/api/finance/opening-balances/route"), params: () => ({}) },
];

async function replay(request, confirmToken) {
  let payload;
  try {
    payload = JSON.parse(request.payload);
  } catch {
    throw new Error("This request's saved payload could not be read.");
  }

  const url = new URL(payload.path, "http://internal");
  const entry = HANDLERS.find((h) => h.re.test(url.pathname));
  if (!entry) throw new Error("This request points somewhere it may not be replayed.");

  const mod = await entry.load();
  const handler = mod[payload.method];
  if (typeof handler !== "function") {
    throw new Error("This request cannot be replayed against that route.");
  }

  url.searchParams.set("confirmToken", confirmToken);
  const init = { method: payload.method, headers: { "content-type": "application/json" } };
  if (payload.body != null) {
    init.body = JSON.stringify({ ...payload.body, confirmToken });
  }

  // Route handlers read the session from next/headers rather than from the request
  // object, so this replay authenticates as whoever is approving it — which is the
  // point: the change lands under the approver's authority and their audit entry.
  const req = new NextRequest(url, init);
  return handler(req, { params: Promise.resolve(entry.params(url.pathname.match(entry.re))) });
}
