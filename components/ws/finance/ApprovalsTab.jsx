"use client";

import { useState } from "react";
import { api } from "@/lib/api-client";
import { useFetch, LoadingBlock, ErrorBlock } from "@/components/ws/common";
import { Alert } from "@/components/ui";
import PasswordConfirmModal from "@/components/ws/PasswordConfirmModal";
import { dateTimeFmt, dateFmt, zarFull } from "@/lib/format";

const MONEY_FIELDS = new Set(["amount", "totalDebit", "price", "debit", "credit", "percentage"]);
const FIELD_LABELS = {
  amount: "Amount",
  date: "Date",
  method: "Method",
  reference: "Reference",
  note: "Note",
  description: "Description",
  category: "Category",
  vendor: "Vendor",
  name: "Name",
  percentage: "Share",
  isActive: "Active",
  plotId: "Plot",
  nature: "Nature",
  recipientName: "Recipient",
  asAt: "As at",
  totalDebit: "Total",
  fromName: "From jar",
  toName: "To jar",
  reversesId: "Corrects transaction",
  lines: "Journal lines",
};

// Snapshot values arrive as whatever the record held, including nested line lists and
// Dates serialised to strings. Flatten only what reads well; anything structural is
// summarised rather than dumped, because the approver is judging the change, not the
// JSON.
function describe(key, value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return `${value.length} line(s)`;
  if (typeof value === "object") return Object.keys(value).length ? `${Object.keys(value).length} field(s)` : null;
  if (MONEY_FIELDS.has(key) && typeof value === "number") return zarFull(value);
  if (key.endsWith("At") || key === "date" || key === "asAt") return dateFmt(value);
  return String(value).replaceAll("_", " ");
}

function SnapshotList({ snapshot }) {
  const rows = Object.entries(snapshot || {})
    .map(([k, v]) => [FIELD_LABELS[k] || k, describe(k, v)])
    .filter(([, v]) => v);
  if (rows.length === 0) return null;
  return (
    <dl className="mt-2 grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-3 border-b border-gray-100 pb-1">
          <dt className="text-gray-400">{label}</dt>
          <dd className="font-medium text-gray-700">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// The maker-checker queue.
//
// An approver sees every waiting request and can apply or decline it under their own
// password. Everybody else sees only what they asked for and what became of it — a
// maker who cannot see their own request go through has no way to tell a queued
// change from a lost one.
export default function ApprovalsTab() {
  const [showAll, setShowAll] = useState(false);
  const { data, loading, error, reload } = useFetch(showAll ? "/api/finance/approvals?status=ALL" : "/api/finance/approvals");
  const [decision, setDecision] = useState(null); // { id, decision, summary }
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);

  // Errors are left to propagate: PasswordConfirmModal catches them, shows them and
  // stays open, so a closed period or an empty jar is an answer the approver reads
  // rather than a dialog that silently disappears.
  async function decide(confirmToken) {
    setBusy(true);
    try {
      await api.put(`/api/finance/approvals/${decision.id}`, {
        decision: decision.decision,
        note: note.trim() || undefined,
        confirmToken,
      });
      setDone(
        decision.decision === "APPROVE"
          ? `Approved and applied: ${decision.summary}`
          : `Declined: ${decision.summary}`,
      );
      setDecision(null);
      setNote("");
      reload();
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) return <LoadingBlock label="Loading approvals…" />;
  if (error) return <ErrorBlock message={error} />;

  const { isApprover, approvals } = data;
  const waiting = approvals.filter((a) => a.status === "PENDING");
  const decided = approvals.filter((a) => a.status !== "PENDING");

  return (
    <div>
      <div className="card p-5 mb-4 border-amber-200 bg-amber-50/40">
        <h2 className="font-bold text-gray-900 mb-1">Dual authorisation</h2>
        <p className="text-sm text-gray-600">
          {isApprover
            ? "You are a designated Financial Approver. Changes to payments, income, expenses, budget jars, adjustments, distributions and opening balances reach you here before they touch the books. Your own changes are applied straight away, under your password."
            : "You can raise a change to the Trust's money, but you cannot apply one. Saving lodges it here for a Financial Approver, and it is only written to the books once they accept it under their own password."}
        </p>
        <label className="mt-3 flex items-center gap-2 text-xs text-gray-600">
          <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
          Include decided requests
        </label>
      </div>

      {done && <div className="mb-4"><Alert type="success" onClose={() => setDone(null)}>{done}</Alert></div>}

      <div className="card overflow-x-auto">
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between gap-3">
          <h2 className="font-bold text-gray-900">
            Waiting for approval <span className="text-amber-700">({waiting.length})</span>
          </h2>
        </div>
        <table className="table-base">
          <thead>
            <tr><th>Change</th><th>Requested by</th><th>On record now</th><th>Requested</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {waiting.map((a) => (
              <tr key={a.id}>
                <td>
                  <p className="font-medium text-gray-900">{a.actionLabel} · {a.targetLabel}</p>
                  <p className="text-sm text-gray-600">{a.summary}</p>
                </td>
                <td className="text-xs whitespace-nowrap">
                  {a.requestedBy?.name || "—"}
                  {a.requestedBy?.title && <span className="block text-gray-400">{a.requestedBy.title}</span>}
                </td>
                <td className="max-w-xs"><SnapshotList snapshot={a.snapshot} /></td>
                <td className="whitespace-nowrap text-xs text-gray-400">{dateTimeFmt(a.createdAt)}</td>
                <td>
                  {a.mine
                    ? <span className="text-xs font-semibold text-amber-700">Yours — waiting</span>
                    : <span className="text-xs font-semibold text-gray-500">Pending</span>}
                </td>
                <td className="whitespace-nowrap">
                  {isApprover && !a.mine ? (
                    <div className="flex gap-2">
                      <button className="btn-primary btn-sm" disabled={busy} onClick={() => { setNote(""); setDecision({ id: a.id, decision: "APPROVE", summary: a.summary }); }}>Approve</button>
                      <button className="btn-ghost btn-sm text-red-600" disabled={busy} onClick={() => { setNote(""); setDecision({ id: a.id, decision: "REJECT", summary: a.summary }); }}>Decline</button>
                    </div>
                  ) : a.mine ? (
                    <span className="text-xs text-gray-400">You cannot decide your own request</span>
                  ) : (
                    <span className="text-xs text-gray-400">—</span>
                  )}
                </td>
              </tr>
            ))}
            {waiting.length === 0 && (
              <tr><td colSpan={6} className="text-center text-gray-500 py-10">Nothing is waiting for approval.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {showAll && decided.length > 0 && (
        <div className="card overflow-x-auto mt-4">
          <div className="px-6 py-4 border-b border-gray-200">
            <h2 className="font-bold text-gray-900">Decided</h2>
          </div>
          <table className="table-base">
            <thead><tr><th>Change</th><th>Requested by</th><th>Decided by</th><th>When</th><th>Outcome</th></tr></thead>
            <tbody>
              {decided.map((a) => (
                <tr key={a.id}>
                  <td>
                    <p className="font-medium text-gray-900">{a.actionLabel} · {a.targetLabel}</p>
                    <p className="text-sm text-gray-600">{a.summary}</p>
                    {a.decisionNote && <p className="text-xs text-gray-500 mt-1">Note: {a.decisionNote}</p>}
                  </td>
                  <td className="text-xs whitespace-nowrap">{a.requestedBy?.name || "—"}</td>
                  <td className="text-xs whitespace-nowrap">{a.decidedBy?.name || "—"}</td>
                  <td className="whitespace-nowrap text-xs text-gray-400">{a.decidedAt ? dateTimeFmt(a.decidedAt) : "—"}</td>
                  <td>
                    <span className={`text-xs font-semibold ${a.status === "APPROVED" ? "text-forest-700" : "text-red-600"}`}>
                      {a.status === "APPROVED" ? "Approved and applied" : "Declined"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <PasswordConfirmModal
        open={Boolean(decision)}
        onClose={busy ? () => {} : () => { setDecision(null); setNote(""); }}
        onConfirmed={decide}
        title={decision?.decision === "APPROVE" ? "Approve and apply this change" : "Decline this change"}
        description={
          decision?.decision === "APPROVE"
            ? `Approving writes "${decision?.summary}" to the Trust's books immediately, under your name.`
            : `Declining closes the request "${decision?.summary}" and leaves the books as they are.`
        }
      >
        <div>
          <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="approval-note">
            Note for the record (optional)
          </label>
          <textarea
            id="approval-note"
            className="input"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={decision?.decision === "REJECT" ? "Why this was declined" : "Anything the requester should know"}
          />
        </div>
      </PasswordConfirmModal>
    </div>
  );
}
