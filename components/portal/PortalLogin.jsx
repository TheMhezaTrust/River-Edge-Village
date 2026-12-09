"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api-client";
import { Alert, Field } from "@/components/ui";
import ForgotPassword from "@/components/portal/ForgotPassword";
import { TRUST } from "@/lib/contact";

export default function PortalLogin() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await api.post("/api/portal/login", { email, password });
      // The office may have issued a temporary password; the member has to replace
      // it before they can see anything.
      router.replace(res.mustChangePassword ? "/portal/password" : "/portal/dashboard");
      router.refresh();
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <div className="card p-8 max-w-md mx-auto">
      <h1 className="text-2xl font-bold text-forest-900">Member Login</h1>
      <p className="text-sm text-gray-500 mt-1 mb-6">Access your plot information, payment history, and documents.</p>

      {error && <div className="mb-4"><Alert type="error">{error}</Alert></div>}

      <form onSubmit={onSubmit} className="space-y-4" autoComplete="off">
        <Field label="Email Address" required>
          <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Password" required>
          <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <div className="flex justify-end text-sm">
          <button type="button" className="text-forest-700 hover:underline cursor-pointer" onClick={() => setResetOpen((s) => !s)}>
            Forgot password?
          </button>
        </div>
        <button type="submit" className="btn-primary w-full" disabled={loading}>
          {loading ? "Signing in…" : "Sign In"}
        </button>
      </form>

      {resetOpen && <ForgotPassword onClose={() => setResetOpen(false)} defaultEmail={email} />}

      <p className="mt-6 text-center text-xs text-gray-500">
        For your security you are signed out automatically after 15 minutes of inactivity.
      </p>

      <p className="mt-4 text-center text-sm text-gray-600">
        Member accounts are created by the Trust office. Email{" "}
        <a href={`mailto:${TRUST.email}`} className="text-forest-700 font-semibold hover:underline">{TRUST.email}</a> to be set up.
      </p>

      <div className="mt-4 rounded-lg bg-earth-50 border border-earth-200 p-3 text-xs text-gray-600">
        Read the{" "}
        <Link href="/terms" className="text-forest-700 font-semibold hover:underline">Terms and Conditions of Sale</Link>.
      </div>
    </div>
  );
}
