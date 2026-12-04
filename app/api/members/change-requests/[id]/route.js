import { prisma } from "@/lib/prisma";
import { guard, audit, verifyConfirmToken } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { ensureMemberAccessTables, ensureMemberRecordColumns } from "@/lib/provision";
import { logSensitiveDataChange } from "@/lib/security-events";
import { clientIp } from "@/lib/rate-limit";

const CHANGEABLE_FIELDS = ["fullName", "idNumber", "beneficiaries"];

// beneficiaries is stored as a JSON string on the member record, so approving one of
// these writes the proposed string straight in. Re-parse it first: a malformed value
// would corrupt the field the portal reads on every visit.
function beneficiaryWriteValue(proposedValue) {
  const parsed = JSON.parse(proposedValue);
  if (!Array.isArray(parsed)) throw new Error("not an array");
  return JSON.stringify(parsed);
}

// Approving writes straight onto the member record, so it is one of the sensitive
// staff actions that needs the operator to re-enter their password.
export async function PUT(req, { params }) {
  const { user, error } = await guard("members:manage", { pathname: "/api/members/change-requests/[id]", method: "PUT" });
  if (error) return error;

  const { id } = await params;
  const b = await req.json();

  if (!(await verifyConfirmToken(b.confirmToken))) {
    return bad("Password confirmation required or expired. Please try again.", 401);
  }

  const decision = b.decision === "REJECT" ? "REJECTED" : b.decision === "APPROVE" ? "APPROVED" : null;
  if (!decision) return bad("Choose APPROVE or REJECT.");

  // Approving writes onto the member record, which the client selects in full.
  await Promise.all([ensureMemberAccessTables(), ensureMemberRecordColumns()]);
  const request = await prisma.memberChangeRequest.findUnique({ where: { id: Number(id) } });
  if (!request) return bad("Request not found", 404);
  if (request.status !== "PENDING") return bad(`This request was already ${request.status.toLowerCase()}.`);
  // The request's field name is written into the member update, so it has to be
  // checked against the list rather than trusted from the row.
  if (!CHANGEABLE_FIELDS.includes(request.field)) {
    return bad("This request refers to a field that cannot be changed.");
  }

  if (decision === "APPROVED") {
    let writeValue = request.proposedValue;
    if (request.field === "beneficiaries") {
      try {
        writeValue = beneficiaryWriteValue(request.proposedValue);
      } catch {
        return bad("This beneficiary change is malformed and cannot be applied. Reject it and ask the member to resubmit.");
      }
    }
    await prisma.member.update({
      where: { id: request.memberId },
      data: { [request.field]: writeValue },
    });
  }

  const updated = await prisma.memberChangeRequest.update({
    where: { id: request.id },
    data: { status: decision, decidedById: user.id, decidedAt: new Date() },
    include: { member: { select: { fullName: true } } },
  });

  await audit(user, `MEMBER_CHANGE_${decision}`, "Member", request.memberId, {
    field: request.field,
    from: request.currentValue,
    to: decision === "APPROVED" ? request.proposedValue : undefined,
  });

  // Approving a beneficiary change rewrites who inherits the plot, so the before and
  // after also go to the security log where the Security Center surfaces them.
  if (request.field === "beneficiaries") {
    await logSensitiveDataChange({
      user,
      action: `BENEFICIARIES_${decision}`,
      entity: "Member",
      entityId: request.memberId,
      oldValue: { beneficiaries: request.currentValue ?? null },
      newValue: decision === "APPROVED" ? { beneficiaries: request.proposedValue } : null,
      ipAddress: clientIp(req),
    });
  }

  return ok(updated);
}
