import { prisma } from "@/lib/prisma";
import { getActivePortalMember, unauthorized } from "@/lib/auth";
import { ensureMemberDocumentColumns } from "@/lib/provision";
import { documentFileResponse } from "@/lib/member-documents";
import { logIdorAttempt } from "@/lib/security-events";

// The member side of the vault's download proxy. The member id comes from the
// verified session and forms part of the lookup, so another member's document is
// not merely refused — as far as this route is concerned it does not exist, which
// is why the answer is 404 rather than 403.
export async function GET(req, { params }) {
  const member = await getActivePortalMember();
  if (!member) return unauthorized();
  const { id } = await params;
  const docId = Number(id);

  await ensureMemberDocumentColumns();
  const doc = Number.isInteger(docId)
    ? await prisma.memberDocument.findFirst({ where: { id: docId, memberId: member.id } })
    : null;
  if (!doc) {
    // The member still gets a 404 either way, but a document that exists and belongs
    // to somebody else is the case worth recording: it is someone walking the id
    // space rather than following a stale link.
    if (Number.isInteger(docId)) {
      const other = await prisma.memberDocument
        .findUnique({ where: { id: docId }, select: { memberId: true } })
        .catch(() => null);
      if (other && other.memberId !== member.id) {
        await logIdorAttempt({ member, pathname: `/api/portal/documents/${docId}/file`, resourceId: docId, ownerMemberId: other.memberId });
      }
    }
    return new Response("Document not found", {
      status: 404,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }

  return documentFileResponse(doc, { download: req.nextUrl.searchParams.get("download") === "1" });
}
