import { prisma } from "@/lib/prisma";
import { guard, audit, verifyConfirmToken } from "@/lib/auth";
import { ok, bad, created } from "@/lib/api";
import { memberPrice } from "@/lib/member-totals";
import { ensureMemberRecordColumns } from "@/lib/provision";
import { MEMBER_CONTACT_SELECT, seesMemberFinancials } from "@/lib/popia";

function normalizeBeneficiaries(input) {
  if (Array.isArray(input)) return input;
  try {
    const parsed = JSON.parse(input);
    if (Array.isArray(parsed)) return parsed;
  } catch {}
  const [name, relation] = String(input).split(",").map((s) => s.trim());
  return name ? [{ name, relation: relation || "", share: "100%" }] : [];
}

// The list never renders a password hash or the profile photo — the photo is loaded
// from its own proxy route on the member's profile — so neither leaves the server here.
function withBalance(m) {
  const { password, photoUrl, ...safe } = m;
  const totalPaid = m.payments.reduce((s, p) => s + p.amount, 0);
  const price = memberPrice(m);
  const outstanding = Math.max(0, price - totalPaid);
  return {
    ...safe,
    price,
    totalPaid,
    outstandingBalance: outstanding,
    paymentStatus: price === 0 ? "NONE" : outstanding === 0 ? "PAID" : totalPaid > 0 ? "PARTIAL" : "OUTSTANDING",
  };
}

export async function GET(req) {
  const { user, error } = await guard("members:view");
  if (error) return error;
  const sp = req.nextUrl.searchParams;
  const q = (sp.get("q") || "").trim();

  // POPIA. A role that cannot see financials gets a contact list built from a
  // narrower query, not the full row with fields removed afterwards: the excluded
  // columns are never selected, so they cannot reach the response.
  if (!seesMemberFinancials(user)) {
    const where = { isArchived: false };
    // No idNumber term: searching on it would let the caller confirm an ID number
    // against a name, which is the one thing the projection exists to withhold.
    if (q) where.OR = [{ fullName: { contains: q } }, { email: { contains: q } }, { phone: { contains: q } }];
    const contacts = await prisma.member.findMany({
      where,
      select: MEMBER_CONTACT_SELECT,
      orderBy: { fullName: "asc" },
    });
    return ok(contacts);
  }

  // The active list hides archived members; ?archived=true returns only those.
  const archived = sp.get("archived") === "true";
  const where = { isArchived: archived };
  if (q) where.OR = [{ fullName: { contains: q } }, { email: { contains: q } }, { phone: { contains: q } }, { idNumber: { contains: q } }];
  // The client selects every Member column (purchaseDate, isArchived) and Plot.purchasedAt,
  // so on a cold start the columns have to exist before this query rather than merely
  // having been asked for.
  await ensureMemberRecordColumns();
  const members = await prisma.member.findMany({
    where,
    include: { plots: true, payments: true },
    orderBy: { fullName: "asc" },
  });
  return ok(members.map(withBalance));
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
      },
    });
    if (b.plotId) {
      await prisma.plot.update({ where: { id: Number(b.plotId) }, data: { memberId: member.id, status: "SOLD" } });
    }
    await audit(user, "MEMBER_CREATED", "Member", member.id, member.fullName);
    return created(member);
  } catch (e) {
    return bad(e.code === "P2002" ? "A member with this email already exists" : e.message);
  }
}
