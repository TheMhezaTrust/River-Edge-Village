"use client";

import { useState } from "react";
import { api } from "@/lib/api-client";
import { Alert, Field } from "@/components/ui";

// Shared by the member portal sign-in and the member card on the public /login page,
// so the two cannot drift into offering different recovery flows.
export default function ForgotPassword({ onClose, defaultEmail }) {
  const [address, setAddress] = useState(defaultEmail || "");
  const [message, setMessage] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.post("/api/portal/forgot-password", { email: address });
      setMessage(res.message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 rounded-lg border border-forest-200 bg-forest-50 p-4">
      <h2 className="text-sm font-semibold text-forest-900">Reset your password</h2>
      {message ? (
        <>
          <p className="mt-2 text-xs text-forest-800">{message}</p>
          <button type="button" className="mt-3 text-xs font-semibold text-forest-700 hover:underline cursor-pointer" onClick={onClose}>
            Back to sign in
          </button>
        </>
      ) : (
        <form onSubmit={submit} className="mt-3 space-y-3" autoComplete="off">
          {error && <Alert type="error">{error}</Alert>}
          <p className="text-xs text-forest-800">
            We will email a link to set a new password. The link works once and expires after 30 minutes.
          </p>
          <Field label="Registered email address" required>
            <input
              className="input"
              type="email"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              autoComplete="off"
            />
          </Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost btn-sm" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn-primary btn-sm" disabled={busy}>{busy ? "Sending…" : "Email me a link"}</button>
          </div>
        </form>
      )}
    </div>
  );
}
