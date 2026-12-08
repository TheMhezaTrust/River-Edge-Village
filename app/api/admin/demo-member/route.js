import { put, del } from "@vercel/blob";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { guard, audit, verifyConfirmToken, getSuperAdminSession } from "@/lib/auth";
import { ok, bad } from "@/lib/api";
import { dateFmt } from "@/lib/format";
import { isBlobUrl, PDF_MIME } from "@/lib/member-documents";
import {
  ensureMemberAccessTables,
  ensureMemberRecordColumns,
  ensureMemberDocumentColumns,
  ensurePlotCertificateColumn,
} from "@/lib/provision";
import {
  DEMO_MEMBER,
  DEMO_MEMBER_EMAIL,
  DEMO_PLOT,
  DEMO_PLOT_NUMBER,
  DEMO_PAYMENT,
  demoCertificatePdf,
} from "@/lib/demo";

const CERTIFICATE_TITLE = "Certificate of Land Use";
const CERTIFICATE_FILE = "demo-certificate-of-land-use.pdf";

// The demonstration member: a training account the office can walk somebody through
// without opening a real member's records. Held behind the Main Administrator and a
// re-entered password, because it writes into a production database that holds the
// Trust's real roster.
//
// Re-running it is safe and is how the demonstration is reset: the member is matched
// on their reserved email, the plot on its reserved number, and the password and
// forced-change flag are written again, so the next login starts from "temporary
// password" once more.
//
// Nothing here is posted to the books. The payment row is created on its own, with no
// Income behind it, so no ledger entry, no journal lines and no jar allocation exist
// for it — the general ledger, trial balance, P&L, balance sheet, cash flow, the
// accountant's export and the jars are clean by construction rather than by filter.
// The handful of reports that read Payment or Member directly add the exclusions in
// lib/demo.js.
async function authorize(req) {
  const { user, error } = await guard("members:manage", { pathname: "/api/admin/demo-member", method: req.method });
  if (error) return { error };
  const admin = await getSuperAdminSession();
  if (!admin) return { error: bad("Only the Main Administrator can create or remove the demonstration member.", 403) };
  const token = req.method === "DELETE"
    ? req.nextUrl.searchParams.get("confirmToken")
    : (await req.json().catch(() => ({}))).confirmToken;
  if (!(await verifyConfirmToken(token))) {
    return { error: bad("Password confirmation required or expired. Please try again.", 401) };
  }
  return { user: admin };
}

export async function POST(req) {
  const { user, error } = await authorize(req);
  if (error) return error;

  await Promise.all([
    ensureMemberAccessTables(),
    ensureMemberRecordColumns(),
    ensureMemberDocumentColumns(),
    ensurePlotCertificateColumn(),
  ]);

  const project = await prisma.project.findFirst({ where: { slug: "river-edge" }, select: { id: true } });
  if (!project) return bad("The River Edge project is not on file, so the demonstration erf has nowhere to sit.");

  // The temporary password is re-hashed on every run and the forced-change flag is set
  // again with it: the first-login screen is the point of the demonstration, so it has
  // to be there each time.
  const password = await bcrypt.hash(DEMO_MEMBER.tempPassword, 10);
  const today = new Date();
  const memberData = {
    fullName: DEMO_MEMBER.fullName,
    idNumber: DEMO_MEMBER.idNumber,
    dateOfBirth: DEMO_MEMBER.dateOfBirth,
    gender: DEMO_MEMBER.gender,
    nationality: DEMO_MEMBER.nationality,
    phone: DEMO_MEMBER.phone,
    email: DEMO_MEMBER_EMAIL,
    beneficiaries: JSON.stringify(DEMO_MEMBER.beneficiaries),
    notes:
      "Demonstration account for training. Not a member of the Trust: the erf and the payment attached to it are excluded from every report, the ledger and the budget jars (lib/demo.js).",
    purchaseDate: today,
    isActive: true,
    isArchived: false,
    password,
    mustChangePassword: true,
  };

  const existingMember = await prisma.member.findUnique({
    where: { email: DEMO_MEMBER_EMAIL },
    select: { id: true },
  });
  const member = existingMember
    ? await prisma.member.update({ where: { id: existingMember.id }, data: memberData })
    : await prisma.member.create({ data: memberData });

  // Parked at 0,0 rather than in a free slot on the survey layout: every plot list and
  // the plan map exclude this erf, so it is never drawn, and a position on the layout
  // would imply it is part of the surveyed township.
  const plotData = {
    sizeSqm: DEMO_PLOT.sizeSqm,
    price: DEMO_PLOT.price,
    status: "SOLD",
    description: "Demonstration erf. Not part of the surveyed layout and not for sale.",
    x: 0,
    y: 0,
    memberId: member.id,
    purchasedAt: today,
    certificateIssuedAt: today,
  };
  const existingPlot = await prisma.plot.findFirst({
    where: { projectId: project.id, number: DEMO_PLOT_NUMBER },
    select: { id: true },
  });
  const plot = existingPlot
    ? await prisma.plot.update({ where: { id: existingPlot.id }, data: plotData })
    : await prisma.plot.create({ data: { number: DEMO_PLOT_NUMBER, projectId: project.id, ...plotData } });

  // Dated today on every run so the demonstration payment can never sit inside a
  // closed accounting period.
  const paymentData = {
    amount: DEMO_PAYMENT.amount,
    date: today,
    method: DEMO_PAYMENT.method,
    reference: DEMO_PAYMENT.reference,
    note:
      "Demonstration payment. Deliberately not posted to the ledger: there is no income row, no journal entry and no jar allocation behind it (lib/demo.js).",
    memberId: member.id,
    plotId: plot.id,
  };
  const existingPayment = await prisma.payment.findFirst({
    where: { memberId: member.id, reference: DEMO_PAYMENT.reference },
    select: { id: true },
  });
  const payment = existingPayment
    ? await prisma.payment.update({ where: { id: existingPayment.id }, data: paymentData })
    : await prisma.payment.create({ data: paymentData });

  const certificate = await writeCertificate(member, today, user.id);

  await audit(user, existingMember ? "DEMO_MEMBER_RESET" : "DEMO_MEMBER_CREATED", "Member", member.id, {
    email: DEMO_MEMBER_EMAIL,
    plotNumber: DEMO_PLOT_NUMBER,
    paymentId: payment.id,
    certificate: certificate.status,
  });

  return ok({
    reseeded: Boolean(existingMember),
    login: {
      email: DEMO_MEMBER_EMAIL,
      tempPassword: DEMO_MEMBER.tempPassword,
      firstSignInGoesTo: "/portal/password",
    },
    member: { id: member.id, fullName: member.fullName, mustChangePassword: member.mustChangePassword },
    beneficiaries: DEMO_MEMBER.beneficiaries,
    plot: { id: plot.id, number: plot.number, sizeSqm: plot.sizeSqm, price: plot.price, status: plot.status },
    payment: { id: payment.id, amount: payment.amount, method: payment.method, reference: payment.reference },
    certificate,
  });
}

// The sample certificate is generated here rather than uploaded: the vault only ever
// stores a Vercel Blob URL, and there is no file for the office to keep. A storage
// failure is reported and the rest of the demonstration still stands, because a member
// without a certificate is a state the portal already handles.
async function writeCertificate(member, issuedOn, uploadedById) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return { status: "skipped", reason: "Blob storage is not configured on this deployment." };
  }
  const pdf = demoCertificatePdf({
    memberName: member.fullName,
    idNumber: DEMO_MEMBER.idNumber,
    plotNumber: DEMO_PLOT_NUMBER,
    sizeSqm: DEMO_PLOT.sizeSqm,
    issuedOn: dateFmt(issuedOn),
  });
  try {
    const uploaded = await put(`member-documents/${member.id}/${CERTIFICATE_FILE}`, pdf, {
      access: "public",
      contentType: PDF_MIME,
      token: process.env.BLOB_READ_WRITE_TOKEN,
      allowOverwrite: true,
      addRandomSuffix: false,
    });
    if (!isBlobUrl(uploaded.url)) {
      return { status: "failed", reason: "Storage returned a location outside the vault." };
    }
    const sizeKb = Math.max(1, Math.round(pdf.length / 1024));
    const data = {
      title: CERTIFICATE_TITLE,
      category: "CERTIFICATE",
      filePath: uploaded.url,
      fileName: CERTIFICATE_FILE,
      sizeKb,
      uploadedById,
    };
    const existing = await prisma.memberDocument.findFirst({
      where: { memberId: member.id, fileName: CERTIFICATE_FILE },
      select: { id: true },
    });
    const doc = existing
      ? await prisma.memberDocument.update({ where: { id: existing.id }, data })
      : await prisma.memberDocument.create({ data: { memberId: member.id, ...data } });
    return { status: "uploaded", documentId: doc.id, title: doc.title, sizeKb };
  } catch (e) {
    return { status: "failed", reason: e.message };
  }
}

// Taking the demonstration out again. Explicit rather than left to the schema: the
// payment, vault and plot links to a member all restrict deletion, so the member row
// cannot go until they have.
export async function DELETE(req) {
  const { user, error } = await authorize(req);
  if (error) return error;

  await Promise.all([ensureMemberRecordColumns(), ensureMemberDocumentColumns()]);
  const member = await prisma.member.findUnique({
    where: { email: DEMO_MEMBER_EMAIL },
    select: { id: true, fullName: true },
  });
  if (!member) return ok({ removed: false, reason: "There is no demonstration member to remove." });

  const payments = await prisma.payment.findMany({
    where: { memberId: member.id },
    select: { id: true, income: { select: { id: true } } },
  });
  // A payment recorded through the ordinary Finance route would have an income row and
  // a ledger posting behind it, and those have to be reversed by the code that made
  // them. Refusing keeps this route from orphaning a journal entry.
  if (payments.some((p) => p.income)) {
    return bad(
      "A payment on this account was posted to the books. Delete it from Finance → Payment Tracking first, then remove the demonstration member.",
      409,
    );
  }

  const documents = await prisma.memberDocument.findMany({
    where: { memberId: member.id },
    select: { filePath: true },
  });
  // Scoped to the reserved number as well as to the account: a DEMO-001 that somehow
  // belongs to somebody else is not this route's to delete.
  const plot = await prisma.plot.findFirst({
    where: { number: DEMO_PLOT_NUMBER, memberId: member.id },
    select: { id: true },
  });

  await prisma.$transaction([
    prisma.payment.deleteMany({ where: { memberId: member.id } }),
    prisma.memberDocument.deleteMany({ where: { memberId: member.id } }),
    ...(plot ? [prisma.plot.delete({ where: { id: plot.id } })] : []),
    prisma.member.delete({ where: { id: member.id } }),
  ]);

  // Best-effort, after the rows have gone: access ends with the row, and an object
  // nobody holds a URL for is not a leak.
  for (const doc of documents) {
    try {
      if (isBlobUrl(doc.filePath)) await del(doc.filePath);
    } catch {
      // ignore
    }
  }

  await audit(user, "DEMO_MEMBER_REMOVED", "Member", member.id, {
    email: DEMO_MEMBER_EMAIL,
    paymentsRemoved: payments.length,
    documentsRemoved: documents.length,
    plotRemoved: plot ? DEMO_PLOT_NUMBER : null,
  });
  return ok({ removed: true, fullName: member.fullName, paymentsRemoved: payments.length, documentsRemoved: documents.length, plotRemoved: Boolean(plot) });
}
