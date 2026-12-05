import { guard, getFinancialApprover } from "@/lib/auth";
import { ok } from "@/lib/api";
import { listApprovals, TARGET_LABELS, ACTION_LABELS } from "@/lib/finance-approvals";

// The maker-checker queue. An approver reads every request; anybody else reads only
// the ones they lodged, so a maker can see what happened to their own change without
// being shown somebody else's.
export async function GET(req) {
  const { user, error } = await guard("finance:view");
  if (error) return error;

  const isApprover = await getFinancialApprover(user);
  const status = req.nextUrl.searchParams.get("status") === "ALL" ? undefined : "PENDING";
  const approvals = await listApprovals({ user, isApprover, status });

  return ok({
    isApprover,
    targetLabels: TARGET_LABELS,
    actionLabels: ACTION_LABELS,
    approvals: approvals.map((a) => ({
      id: a.id,
      target: a.target,
      targetLabel: TARGET_LABELS[a.target] || a.target,
      action: a.action,
      actionLabel: ACTION_LABELS[a.action] || a.action,
      entityId: a.entityId,
      summary: a.summary,
      status: a.status,
      reason: a.reason,
      decisionNote: a.decisionNote,
      requestedBy: a.requestedBy ? { id: a.requestedBy.id, name: a.requestedBy.name, title: a.requestedBy.title } : null,
      decidedBy: a.decidedBy ? { id: a.decidedBy.id, name: a.decidedBy.name } : null,
      decidedAt: a.decidedAt,
      createdAt: a.createdAt,
      mine: a.requestedById === user.id,
      // The before-image is what the approver is actually judging, so it travels with
      // the row. The replay payload does not: it is the mechanism, not the evidence,
      // and it is never sent to a browser.
      snapshot: a.snapshot ? safeParse(a.snapshot) : null,
    })),
  });
}

function safeParse(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
