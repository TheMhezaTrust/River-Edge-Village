import { guard, forbidden, getFinancialApprover, verifyConfirmToken } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { decideApproval } from "@/lib/finance-approvals";

export async function PUT(req, { params }) {
  const { user, error } = await guard("finance:view");
  if (error) return error;

  // Deciding is the whole point of the second pair of eyes, so it is refused outright
  // rather than queued: a maker may not approve, not even their own.
  const approver = await getFinancialApprover(user);
  if (!approver) return forbidden();

  const { id } = await params;
  const b = await req.json().catch(() => ({}));
  const decision = b.decision === "REJECT" ? "REJECT" : b.decision === "APPROVE" ? "APPROVE" : null;
  if (!decision) return bad("Choose either APPROVE or REJECT.");

  // Both outcomes are password-confirmed. Declining is not harmless: it closes a
  // request somebody else raised, and the record of who closed it must be certain.
  const proof = await verifyConfirmToken(b.confirmToken);
  if (!proof || proof.id !== user.id) {
    return bad("Password confirmation required or expired. Please try again.", 401);
  }

  try {
    const result = await decideApproval({
      approver: user,
      approvalId: id,
      decision,
      confirmToken: b.confirmToken,
      note: b.note ? String(b.note).trim() : null,
    });
    if (result.error) return bad(result.error, result.status || 400);
    return ok({ ok: true, status: result.row.status, applied: result.result ?? null });
  } catch (e) {
    return bad(e.message || "The decision could not be recorded.");
  }
}
