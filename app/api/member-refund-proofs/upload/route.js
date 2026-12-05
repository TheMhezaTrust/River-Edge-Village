import { handleUploadPresigned } from "@vercel/blob/client";
import { issueSignedToken } from "@vercel/blob";
import { NextResponse } from "next/server";
import { getStaffSession, verifyConfirmToken, can } from "@/lib/auth";
import {
  REFUND_PROOF_PREFIX,
  MAX_REFUND_PROOF_BYTES,
  REFUND_PROOF_TYPES,
} from "@/lib/member-refund-proofs";

// The browser uploads the proof of payment straight to Vercel Blob; this route only hands
// out a short-lived, put-scoped token for one exact pathname, so the store's read/write
// token never reaches the client. The resulting URL is saved onto the member by a separate
// PUT /api/members/:id once the upload resolves — and that PUT re-checks the same password
// confirmation, so the file cannot be attached to a record without it.
export async function POST(request) {
  const session = await getStaffSession();
  // Parsed once here and handed to the SDK: a request body cannot be read twice.
  const body = await request.json().catch(() => ({}));

  try {
    const jsonResponse = await handleUploadPresigned({
      body,
      request,
      getSignedToken: async (pathname, clientPayload) => {
        // Creating an archived member and filing its refund proof are the same sensitive
        // action, so this is gated on the same permission as POST /api/members.
        if (!session || !can(session, "members:manage")) throw new Error("Unauthorized");

        let payload = {};
        try {
          payload = JSON.parse(clientPayload || "{}");
        } catch {
          payload = {};
        }

        if (!(await verifyConfirmToken(payload.confirmToken))) {
          throw new Error("Password confirmation required or expired. Please try again.");
        }

        // The file has to land in the folder of the member it is being uploaded for, so a
        // valid token cannot be borrowed to write elsewhere in the store.
        const memberId = Number(payload.memberId);
        const prefix = `${REFUND_PROOF_PREFIX}${memberId}/`;
        if (!Number.isInteger(memberId) || !pathname.startsWith(prefix)) {
          throw new Error("That upload does not belong to this member.");
        }

        // The signed token also restricts the content type, so this is the check the
        // uploader actually reads: a clear message rather than a rejected PUT later.
        if (!/\.(pdf|jpe?g|png)$/i.test(pathname.slice(prefix.length))) {
          throw new Error("Only a PDF, JPG or PNG can be uploaded as proof of payment.");
        }

        const token = await issueSignedToken({
          token: process.env.BLOB_READ_WRITE_TOKEN,
          storeId: process.env.BLOB_STORE_ID,
          pathname,
          operations: ["put"],
          allowedContentTypes: REFUND_PROOF_TYPES,
          maximumSizeInBytes: MAX_REFUND_PROOF_BYTES,
        });

        return {
          token,
          urlOptions: {
            allowedContentTypes: REFUND_PROOF_TYPES,
            maximumSizeInBytes: MAX_REFUND_PROOF_BYTES,
          },
        };
      },
    });

    return NextResponse.json(jsonResponse);
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
}
