import { prisma } from "@/lib/prisma";
import { guard } from "@/lib/auth";
import { bad } from "@/lib/api";
import { ensureMemberRecordColumns } from "@/lib/provision";
import { refundProofFileResponse } from "@/lib/member-refund-proofs";

// Streams a withdrawn member's proof of payment back to whoever may see their financial
// detail. The Blob URL itself is never handed to the browser — it is read here, fetched
// through the data diode allowlist, and the bytes are piped through, so the authorization
// that got this far is the authorization that serves the file. Gated on finance:view, the
// same gate the withdrawal/refund section of the member detail view renders behind.
export async function GET(req, { params }) {
  const { error } = await guard("finance:view", { pathname: "/api/members/[id]/refund-proof", method: "GET" });
  if (error) return error;
  const { id } = await params;
  const memberId = Number(id);
  const download = req.nextUrl.searchParams.get("download") === "1";

  // The client selects Member.refundProofUrl, so on a cold start the column has to exist
  // before this query rather than merely having been asked for.
  await ensureMemberRecordColumns();
  const member = await prisma.member.findUnique({
    where: { id: memberId },
    select: { refundProofUrl: true },
  });
  if (!member) return bad("Member not found", 404);
  if (!member.refundProofUrl) return bad("No proof of payment has been filed for this member.", 404);

  return refundProofFileResponse(member.refundProofUrl, { download });
}
