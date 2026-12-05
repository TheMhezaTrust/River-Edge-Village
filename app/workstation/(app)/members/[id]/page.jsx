"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { api } from "@/lib/api-client";
import { useFetch, PageHeader, LoadingBlock, ErrorBlock, ConfirmButton } from "@/components/ws/common";
import { usePermissions, ReadOnlyNote } from "@/components/ws/permissions";
import { Modal, Field, StatusPill, Alert } from "@/components/ui";
import PortalAccessPanel from "@/components/ws/PortalAccessPanel";
import CertificateVault from "@/components/ws/CertificateVault";
import PaymentAuditLog from "@/components/ws/PaymentAuditLog";
import { ApprovalGateProvider, useFinanceWrite, withConfirmToken, withConfirmBody } from "@/components/ws/finance/ApprovalGate";
import MemberBeneficiaries from "@/components/ws/MemberBeneficiaries";
import { zarFull, dateFmt, METHOD_LABELS } from "@/lib/format";

const today = () => new Date().toISOString().slice(0, 10);
// A DateTime arrives as an ISO string; a date input wants "YYYY-MM-DD".
const dateInput = (d) => (d ? new Date(d).toISOString().slice(0, 10) : "");

// Payments captured before the income ledger was linked to them cannot be matched to
// their income row reliably, so a correction moves one side and not the other.
const UNSYNCED_INCOME =
  "This payment was captured before payments were linked to the income ledger, so its income record could not be updated automatically. Correct it by hand under Finance → Income so the cashflow report matches this statement.";

// Correcting a payment is a money-moving write, so it runs through the same
// dual-authorisation gate the Finance module uses: applied on an approver's password,
// lodged for approval for everybody else. The provider has to sit above the page
// because the page itself calls the gate.
export default function MemberDetailPage() {
  return (
    <ApprovalGateProvider>
      <MemberDetailInner />
    </ApprovalGateProvider>
  );
}

function MemberDetailInner() {
  const { id } = useParams();
  const { can } = usePermissions();
  const { submit: gated } = useFinanceWrite();
  const canEditMember = can("members:manage");
  const canRecordPayment = can("finance:manage");
  const canEditPlots = can("plots:manage");
  // A maker may ask for a correction even though they may not apply one.
  const canCorrectPayments = can("payments:correct") || can("finance:propose");
  const canManageDocuments = can("documents:manage");
  // POPIA: the gate lib/popia.js reduces the API response on. Without it the payload
  // holds name, phone, email and plots only, so the full profile below cannot render
  // even if it were reached — and it is not reached, because the reduced view returns
  // before any of the totals, entitlement or payment sections are touched.
  const seesFinancials = can("finance:view");
  const { data: member, loading, error, reload } = useFetch(`/api/members/${id}`);
  const [payOpen, setPayOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [payForm, setPayForm] = useState({ amount: "", method: "EFT", reference: "", note: "", plotId: "", date: today() });
  const [editForm, setEditForm] = useState(null);
  const [plotForm, setPlotForm] = useState(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [available, setAvailable] = useState(null);
  const [payEditForm, setPayEditForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState(null);
  const [notice, setNotice] = useState(null);

  if (loading && !member) return <LoadingBlock label="Loading member…" />;
  if (error) return <ErrorBlock message={error} />;
  if (!member) return null;

  if (!seesFinancials) {
    return (
      <div className="space-y-6">
        <PageHeader
          title={member.fullName}
          subtitle="Contact details and plot number only"
          actions={<Link href="/workstation/members" className="btn-ghost btn-sm">← All members</Link>}
        />

        <ReadOnlyNote label="this member's contact details" />

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="card p-6">
            <h2 className="font-bold text-gray-900 mb-4">Contact Details</h2>
            <dl className="space-y-2.5 text-sm">
              {[["Client Name", member.fullName], ["Cell Number", member.phone], ["Email Address", member.email]].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-gray-500 shrink-0">{k}</dt>
                  <dd className="text-gray-900 font-medium text-right break-all">{v || "-"}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="card p-6">
            <h2 className="font-bold text-gray-900 mb-4">Plot Number</h2>
            {member.plots?.length ? (
              <div className="space-y-3">
                {member.plots.map((p) => (
                  <div key={p.id} className="rounded-lg bg-gray-50 border border-gray-200 p-3 text-sm">
                    <div className="flex justify-between">
                      <span className="font-semibold text-forest-700">Plot {p.number}{p.block ? ` (Block ${p.block})` : ""}</span>
                      <StatusPill status={p.status} />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-gray-500">No plot assigned.</p>
            )}
          </div>
        </div>

        <p className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-xs leading-relaxed text-gray-600">
          Identity, address, beneficiary, price, payment and balance records are restricted under POPIA and are
          not shown to this role. Ask the Administrator if you need them.
        </p>
      </div>
    );
  }

  const price = member.price ?? 0;
  const progress = price > 0 ? Math.min(100, Math.round((member.totalPaid / price) * 100)) : 0;
  const plotsSum = (member.plots || []).reduce((s, p) => s + (p.price || 0), 0);
  // A member-level price override masks the sum of the plot prices everywhere the
  // balance is shown, so the admin has to be told it is in force before editing plots.
  const priceOverridden = member.purchasePrice != null;
  // Which plots the payments cover, worked out server-side by the same function the
  // member's own portal uses, so the two screens cannot disagree.
  const entitlement = member.entitlement;

  async function recordPayment(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      await api.post(`/api/members/${id}/payments`, payForm);
      setPayOpen(false);
      setPayForm({ amount: "", method: "EFT", reference: "", note: "", plotId: "", date: today() });
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function openEdit() {
    setFormError(null);
    setEditForm({
      fullName: member.fullName || "", idNumber: member.idNumber || "", phone: member.phone || "",
      email: member.email || "", physicalAddress: member.physicalAddress || "", postalAddress: member.postalAddress || "",
      dateOfBirth: member.dateOfBirth || "", gender: member.gender || "", maritalStatus: member.maritalStatus || "",
      nationality: member.nationality || "South African",
      purchasePrice: member.purchasePrice ?? "", purchaseDate: dateInput(member.purchaseDate),
      paymentPlan: member.paymentPlan || "", notes: member.notes || "",
    });
    setEditOpen(true);
  }

  async function saveEdit(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      await api.put(`/api/members/${id}`, editForm);
      setEditOpen(false);
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function openPlotEdit(p) {
    setFormError(null);
    setPlotForm({
      id: p.id, number: p.number, originalNumber: p.number, block: p.block || "",
      sizeSqm: p.sizeSqm, price: p.price ?? "", purchasedAt: dateInput(p.purchasedAt),
    });
  }

  async function savePlot(e) {
    e.preventDefault();
    setBusy(true);
    setFormError(null);
    try {
      await api.put(`/api/plots/${plotForm.id}`, {
        number: plotForm.number,
        block: plotForm.block || null,
        sizeSqm: Number(plotForm.sizeSqm),
        price: Number(plotForm.price),
        purchasedAt: plotForm.purchasedAt || null,
      });
      setPlotForm(null);
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function unassignPlot(p) {
    setBusy(true);
    setFormError(null);
    try {
      await api.put(`/api/plots/${p.id}`, { memberId: null });
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function openAssign() {
    setAssignOpen(true);
    setAvailable(null);
    setFormError(null);
    try {
      setAvailable(await api.get("/api/plots?status=AVAILABLE"));
    } catch (err) {
      setFormError(err.message);
    }
  }

  async function assignPlot(plotId) {
    setBusy(true);
    setFormError(null);
    try {
      await api.put(`/api/plots/${plotId}`, { memberId: Number(id) });
      setAssignOpen(false);
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function openPayEdit(p) {
    setFormError(null);
    setPayEditForm({
      id: p.id, amount: p.amount, date: dateInput(p.date), method: p.method,
      reference: p.reference || "", note: p.note || "", plotId: p.plotId ?? "",
    });
  }

  async function submitPayEdit(e) {
    e.preventDefault();
    setFormError(null);
    setBusy(true);
    const form = payEditForm;
    const body = {
      amount: Number(form.amount),
      date: form.date,
      method: form.method,
      reference: form.reference,
      note: form.note,
      plotId: form.plotId,
    };
    try {
      const res = await gated((token) => api.put(`/api/payments/${form.id}`, withConfirmBody(body, token)));
      if (res === null) return; // approver cancelled the password prompt
      setPayEditForm(null);
      if (!res.queued && res.incomeSynced === false) setNotice(UNSYNCED_INCOME);
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function deletePayment(p) {
    setFormError(null);
    setBusy(true);
    try {
      const res = await gated((token) => api.del(withConfirmToken(`/api/payments/${p.id}`, token)));
      if (res === null) return;
      if (!res.queued && res.incomeSynced === false) setNotice(UNSYNCED_INCOME);
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title={member.fullName}
        subtitle={`${member.purchaseDate ? `Joined ${dateFmt(member.purchaseDate)}` : `Member since ${dateFmt(member.createdAt)}`} · ${member.email} · ${member.phone}`}
        actions={
          <>
            <Link href="/workstation/members" className="btn-ghost btn-sm">← All members</Link>
            <Link href={`/workstation/preview/${member.id}`} className="btn-outline btn-sm">👁 View as Member</Link>
            {canEditMember && <button className="btn-outline btn-sm" onClick={openEdit}>Edit</button>}
            {canRecordPayment && <button className="btn-primary btn-sm" onClick={() => setPayOpen(true)}>💵 Record Payment</button>}
          </>
        }
      />

      {!canEditMember && !canRecordPayment && <ReadOnlyNote label="this member's record" />}
      {notice && <Alert type="info" onClose={() => setNotice(null)}>{notice}</Alert>}
      {formError && !plotForm && !payEditForm && !editOpen && !payOpen && !assignOpen && (
        <Alert type="error" onClose={() => setFormError(null)}>{formError}</Alert>
      )}

      {/* Withdrawal & refund. Only an archived member has these, and this whole view is
          already behind finance:view — the same gate the proof-of-payment proxy uses, so
          whoever can read this card can open the receipt and nobody else can. The Blob URL
          never comes here: the API sent hasRefundProof, and the links stream through the
          proxy after it re-checks who is asking. */}
      {member.isArchived && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-amber-900">Archived — withdrawn &amp; refunded</h2>
            <span className="rounded-full bg-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-900">Archived</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-amber-800">
            This member has withdrawn and been refunded, so they are kept on file but hidden from the active list.
          </p>
          <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-amber-800">Date of withdrawal</dt>
              <dd className="font-semibold text-amber-900">{dateFmt(member.dateOfWithdrawal)}</dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-amber-800">Refund paid by</dt>
              <dd className="font-semibold text-amber-900">{member.refundPaidBy || "-"}</dd>
            </div>
          </dl>
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-amber-200 pt-3 text-sm">
            <span className="text-amber-800">Proof of payment:</span>
            {member.hasRefundProof ? (
              <>
                <a href={`/api/members/${id}/refund-proof`} target="_blank" rel="noreferrer" className="btn-outline btn-sm">View receipt</a>
                <a href={`/api/members/${id}/refund-proof?download=1`} className="btn-ghost btn-sm">Download</a>
              </>
            ) : (
              <span className="text-amber-800">not filed</span>
            )}
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Personal + plot */}
        <div className="space-y-6">
          <div className="card p-6">
            {member.photoUrl && (
              <div className="mb-4 flex justify-center">
                <div className="h-24 w-24 overflow-hidden rounded-full border border-gray-200 bg-gray-100">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`/api/members/${id}/photo`} alt={`${member.fullName} profile photo`} className="h-full w-full object-cover" />
                </div>
              </div>
            )}
            <h2 className="font-bold text-gray-900 mb-4">Personal Information</h2>
            <dl className="space-y-2.5 text-sm">
              {[
                ["ID Number", member.idNumber],
                ["Date of Birth", member.dateOfBirth],
                ["Gender", member.gender],
                ["Marital Status", member.maritalStatus],
                ["Nationality", member.nationality],
                ["Date Joined", member.purchaseDate ? dateFmt(member.purchaseDate) : null],
                ["Physical Address", member.physicalAddress],
                ["Postal Address", member.postalAddress],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-gray-500 shrink-0">{k}</dt>
                  <dd className="text-gray-900 font-medium text-right">{v || "-"}</dd>
                </div>
              ))}
            </dl>
          </div>

          <div className="card p-6">
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="font-bold text-gray-900">Plot Information</h2>
              {canEditPlots && (
                <button className="btn-outline btn-sm" disabled={busy} onClick={openAssign}>Assign a plot</button>
              )}
            </div>
            {member.plots?.length ? (
              <div className="space-y-3">
                {member.plots.map((p) => (
                  <div key={p.id} className="rounded-lg bg-gray-50 border border-gray-200 p-3 text-sm">
                    <div className="flex justify-between">
                      <Link href="/workstation/plots" className="font-semibold text-forest-700 hover:underline">Plot {p.number}{p.block ? ` (Block ${p.block})` : ""}</Link>
                      <StatusPill status={p.status} />
                    </div>
                    <div className="mt-1.5 flex justify-between text-gray-500"><span>Size</span><span className="font-medium text-gray-900">{p.sizeSqm}m²</span></div>
                    <div className="flex justify-between text-gray-500"><span>Price</span><span className="font-medium text-gray-900">{zarFull(p.price)}</span></div>
                    <div className="flex justify-between text-gray-500"><span>Purchased</span><span className="font-medium text-gray-900">{p.purchasedAt ? dateFmt(p.purchasedAt) : "Not recorded"}</span></div>
                    {canEditPlots && (
                      <div className="mt-2.5 flex justify-end gap-2 border-t border-gray-200 pt-2.5">
                        <ConfirmButton
                          label="Unassign"
                          className="btn-ghost btn-sm"
                          confirmText={`Remove Plot ${p.number} from ${member.fullName}? It becomes available again and their balance drops by ${zarFull(p.price)}.`}
                          onConfirm={() => unassignPlot(p)}
                        />
                        <button className="btn-outline btn-sm" disabled={busy} onClick={() => openPlotEdit(p)}>Edit plot</button>
                      </div>
                    )}
                  </div>
                ))}
                <div className="flex justify-between text-sm pt-1">
                  <span className="text-gray-500">{priceOverridden ? "Plot prices add up to" : `Total (${member.plots.length} plot(s))`}</span>
                  <span className="font-bold text-gray-900">{zarFull(priceOverridden ? plotsSum : price)}</span>
                </div>
                {priceOverridden && (
                  <>
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">Charged (member override)</span>
                      <span className="font-bold text-amber-700">{zarFull(price)}</span>
                    </div>
                    <p className="mt-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                      A purchase price of <strong>{zarFull(member.purchasePrice)}</strong> is set on the member
                      record itself, so it — not the plot prices above — is what every balance is calculated
                      from. Clear the Purchase Price field under Edit to go back to using the plot prices.
                    </p>
                  </>
                )}
              </div>
            ) : (
              <p className="text-sm text-gray-500">
                No plot assigned.{canEditPlots ? " Use Assign a plot to attach an available erf." : ""}
              </p>
            )}

            <div className="mt-5 pt-4 border-t border-gray-100">
              <div className="flex justify-between text-sm mb-1">
                <span className="text-gray-600 font-medium">Payment progress</span>
                <span className="font-bold text-forest-700">{progress}%</span>
              </div>
              <div className="h-2.5 rounded-full bg-gray-200 overflow-hidden">
                <div className="h-full bg-forest-600 rounded-full" style={{ width: `${progress}%` }} />
              </div>
              <div className="mt-2 flex justify-between text-xs text-gray-500">
                <span>Paid: <strong>{zarFull(member.totalPaid)}</strong></span>
                <span>Balance: <strong className={member.outstandingBalance > 0 ? "text-red-600" : ""}>{zarFull(member.outstandingBalance)}</strong></span>
              </div>
            </div>

            {entitlement && entitlement.plotCount > 0 && (
              <div className="mt-5 rounded-lg border border-gray-200 bg-gray-50 p-4 shadow-sm sm:p-6">
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-sm font-bold text-gray-900">Plot usage entitlement</h3>
                  <span className="shrink-0 text-sm font-bold text-forest-700">
                    {entitlement.unlockedCount} of {entitlement.plotCount} plots
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
                  What this member may build on or use, worked out from the {zarFull(entitlement.totalPaid)} they have
                  paid. Plots are costed{" "}
                  {entitlement.usesOverride
                    ? `at ${zarFull(entitlement.effectivePerPlot)} each — the ${zarFull(member.purchasePrice)} override divided across their ${entitlement.plotCount} plots —`
                    : "at their own prices"}{" "}
                  and taken oldest purchase first; the first plot the payments do not cover is locked, and so is every
                  plot after it.
                </p>
                <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
                  Each plot then shows one positive figure: in green, the funds left over once that plot is paid for; in
                  orange, what is still needed before it unlocks — which also clears every locked plot above it. No
                  negative balances are shown.
                </p>

                {/* This card sits in a one-third-width column, so a six-column table cannot
                    fit it without overlapping. Each plot is a ledger row instead: the badge
                    on the right, then label/value lines that can only ever wrap between
                    rows, never into each other. */}
                <ul className="mt-4 space-y-2">
                  {entitlement.plots.map((p) => (
                    <li key={p.id} className="rounded-md border border-gray-200 bg-white p-3">
                      <div className="flex items-start justify-between gap-2">
                        <p className="min-w-0 text-sm font-semibold text-gray-900">
                          <span className="mr-1.5 text-xs font-normal text-gray-400">{p.order}.</span>
                          Plot {p.number}
                          {p.block && <span className="font-normal text-gray-500"> · Block {p.block}</span>}
                        </p>
                        <span className="shrink-0">
                          <StatusPill status={p.unlocked ? "UNLOCKED" : "LOCKED"} />
                        </span>
                      </div>
                      <div className="mt-2 space-y-1 border-t border-gray-100 pt-2 text-xs">
                        <div className="flex justify-between gap-3">
                          <span className="shrink-0 text-gray-500">Purchased</span>
                          <span className="text-right font-medium text-gray-900">
                            <span className="block whitespace-nowrap">
                              {p.purchasedAt
                                ? dateFmt(p.purchasedAt)
                                : member.purchaseDate
                                  ? dateFmt(member.purchaseDate)
                                  : "Not recorded"}
                            </span>
                            {!p.dated && member.purchaseDate && (
                              <span className="block text-[10px] font-normal text-gray-400">from member record</span>
                            )}
                          </span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="shrink-0 text-gray-500">Costed at</span>
                          <span className="text-right font-medium tabular-nums whitespace-nowrap text-gray-900">
                            {zarFull(p.effectivePrice)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-3">
                          <span className="shrink-0 text-gray-500">Status / Remaining Funds</span>
                          <span
                            className={`min-w-0 text-right font-semibold tabular-nums ${p.unlocked ? "text-forest-700" : "text-sunset-600"}`}
                          >
                            {p.unlocked ? `${zarFull(p.remaining)} remaining` : `Needs ${zarFull(p.shortfall)} more`}
                          </span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>

                {entitlement.undatedCount > 0 && (
                  <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                    {entitlement.undatedCount} of these plots has no purchase date of its own, so the order above falls
                    back to{member.purchaseDate ? " the member's recorded purchase date and then" : ""} plot number —
                    and the order is what decides which plots are locked. Set the date under Edit plot to make it
                    certain.
                  </p>
                )}
              </div>
            )}
          </div>

          <MemberBeneficiaries
            memberId={member.id}
            memberName={member.fullName}
            beneficiaries={member.beneficiaries}
            canManage={canEditMember}
            onSaved={reload}
          />

          <PortalAccessPanel member={member} canManage={canEditMember} reload={reload} />
        </div>

        {/* Payments + documents + notes */}
        <div className="lg:col-span-2 space-y-6">
          <div className="card overflow-hidden">
            <div className="px-6 py-4 border-b border-gray-200 flex justify-between items-center">
              <h2 className="font-bold text-gray-900">Payment History</h2>
              <span className="text-sm text-gray-500">{member.payments.length} payment(s)</span>
            </div>
            {member.payments.length === 0 ? (
              <p className="p-6 text-sm text-gray-500">No payments recorded.</p>
            ) : (
              <table className="table-base">
                <thead>
                  <tr>
                    <th>Date</th><th>Note</th><th>Method</th><th>Reference</th>
                    <th className="text-right">Amount</th>
                    {canCorrectPayments && <th className="text-right">Correct</th>}
                  </tr>
                </thead>
                <tbody>
                  {member.payments.map((p) => (
                    <tr key={p.id}>
                      <td className="whitespace-nowrap">{dateFmt(p.date)}</td>
                      <td>{p.note || "-"}</td>
                      <td>{METHOD_LABELS[p.method] || p.method}</td>
                      <td className="font-mono text-xs text-gray-500">{p.reference || "-"}</td>
                      <td className="text-right font-bold text-forest-700 whitespace-nowrap">{zarFull(p.amount)}</td>
                      {canCorrectPayments && (
                        <td className="whitespace-nowrap text-right">
                          <button className="btn-ghost btn-sm" disabled={busy} onClick={() => openPayEdit(p)}>Edit</button>
                          <button
                            className="btn-ghost btn-sm text-red-600"
                            disabled={busy}
                            onClick={() => {
                              if (window.confirm(`${zarFull(p.amount)} received on ${dateFmt(p.date)}${p.reference ? ` (reference ${p.reference})` : ""} will be removed from this member's statement and from the Trust's income records. This cannot be undone.`)) {
                                deletePayment(p);
                              }
                            }}
                          >
                            Delete
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {canCorrectPayments && member.payments.length > 0 && (
              <p className="border-t border-gray-100 px-6 py-3 text-xs text-gray-500">
                Editing or deleting a past payment rewrites the Trust&rsquo;s recorded income, so no one person can do it
                alone: a designated Financial Approver confirms with their password and the change lands, anybody else
                lodges it for an approver to accept or decline.
              </p>
            )}
          </div>

          <CertificateVault memberId={member.id} memberName={member.fullName} canManage={canManageDocuments} />

          {canCorrectPayments && (
            <div className="card overflow-hidden">
              <div className="px-6 py-4 border-b border-gray-200">
                <h2 className="font-bold text-gray-900">Payment Edit Audit Log</h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Every correction and deletion of this member's recorded payments, with who made it and what changed.
                </p>
              </div>
              <PaymentAuditLog memberId={member.id} plots={member.plots || []} />
            </div>
          )}

          <div className="card p-6">
            <h2 className="font-bold text-gray-900 mb-2">Notes</h2>
            <p className="text-sm text-gray-600 whitespace-pre-wrap">{member.notes || "No notes yet. Use Edit to add notes about this member."}</p>
          </div>
        </div>
      </div>

      {/* Record payment modal */}
      <Modal open={payOpen} onClose={() => setPayOpen(false)} title={`Record Payment — ${member.fullName}`}>
        {formError && <div className="mb-3"><Alert type="error">{formError}</Alert></div>}
        <form onSubmit={recordPayment} className="space-y-4">
          <Field label="Amount (R)" required><input className="input" type="number" min="1" step="0.01" required value={payForm.amount} onChange={(e) => setPayForm((f) => ({ ...f, amount: e.target.value }))} /></Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Date"><input className="input" type="date" value={payForm.date} onChange={(e) => setPayForm((f) => ({ ...f, date: e.target.value }))} /></Field>
            <Field label="Method">
              <select className="input" value={payForm.method} onChange={(e) => setPayForm((f) => ({ ...f, method: e.target.value }))}>
                {Object.entries(METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
          </div>
          {member.plots?.length > 1 && (
            <Field label="Apply to plot">
              <select className="input" value={payForm.plotId} onChange={(e) => setPayForm((f) => ({ ...f, plotId: e.target.value }))}>
                <option value="">Unallocated (general payment)</option>
                {member.plots.map((p) => <option key={p.id} value={p.id}>Plot {p.number}{p.block ? ` (Block ${p.block})` : ""}</option>)}
              </select>
            </Field>
          )}
          <Field label="Bank Reference"><input className="input" value={payForm.reference} onChange={(e) => setPayForm((f) => ({ ...f, reference: e.target.value }))} placeholder={`${member.plots?.[0]?.number || "000"} – ${member.fullName}`} /></Field>
          <Field label="Note"><input className="input" value={payForm.note} onChange={(e) => setPayForm((f) => ({ ...f, note: e.target.value }))} placeholder="e.g. Instalment 7/12" /></Field>
          <button type="submit" className="btn-primary w-full" disabled={busy}>{busy ? "Saving…" : "Record Payment"}</button>
        </form>
      </Modal>

      {/* Edit modal */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title="Edit Member" wide>
        {editForm && (
          <form onSubmit={saveEdit} className="grid gap-4 sm:grid-cols-2">
            {formError && <div className="sm:col-span-2"><Alert type="error">{formError}</Alert></div>}
            {[
              ["fullName", "Full Name", "text", true], ["idNumber", "ID Number", "text"], ["phone", "Phone", "text", true],
              ["email", "Email", "email", true], ["physicalAddress", "Physical Address", "text"], ["postalAddress", "Postal Address", "text"],
            ].map(([key, label, type, req]) => (
              <Field key={key} label={label} required={req}>
                <input className="input" type={type} required={req} value={editForm[key]} onChange={(e) => setEditForm((f) => ({ ...f, [key]: e.target.value }))} />
              </Field>
            ))}
            <Field label="Date of Birth">
              <input className="input" type="date" value={editForm.dateOfBirth} onChange={(e) => setEditForm((f) => ({ ...f, dateOfBirth: e.target.value }))} />
            </Field>
            <Field label="Gender">
              <select className="input" value={editForm.gender} onChange={(e) => setEditForm((f) => ({ ...f, gender: e.target.value }))}>
                <option value="">-</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </select>
            </Field>
            <Field label="Marital Status">
              <select className="input" value={editForm.maritalStatus} onChange={(e) => setEditForm((f) => ({ ...f, maritalStatus: e.target.value }))}>
                <option value="">-</option>
                <option value="Single">Single</option>
                <option value="Married">Married</option>
                <option value="Widowed">Widowed</option>
                <option value="Divorced">Divorced</option>
              </select>
            </Field>
            <Field label="Nationality">
              <input className="input" type="text" value={editForm.nationality} placeholder="South African" onChange={(e) => setEditForm((f) => ({ ...f, nationality: e.target.value }))} />
            </Field>
            <Field label="Date Joined / Date of Purchase">
              <input className="input" type="date" value={editForm.purchaseDate} onChange={(e) => setEditForm((f) => ({ ...f, purchaseDate: e.target.value }))} />
            </Field>
            <Field label="Payment Plan">
              <select className="input" value={editForm.paymentPlan} onChange={(e) => setEditForm((f) => ({ ...f, paymentPlan: e.target.value }))}>
                <option value="">-</option><option value="FULL">Full payment</option><option value="PLAN_6">6 months</option><option value="PLAN_12">12 months</option><option value="PLAN_24">24 months</option>
              </select>
            </Field>
            <Field label="Purchase Price Override (R)" className="sm:col-span-2">
              <input className="input" type="number" min="0" step="0.01" value={editForm.purchasePrice} onChange={(e) => setEditForm((f) => ({ ...f, purchasePrice: e.target.value }))} />
              <p className="mt-1.5 text-xs leading-relaxed text-gray-500">
                {priceOverridden
                  ? `In force at ${zarFull(member.purchasePrice)}. This replaces the sum of the plot prices (${zarFull(plotsSum)}) everywhere the balance is shown. Clear the field to remove the override.`
                  : `Leave empty to charge the sum of this member's plot prices (${zarFull(plotsSum)}). Set a figure only when the signed contract differs from the plot prices on record.`}
              </p>
            </Field>
            <Field label="Notes" className="sm:col-span-2">
              <textarea className="input" rows={3} value={editForm.notes} onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))} />
            </Field>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setEditOpen(false)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save Changes"}</button>
            </div>
          </form>
        )}
      </Modal>

      {/* Correct one erf against the signed contract */}
      <Modal open={Boolean(plotForm)} onClose={() => setPlotForm(null)} title={plotForm ? `Edit Plot ${plotForm.originalNumber}` : "Edit Plot"}>
        {plotForm && (
          <form onSubmit={savePlot} className="space-y-4">
            {formError && <Alert type="error">{formError}</Alert>}
            {plotForm.number !== plotForm.originalNumber && (
              <Alert type="info">
                Changing the plot number moves this erf away from its position on the survey-plan layout, and
                breaks the <strong>Plot Number – Buyer Name</strong> bank reference convention (T&amp;C 6.4) for
                every payment already recorded against it.
              </Alert>
            )}
            <div className="grid grid-cols-2 gap-4">
              <Field label="Plot Number" required>
                <input className="input" required value={plotForm.number} onChange={(e) => setPlotForm((f) => ({ ...f, number: e.target.value }))} />
              </Field>
              <Field label="Block">
                <input className="input" value={plotForm.block} placeholder="A" onChange={(e) => setPlotForm((f) => ({ ...f, block: e.target.value }))} />
              </Field>
              <Field label="Size (m²)" required>
                <input className="input" type="number" min="1" required value={plotForm.sizeSqm} onChange={(e) => setPlotForm((f) => ({ ...f, sizeSqm: e.target.value }))} />
              </Field>
              <Field label="Purchase Price (R)" required>
                <input className="input" type="number" min="0" step="0.01" required value={plotForm.price} onChange={(e) => setPlotForm((f) => ({ ...f, price: e.target.value }))} />
              </Field>
            </div>
            <Field label="Date of Purchase">
              <input className="input" type="date" value={plotForm.purchasedAt} onChange={(e) => setPlotForm((f) => ({ ...f, purchasedAt: e.target.value }))} />
              <p className="mt-1.5 text-xs text-gray-500">
                When this member bought this erf. Members who bought more than one plot often bought them on
                different dates, and at different prices.
              </p>
            </Field>
            {priceOverridden && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                This member has a purchase price override of {zarFull(member.purchasePrice)} on their record, so
                changing this plot's price will not change what they are charged until the override is cleared.
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setPlotForm(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? "Saving…" : "Save Plot"}</button>
            </div>
          </form>
        )}
      </Modal>

      {/* Attach an available erf to this member */}
      <Modal open={assignOpen} onClose={() => setAssignOpen(false)} title={`Assign a plot to ${member.fullName}`}>
        {formError && <div className="mb-3"><Alert type="error">{formError}</Alert></div>}
        {!available ? (
          <LoadingBlock label="Loading available plots…" />
        ) : available.length === 0 ? (
          <p className="text-sm text-gray-500">Every erf in this project is already reserved or sold.</p>
        ) : (
          <ul className="max-h-80 space-y-2 overflow-y-auto text-sm">
            {available.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                <span>
                  <strong>Plot {p.number}</strong>{p.block ? ` · Block ${p.block}` : ""} · {p.sizeSqm}m² · {zarFull(p.price)}
                </span>
                <button className="btn-outline btn-sm shrink-0" disabled={busy} onClick={() => assignPlot(p.id)}>Assign</button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-xs text-gray-500">
          Assigning marks the erf as Sold and adds its price to this member's balance immediately.
        </p>
      </Modal>

      {/* Correct a payment already recorded as received */}
      <Modal open={Boolean(payEditForm)} onClose={() => setPayEditForm(null)} title={`Correct Payment — ${member.fullName}`}>
        {payEditForm && (
          <form onSubmit={submitPayEdit} className="space-y-4">
            {formError && <Alert type="error">{formError}</Alert>}
            <Alert type="info">
              This rewrites a payment the Trust has already banked. The matching income record moves with it, so
              the cashflow report and this member's statement stay in agreement.
            </Alert>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Amount (R)" required>
                <input className="input" type="number" min="0.01" step="0.01" required value={payEditForm.amount} onChange={(e) => setPayEditForm((f) => ({ ...f, amount: e.target.value }))} />
              </Field>
              <Field label="Date" required>
                <input className="input" type="date" required value={payEditForm.date} onChange={(e) => setPayEditForm((f) => ({ ...f, date: e.target.value }))} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Method">
                <select className="input" value={payEditForm.method} onChange={(e) => setPayEditForm((f) => ({ ...f, method: e.target.value }))}>
                  {Object.entries(METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </Field>
              <Field label="Bank Reference">
                <input className="input" value={payEditForm.reference} onChange={(e) => setPayEditForm((f) => ({ ...f, reference: e.target.value }))} />
              </Field>
            </div>
            <Field label="Apply to plot">
              <select className="input" value={payEditForm.plotId} onChange={(e) => setPayEditForm((f) => ({ ...f, plotId: e.target.value }))}>
                <option value="">Unallocated (general payment)</option>
                {(member.plots || []).map((p) => <option key={p.id} value={p.id}>Plot {p.number}{p.block ? ` (Block ${p.block})` : ""}</option>)}
              </select>
            </Field>
            <Field label="Note">
              <input className="input" value={payEditForm.note} onChange={(e) => setPayEditForm((f) => ({ ...f, note: e.target.value }))} placeholder="e.g. Instalment 7/12" />
            </Field>
            <div className="flex justify-end gap-2">
              <button type="button" className="btn-ghost" onClick={() => setPayEditForm(null)}>Cancel</button>
              <button type="submit" className="btn-primary">Save Correction…</button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
