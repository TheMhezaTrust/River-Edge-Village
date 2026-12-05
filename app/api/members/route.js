import { prisma } from "@/lib/prisma";
import { guard, audit, verifyConfirmToken } from "@/lib/auth";
import { ok, bad, created } from "@/lib/api";
import { memberPrice } from "@/lib/member-totals";
import { ensureMemberRecordColumns } from "@/lib/provision";
import { MEMBER_CONTACT_SELECT, seesMemberFinancials } from "@/lib/popia";
import { REFUND_PAID_BY_OPTIONS } from "@/lib/member-refund-proofs";
import { parseCappedPagination, paged } from "@/lib/diode";

function normalizeBeneficiaries(input) {
  if (Array.isArray(input)) return input;
  try {
    const parsed = JSON.parse(input);
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  const [name, relation] = String(input).split(",").map((s) => s.trim());
  return name ? [{ name, relation: relation || "", share: "100%" }] : [];
}

function paymentStatus(price, totalPaid) {
  if (price === 0) return "NONE";
  if (totalPaid >= price) return "PAID";
  return totalPaid > 0 ? "PARTIAL" : "OUTSTANDING";
}

// The list never renders a password hash, the profile photo or the refund proof — the
// photo and the proof are each loaded from their own proxy route on the member's profile
// — so neither Blob URL leaves the server here. The archived list does show whether a
// proof exists, as a boolean rather than the link itself.
function withBalance(m) {
  const { password, photoUrl, refundProofUrl, ...safe } = m;
  const totalPaid = m.payments.reduce((s, p) => s + p.amount, 0);
  const price = memberPrice(m);
  const outstanding = Math.max(0, price - totalPaid);
  return {
    ...safe,
    price,
    totalPaid,
    outstandingBalance: outstanding,
    paymentStatus: paymentStatus(price, totalPaid),
    hasRefundProof: Boolean(refundProofUrl),
  };
}

// The payment-status filter needs the derived price and paid totals, and those are
// computed in JS by memberPrice() rather than in SQL. So the filter selects only the
// ids and the three numbers behind the two figures — no name, no contact detail, no
// ID number — works out which members match, and then fetches full rows for one page
// of the surviving ids. The response stays inside the cap whatever the filter is.
async function filterIdsByStatus(where, status) {
  const rows = await prisma.member.findMany({
    where,
    select: { id: true, purchasePrice: true, plots: { select: { price: true } }, payments: { select: { amount: true } } },
    orderBy: { fullName: "asc" },
  });
  return rows
    .filter((m) => {
      const price = memberPrice(m);
      const totalPaid = m.payments.reduce((s, p) => s + p.amount, 0);
      return paymentStatus(price, totalPaid) === status;
    })
    .map((m) => m.id);
}

// Paginated by design: no single response may carry more than MAX_PAGE_SIZE member
// rows, so the roster cannot be lifted in one request. Search, the archived flag and
// the payment-status filter are all resolved on the server, because a client-side
// filter over one page would only ever be a filter over that page.
export async function GET(req) {
  const { user, error } = await guard("members:view", { pathname: "/api/members", method: "GET" });
  if (error) return error;
  const sp = req.nextUrl.searchParams;
  const q = (sp.get("q") || "").trim();
  const { page, pageSize, skip, take } = parseCappedPagination(sp);

  // POPIA. A role that cannot see financials gets a contact list built from a
  // narrower query, not the full row with fields removed afterwards: the excluded
  // columns are never selected, so they cannot reach the response.
  if (!seesMemberFinancials(user)) {
    const where = { isArchived: false };
    // No idNumber term: searching on it would let the caller confirm an ID number
    // against a name, which is the one thing the projection exists to withhold. The
    // plot number is the opposite case — it is on screen, and finding who owns the erf
    // you are standing on is the reason this role has the tab at all.
    if (q) where.OR = [{ fullName: { contains: q } }, { email: { contains: q } }, { phone: { contains: q } }, { plots: { some: { number: { contains: q } } } }];
    const [contacts, total] = await Promise.all([
      prisma.member.findMany({ where, select: MEMBER_CONTACT_SELECT, orderBy: { fullName: "asc" }, skip, take }),
      prisma.member.count({ where }),
    ]);
    return ok(paged(contacts, { page, pageSize }, total));
  }

  // The active list hides archived members; ?archived=true returns only those.
  const archived = sp.get("archived") === "true";
  const where = { isArchived: archived };
  if (q) where.OR = [{ fullName: { contains: q } }, { email: { contains: q } }, { phone: { contains: q } }, { idNumber: { contains: q } }, { plots: { some: { number: { contains: q } } } }];
  // The client selects every Member column (purchaseDate, isArchived) and Plot.purchasedAt,
  // so on a cold start the columns have to exist before this query rather than merely
  // having been asked for.
  await ensureMemberRecordColumns();

  const status = (sp.get("status") || "ALL").toUpperCase();
  const filtered = status !== "ALL" ? await filterIdsByStatus(where, status) : null;

  const pageWhere = filtered ? { id: { in: filtered.slice(skip, skip + take) } } : where;
  const [rows, total] = await Promise.all([
    prisma.member.findMany({
      where: pageWhere,
      include: { plots: true, payments: true },
      orderBy: { fullName: "asc" },
      // With a status filter the id list is already sliced, so skip/take would cut
      // into it a second time.
      ...(filtered ? {} : { skip, take }),
    }),
    filtered ? Promise.resolve(filtered.length) : prisma.member.count({ where }),
  ]);

  // findMany({ id: { in: [...] } }) comes back in primary-key order, not the order
  // the ids were collected in, so the page is re-sorted to keep the A-Z listing.
  const ordered = filtered
    ? filtered.slice(skip, skip + take).map((id) => rows.find((r) => r.id === id)).filter(Boolean)
    : rows;

  return ok(paged(ordered.map(withBalance), { page, pageSize }, total));
}

export async function POST(req) {
  const { user, error } = await guard("members:manage");
  if (error) return error;
  try {
    const b = await req.json();
    if (!(await verifyConfirmToken(b.confirmToken))) {
      return bad("Password confirmation required or expired. Please try again.", 401);
    }
    if (!b.fullName || !b.email || !b.phone) return bad("Full name, email and phone are required");

    // An archived member is somebody who withdrew and was refunded, recorded directly
    // rather than created active and archived afterwards. The withdrawal date is required
    // for that path, and "paid by" must be one of the two entities that can issue a refund.
    // The proof of payment is NOT accepted here: it is uploaded straight to Blob and then
    // attached by a second, separately-confirmed PUT once the member has an id to file under.
    const isArchived = b.isArchived === true;
    let dateOfWithdrawal = null;
    let refundPaidBy = null;
    if (isArchived) {
      if (!b.dateOfWithdrawal) return bad("Date of withdrawal is required for an archived member.");
      const d = new Date(b.dateOfWithdrawal);
      if (Number.isNaN(d.getTime())) return bad("Date of withdrawal is not a valid date.");
      dateOfWithdrawal = d;
      if (!REFUND_PAID_BY_OPTIONS.includes(b.refundPaidBy)) {
        return bad("Choose which entity paid the refund.");
      }
      refundPaidBy = b.refundPaidBy;
    }

    await ensureMemberRecordColumns();
    const member = await prisma.member.create({
      data: {
        fullName: b.fullName,
        idNumber: b.idNumber || null,
        dateOfBirth: b.dateOfBirth || null,
        gender: b.gender || null,
        maritalStatus: b.maritalStatus || null,
        nationality: b.nationality || null,
        physicalAddress: b.physicalAddress || null,
        postalAddress: b.postalAddress || null,
        phone: b.phone,
        email: b.email.toLowerCase().trim(),
        purchasePrice: b.purchasePrice != null ? Number(b.purchasePrice) : null,
        paymentPlan: b.paymentPlan || null,
        beneficiaries: b.beneficiaries ? JSON.stringify(normalizeBeneficiaries(b.beneficiaries)) : null,
        notes: b.notes || null,
        isArchived,
        dateOfWithdrawal,
        refundPaidBy,
      },
    });
    if (b.plotId) {
      await prisma.plot.update({ where: { id: Number(b.plotId) }, data: { memberId: member.id, status: "SOLD" } });
    }
    await audit(user, isArchived ? "ARCHIVED_MEMBER_CREATED" : "MEMBER_CREATED", "Member", member.id, member.fullName);
    // The created row is returned without the password or any Blob URL, matching the list.
    const { password, photoUrl, refundProofUrl, ...safe } = member;
    return created({ ...safe, hasRefundProof: Boolean(refundProofUrl) });
  } catch (e) {
    return bad(e.code === "P2002" ? "A member with this email already exists" : e.message);
  }
}
