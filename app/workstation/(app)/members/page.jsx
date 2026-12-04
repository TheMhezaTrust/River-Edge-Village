"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { api } from "@/lib/api-client";
import { useFetch, PageHeader, LoadingBlock, ErrorBlock, ConfirmButton, Pager } from "@/components/ws/common";
import { usePermissions, ReadOnlyNote } from "@/components/ws/permissions";
import { Modal, Field, StatusPill, Alert } from "@/components/ui";
import PasswordConfirmModal from "@/components/ws/PasswordConfirmModal";
import MemberChangeRequests from "@/components/ws/MemberChangeRequests";
import { zar } from "@/lib/format";

const EMPTY = { fullName: "", idNumber: "", dateOfBirth: "", gender: "", maritalStatus: "", nationality: "South African", physicalAddress: "", postalAddress: "", phone: "", email: "", plotNumber: "", purchasePrice: "", paymentPlan: "", beneficiaries: "" };

export default function MembersPage() {
  return (
    <Suspense fallback={<LoadingBlock label="Loading members…" />}>
      <MembersInner />
    </Suspense>
  );
}

function MembersInner() {
  const searchParams = useSearchParams();
  const { can } = usePermissions();
  const canManage = can("members:manage");
  // POPIA: the same gate lib/popia.js reduces the API response on, so the columns
  // missing from this table are exactly the fields the server never sent.
  const seesFinancials = can("finance:view");

  // Search, the payment-status filter and the page number are all resolved on the
  // server: the API is capped at 50 records per request (lib/diode.js), so filtering
  // in the browser would only ever filter the page already on screen.
  const [view, setView] = useState("active");
  const [q, setQ] = useState("");
  const [debouncedQ, setDebouncedQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [page, setPage] = useState(1);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedQ(q.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const listUrl = useMemo(() => {
    const sp = new URLSearchParams({ page: String(page), pageSize: "50" });
    if (debouncedQ) sp.set("q", debouncedQ);
    if (seesFinancials && view === "active" && statusFilter !== "ALL") sp.set("status", statusFilter);
    if (view === "archived") sp.set("archived", "true");
    return `/api/members?${sp.toString()}`;
  }, [page, debouncedQ, statusFilter, seesFinancials, view]);

  const { data: list, loading, error, reload } = useFetch(listUrl);
  // Fetched only for the badge count on the Archived tab, so it stays on page 1.
  const { data: archivedMeta, reload: reloadArchived } = useFetch(
    `/api/members?archived=true&pageSize=1${debouncedQ ? `&q=${encodeURIComponent(debouncedQ)}` : ""}`,
    [debouncedQ],
    seesFinancials,
  );
  const { data: plots } = useFetch("/api/plots", [], canManage);

  const rows = list?.data ?? [];
  const total = list?.total ?? 0;
  const totalPages = list?.totalPages ?? 1;
  const archivedCount = archivedMeta?.total ?? 0;
  const colSpan = !seesFinancials ? 5 : view === "archived" ? 7 : 9;

  const [addOpen, setAddOpen] = useState(canManage && searchParams.get("new") === "1");
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function setArchived(id, value) {
    await api.put(`/api/members/${id}`, { isArchived: value });
    reload();
    reloadArchived();
  }

  function submit(e) {
    e.preventDefault();
    setFormError(null);
    setConfirmOpen(true);
  }

  async function doCreate(confirmToken) {
    setSaving(true);
    setFormError(null);
    try {
      const plot = form.plotNumber && plots ? plots.find((p) => p.number === form.plotNumber) : null;
      await api.post("/api/members", { ...form, plotId: plot?.id ?? null, confirmToken });
      setAddOpen(false);
      setForm(EMPTY);
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
      setConfirmOpen(false);
    }
  }

  if (loading && !list) return <LoadingBlock label="Loading members…" />;
  if (error) return <ErrorBlock message={error} />;

  return (
    <div>
      <PageHeader
        title="Member Management"
        subtitle={seesFinancials
          ? (view === "archived"
            ? `${archivedCount} archived members · restore or review plot holders no longer active`
            : `${total} active members · search, filter, add, and manage plot holders`)
          : `${total} members · contact details and plot numbers only`}
        actions={
          canManage && view === "active"
            ? <button className="btn-primary btn-sm" onClick={() => setAddOpen(true)}>+ Add Member</button>
            : null
        }
      />

      {!canManage && (
        <div className="mb-4">
          <ReadOnlyNote label={seesFinancials ? "member records" : "member contact details and plot numbers"} />
        </div>
      )}

      {seesFinancials && <MemberChangeRequests canManage={canManage} />}

      {seesFinancials && (
      <div className="mb-4 flex gap-1 border-b border-gray-200">
        {[["active", "Active"], ["archived", `Archived${archivedCount ? ` (${archivedCount})` : ""}`]].map(([k, label]) => (
          <button
            key={k}
            onClick={() => { setView(k); setPage(1); }}
            className={`px-4 py-2 text-sm font-semibold cursor-pointer border-b-2 -mb-px ${
              view === k ? "border-forest-700 text-forest-800" : "border-transparent text-gray-500 hover:text-gray-700"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      )}

      <div className="card p-4 mb-4 flex flex-wrap gap-3 items-center">
        <input className="input max-w-xs" placeholder={seesFinancials ? "Search name, email, phone, ID or plot…" : "Search name, email, phone or plot…"} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search members" />
        {seesFinancials && view === "active" && (
          <select className="input max-w-52" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} aria-label="Filter by payment status">
            {["ALL", "PAID", "PARTIAL", "OUTSTANDING", "NONE"].map((s) => <option key={s} value={s}>{s === "ALL" ? "All payment statuses" : s.charAt(0) + s.slice(1).toLowerCase()}</option>)}
          </select>
        )}
        <span className="text-sm text-gray-500 ml-auto">{total} result(s)</span>
      </div>

      <div className="card overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr>
              {!seesFinancials ? (
                <><th>Client Name</th><th>Cell Number</th><th>Email</th><th>Plot Number</th><th></th></>
              ) : view === "archived" ? (
                <><th>Name</th><th>ID Number</th><th>Plot</th><th>Contact</th><th>Balance</th><th>Status</th><th></th></>
              ) : (
                <><th>Name</th><th>ID Number</th><th>Plot</th><th>Contact</th><th>Price</th><th>Paid</th><th>Balance</th><th>Status</th><th></th></>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.id}>
                <td><Link href={`/workstation/members/${m.id}`} className="font-semibold text-forest-700 hover:underline">{m.fullName}</Link></td>
                {seesFinancials ? (
                  <>
                    <td className="font-mono text-xs text-gray-500">{m.idNumber || "-"}</td>
                    <td>{m.plots?.length ? m.plots.map((p) => p.number).join(", ") : "-"}</td>
                    <td className="text-xs text-gray-600">{m.phone}<br />{m.email}</td>
                    {view === "active" && <td className="whitespace-nowrap">{zar(m.price ?? 0)}</td>}
                    {view === "active" && <td className="whitespace-nowrap text-forest-700">{zar(m.totalPaid)}</td>}
                    <td className={`whitespace-nowrap font-semibold ${m.outstandingBalance > 0 ? "text-red-600" : "text-gray-400"}`}>{zar(m.outstandingBalance)}</td>
                    <td><StatusPill status={m.paymentStatus} /></td>
                  </>
                ) : (
                  <>
                    <td className="whitespace-nowrap text-xs text-gray-600">{m.phone || "-"}</td>
                    <td className="text-xs text-gray-600">{m.email}</td>
                    <td>{m.plots?.length ? m.plots.map((p) => p.number).join(", ") : "-"}</td>
                  </>
                )}
                <td className="whitespace-nowrap">
                  <Link href={`/workstation/members/${m.id}`} className="btn-ghost btn-sm">View</Link>
                  {canManage && view === "archived" ? (
                    <ConfirmButton
                      label="Restore"
                      className="btn-ghost btn-sm text-forest-700"
                      confirmText={`Restore ${m.fullName} to the active member list?`}
                      onConfirm={() => setArchived(m.id, false)}
                    />
                  ) : canManage ? (
                    <>
                      <ConfirmButton
                        label="Archive"
                        className="btn-ghost btn-sm text-amber-600"
                        confirmText={`Archive ${m.fullName}? They will be hidden from the active list and moved to Archived Members. Nothing is deleted.`}
                        onConfirm={() => setArchived(m.id, true)}
                      />
                      <ConfirmButton
                        label="Delete"
                        className="btn-ghost btn-sm text-red-600"
                        confirmText={`Delete member ${m.fullName}? Their payments and document records will also be removed.`}
                        onConfirm={async () => { await api.del(`/api/members/${m.id}`); reload(); }}
                      />
                    </>
                  ) : null}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={colSpan} className="text-center text-gray-500 py-10">
                  {view === "archived" ? "No archived members." : seesFinancials ? "No members match your filters." : "No members match your search."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Pager page={page} pageSize={50} total={total} totalPages={totalPages} onPage={setPage} label="members" />

      {/* Add member modal */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add New Member" wide>
        {formError && <div className="mb-4"><Alert type="error">{formError}</Alert></div>}
        <form onSubmit={submit} className="grid gap-4 sm:grid-cols-2">
          <Field label="Full Name" required className="sm:col-span-2"><input className="input" required value={form.fullName} onChange={set("fullName")} /></Field>
          <Field label="ID Number"><input className="input" value={form.idNumber} onChange={set("idNumber")} /></Field>
          <Field label="Date of Birth"><input className="input" type="date" value={form.dateOfBirth} onChange={set("dateOfBirth")} /></Field>
          <Field label="Gender">
            <select className="input" value={form.gender} onChange={set("gender")}>
              <option value="">-</option><option value="Male">Male</option><option value="Female">Female</option><option value="Other">Other</option>
            </select>
          </Field>
          <Field label="Marital Status">
            <select className="input" value={form.maritalStatus} onChange={set("maritalStatus")}>
              <option value="">-</option><option>Single</option><option>Married</option><option>Widowed</option><option>Divorced</option>
            </select>
          </Field>
          <Field label="Nationality"><input className="input" value={form.nationality} onChange={set("nationality")} placeholder="South African" /></Field>
          <Field label="Physical Address"><input className="input" value={form.physicalAddress} onChange={set("physicalAddress")} /></Field>
          <Field label="Postal Address"><input className="input" value={form.postalAddress} onChange={set("postalAddress")} /></Field>
          <Field label="Contact Number" required><input className="input" required value={form.phone} onChange={set("phone")} /></Field>
          <Field label="Email Address" required><input className="input" type="email" required value={form.email} onChange={set("email")} /></Field>
          <Field label="Plot Number">
            <select className="input" value={form.plotNumber} onChange={set("plotNumber")}>
              <option value="">- No plot assigned -</option>
              {plots?.filter((p) => p.status === "AVAILABLE").map((p) => <option key={p.id} value={p.number}>Plot {p.number} (Block {p.block})</option>)}
            </select>
          </Field>
          <Field label="Purchase Price"><input className="input" type="number" min="0" value={form.purchasePrice} onChange={set("purchasePrice")} placeholder="75000" /></Field>
          <Field label="Payment Plan">
            <select className="input" value={form.paymentPlan} onChange={set("paymentPlan")}>
              <option value="">-</option><option value="FULL">Full payment</option><option value="PLAN_6">6 months</option><option value="PLAN_12">12 months</option><option value="PLAN_24">24 months</option>
            </select>
          </Field>
          <Field label="Beneficiary (name, relation)" className="sm:col-span-2">
            <input className="input" value={form.beneficiaries} onChange={set("beneficiaries")} placeholder="e.g. Nomvula Mheza, Child" />
          </Field>
          <div className="sm:col-span-2 flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setAddOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : "Add Member"}</button>
          </div>
        </form>
      </Modal>

      <PasswordConfirmModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirmed={doCreate}
        title="Confirm new member"
        description="Creating a member record is a sensitive action. Re-enter your password to continue."
      />
    </div>
  );
}
