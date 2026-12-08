"use client";

import { useState } from "react";
import { api } from "@/lib/api-client";
import { Modal, Alert } from "@/components/ui";
import PasswordConfirmModal from "@/components/ws/PasswordConfirmModal";
import { usePermissions } from "@/components/ws/permissions";
import { SUPER_ADMIN } from "@/lib/roles";
import { zar } from "@/lib/format";

// The demonstration account, created and taken out again from here. Main Administrator
// only — it writes into the production database that holds the Trust's real roster —
// and the route enforces the same rule rather than trusting this check.
export default function DemoMemberPanel() {
  const { user } = usePermissions();
  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [removed, setRemoved] = useState(null);

  if (user?.role !== SUPER_ADMIN) return null;

  async function run(confirmToken) {
    setBusy(true);
    setError(null);
    try {
      if (intent === "create") {
        setResult(await api.post("/api/admin/demo-member", { confirmToken }));
        setRemoved(null);
      } else {
        setRemoved(await api.del(`/api/admin/demo-member?confirmToken=${encodeURIComponent(confirmToken)}`));
        setResult(null);
      }
      setIntent(null);
    } catch (err) {
      setError(err.message);
      setIntent(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn-outline btn-sm"
        onClick={() => { setError(null); setOpen(true); }}
      >
        Demo member
      </button>

      <Modal open={open} onClose={() => setOpen(false)} title="Demonstration member">
        <p className="text-sm text-gray-700">
          One training account, so the office can walk somebody through the member portal without
          opening a real member&rsquo;s records. Creating it writes <strong>Mheza Demo</strong>,
          erf <strong>DEMO-001</strong> (800 m², R75,000), a R25,000 EFT payment, the beneficiary
          John Demo, and a sample Certificate of Land Use they can download. The temporary password
          is re-issued every time, so the first sign-in always lands on &ldquo;Choose your own
          password&rdquo; — the security flow the demonstration is about.
        </p>
        <p className="mt-3 text-sm text-gray-700">
          None of it reaches the books. The payment is never posted: there is no income row, no
          journal entry and no jar allocation behind it, and the account and the erf are left out
          of the dashboard, Reports, Payment Tracking, the Plots list and the layout map, and out
          of the plot counts the public assistant quotes.
        </p>

        {error && <div className="mt-4"><Alert type="error">{error}</Alert></div>}

        {result && (
          <div className="mt-4 rounded-lg border border-forest-200 bg-forest-50 p-3 text-sm text-forest-900">
            <p className="font-semibold">{result.reseeded ? "Demonstration account reset." : "Demonstration account created."}</p>
            <dl className="mt-2 grid gap-1">
              <div className="flex gap-2"><dt className="w-36 text-forest-700">Sign in at</dt><dd>/login → Member</dd></div>
              <div className="flex gap-2"><dt className="w-36 text-forest-700">Email</dt><dd className="font-mono">{result.login.email}</dd></div>
              <div className="flex gap-2"><dt className="w-36 text-forest-700">Temporary password</dt><dd className="font-mono">{result.login.tempPassword}</dd></div>
              <div className="flex gap-2"><dt className="w-36 text-forest-700">Erf</dt><dd>{result.plot.number} · {result.plot.sizeSqm} m² · {zar(result.plot.price)}</dd></div>
              <div className="flex gap-2"><dt className="w-36 text-forest-700">Payment</dt><dd>{zar(result.payment.amount)} by {result.payment.method} · {result.payment.reference}</dd></div>
              <div className="flex gap-2">
                <dt className="w-36 text-forest-700">Certificate</dt>
                <dd>
                  {result.certificate.status === "uploaded" && `${result.certificate.title} (${result.certificate.sizeKb} KB) — in their vault`}
                  {result.certificate.status === "skipped" && `Not stored: ${result.certificate.reason}`}
                  {result.certificate.status === "failed" && `Could not be stored: ${result.certificate.reason}`}
                </dd>
              </div>
            </dl>
          </div>
        )}

        {removed && (
          <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm text-gray-800">
            {removed.removed
              ? `Demonstration account removed — ${removed.paymentsRemoved} payment(s), ${removed.documentsRemoved} document(s)${removed.plotRemoved ? " and the erf" : ""} went with it.`
              : removed.reason}
          </div>
        )}

        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={() => setOpen(false)}>Close</button>
          <button type="button" className="btn-outline" disabled={busy} onClick={() => setIntent("remove")}>Remove</button>
          <button type="button" className="btn-primary" disabled={busy} onClick={() => setIntent("create")}>
            {result ? "Reset for the next demo" : "Create demo member"}
          </button>
        </div>
      </Modal>

      <PasswordConfirmModal
        open={Boolean(intent)}
        onClose={() => setIntent(null)}
        onConfirmed={run}
        title={intent === "remove" ? "Remove the demonstration member" : "Create the demonstration member"}
        description={
          intent === "remove"
            ? "This deletes the demonstration member, their payment, their vault documents and erf DEMO-001. Real members are not touched."
            : "This writes the demonstration member, erf DEMO-001 and their R25,000 payment into the live database. Real members are not touched."
        }
      />
    </>
  );
}
