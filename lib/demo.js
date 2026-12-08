import { TRUST } from "./contact.js";

// The demonstration member: one deliberately fake account so the office can walk a
// trainee through the member portal — including the forced password change on first
// login — without opening a real member's records or moving a real figure.
//
// Identified by reserved markers rather than an `isDemo` column. A column would have
// to be added to Member, Plot and Payment, and on Vercel every route is its own
// instance: a cold /api/portal/me could select the column before any provisioning
// route had created it, which takes the portal down for the 146 real members to make
// one demo row easier to find. A marker costs nothing at read time, needs no DDL, and
// makes removal a delete-by-value. The two markers below are the whole definition of
// "demo": the email and the erf number are reserved, so nothing else may use them.
export const DEMO_MEMBER_EMAIL = "mheza@demo.com";
export const DEMO_PLOT_NUMBER = "DEMO-001";

export const DEMO_MEMBER = {
  fullName: "Mheza Demo",
  email: DEMO_MEMBER_EMAIL,
  // Published on purpose. The account holds no real data and the first login is
  // forced to replace it, which is the very flow being demonstrated.
  tempPassword: "demo2026",
  idNumber: "9001015800081",
  dateOfBirth: "1990-01-01",
  gender: "Male",
  nationality: "South African",
  phone: "0000000000",
  beneficiaries: [{ name: "John Demo", idNumber: "0001010000088", relation: "Son", share: "100%" }],
};

export const DEMO_PLOT = {
  number: DEMO_PLOT_NUMBER,
  sizeSqm: 800,
  price: 75000,
};

export const DEMO_PAYMENT = {
  amount: 25000,
  method: "EFT",
  // The Trust's single reference format: plot number – buyer name.
  reference: `${DEMO_PLOT_NUMBER} – ${DEMO_MEMBER.fullName}`,
};

// Where-fragments, so every report excludes the demo rows the same way and none of
// them can drift. Spread into an existing `where`; the money reports keep the demo
// member out altogether, which is what keeps their R25,000 off the collected total.
export const NOT_DEMO_MEMBER = { email: { not: DEMO_MEMBER_EMAIL } };
export const NOT_DEMO_PLOT = { number: { not: DEMO_PLOT_NUMBER } };
export const NOT_DEMO_PAYMENT = { member: { email: { not: DEMO_MEMBER_EMAIL } } };

// A one-page PDF built by hand: the project has no PDF library and adding one to
// print a single sample certificate is not worth the dependency. Offsets are counted
// in bytes rather than characters, so the cross-reference table a PDF reader needs
// stays correct — which is also why the text is escaped and kept to ASCII.
function escapeText(value) {
  return String(value).replace(/[\\()]/g, (c) => `\\${c}`).replace(/[^\x20-\x7e]/g, "_");
}

export function demoCertificatePdf({ memberName, idNumber, plotNumber, sizeSqm, issuedOn }) {
  const line = (size, y, text, weight = "F1") =>
    `BT /${weight} ${size} Tf 1 0 0 1 60 ${y} Tm (${escapeText(text)}) Tj ET\n`;

  let stream = "";
  stream += line(9, 800, "SAMPLE - FOR TRAINING AND DEMONSTRATION ONLY. NOT A REAL CERTIFICATE.");
  stream += "0.6 w 60 792 m 535 792 l S\n";
  stream += line(20, 750, TRUST.legalName.toUpperCase());
  stream += line(10, 732, `Registration Number ${TRUST.registrationNumber}`);
  stream += line(16, 700, "CERTIFICATE OF LAND USE");
  stream += line(11, 676, "River Edge Rural Village - Portion 2 of Farm 970");
  stream += line(11, 640, `Issued to: ${memberName}`);
  stream += line(11, 622, `Identity Number: ${idNumber}`);
  stream += line(11, 604, `Erf: ${plotNumber}`);
  stream += line(11, 586, `Extent: ${sizeSqm} square metres`);
  stream += line(11, 568, `Date issued: ${issuedOn}`);
  stream += line(10, 528, "This sample document exists so that the member portal's download");
  stream += line(10, 512, "flow can be demonstrated. It confers no right of use, no title and");
  stream += line(10, 496, "no interest in any land, and it is not a record of the Trust.");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
    `<< /Length ${Buffer.byteLength(stream, "latin1")} >>\nstream\n${stream}endstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];

  let pdf = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((body, i) => {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefAt = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`;
  return Buffer.from(pdf, "latin1");
}
