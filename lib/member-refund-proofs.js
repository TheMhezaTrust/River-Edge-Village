// A withdrawn member's proof of payment (POP) for their refund. Like the certificate
// vault and the profile photo, the file itself lives in Vercel Blob and the stored URL
// is a permanent public link, so it never reaches a browser: JSON responses carry a
// hasRefundProof flag instead of the URL, and every download is streamed through a
// route that has already proved who is asking.

// The stored URL is fetched through the data diode allowlist as well as the isBlobUrl
// check below, so the two controls have to fail independently for a refund-proof row to
// point this server anywhere unexpected. See lib/diode.js.
import { isBlobUrl } from "./member-documents.js";
import { safeFetch } from "./diode.js";

// The POP can be a scanned receipt or a phone photo of one, so it accepts a PDF or the
// two image formats the rest of the app already handles. The cap is enforced here and in
// the signed token handed to the browser; the two have to agree.
export const REFUND_PROOF_PREFIX = "member-refund-proofs/";
export const MAX_REFUND_PROOF_BYTES = 15 * 1024 * 1024;
export const REFUND_PROOF_TYPES = ["application/pdf", "image/jpeg", "image/png"];
export const REFUND_PROOF_ACCEPT = "application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png";

// Which entity paid the refund back to the withdrawn member. A fixed pair rather than
// free text, so the detail view and any report always read the same two values.
export const REFUND_PAID_BY_OPTIONS = ["The Mheza Trust", "River Edge SA Co-operative"];

// The pathname a member's POP is uploaded to. The presigned token is scoped to this
// member's own folder, so a valid token cannot be borrowed to write elsewhere in the
// store. The original name is sanitised and kept (suffix) so the download reads sensibly.
export function refundProofPathname(memberId, file) {
  const safeName = String(file?.name || "proof").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80) || "proof";
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return `${REFUND_PROOF_PREFIX}${memberId}/${unique}-${safeName}`;
}

// The persisted URL must be a Vercel Blob URL inside *this* member's refund-proof folder.
// Checked before the column is written: without it, anyone who could write a member row
// could point the Trust's own download proxy at an arbitrary URL — or at another member's
// proof — and read back whatever it found.
export function isRefundProofUrl(url, memberId) {
  if (!isBlobUrl(url)) return false;
  try {
    return new URL(url).pathname.startsWith(`/${REFUND_PROOF_PREFIX}${memberId}/`);
  } catch {
    return false;
  }
}

// A file name ends up inside a header, so quotes, control characters and line breaks are
// replaced — a crafted name could otherwise add headers of its own. The basename here is
// already sanitised by refundProofPathname, but the proxy defends the header regardless.
function contentDisposition(kind, fileName) {
  const name = String(fileName || "refund-proof").replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_").trim() || "refund-proof";
  return `${kind}; filename="${name}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function plain(message, status) {
  return new Response(message, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// Streams the object back rather than redirecting the browser to the Blob URL, so the
// authorization that got this far is the authorization that serves the bytes. The content
// type comes from storage because the file may be a PDF or an image.
export async function refundProofFileResponse(url, { download = false } = {}) {
  if (!isBlobUrl(url)) {
    return plain("This proof of payment could not be opened. Please upload it again, or ask the Trust office for a copy.", 410);
  }
  const upstream = await safeFetch(url, { cache: "no-store" });
  if (!upstream.ok || !upstream.body) {
    return plain("The proof of payment could not be retrieved from storage. Please try again, or ask the Trust office for a copy.", 502);
  }
  let fileName = "refund-proof";
  try {
    fileName = decodeURIComponent(new URL(url).pathname.split("/").pop() || fileName);
  } catch {}
  const contentType = upstream.headers.get("content-type") || "application/octet-stream";
  const length = upstream.headers.get("content-length");
  return new Response(upstream.body, {
    headers: {
      "Content-Type": contentType,
      "Content-Disposition": contentDisposition(download ? "attachment" : "inline", fileName),
      // no-store rather than private: a financial receipt must not be left sitting in a
      // shared cache on its way to whoever is allowed to see it.
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...(length ? { "Content-Length": length } : {}),
    },
  });
}
