"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api-client";
import { Alert, Field } from "@/components/ui";
import ForgotPassword from "@/components/portal/ForgotPassword";
import { TRUST } from "@/lib/contact";

// Two cards rather than one card with tabs. Tabs put both audiences on the same form,
// so a member could submit their details to the staff endpoint without noticing, and
// the internal system's name sat in public view as a tab subtitle. Each card owns its
// own fields, its own submit and its own error, and neither links to the other.
export default function LoginChooser() {
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-2xl font-bold text-forest-900 text-center mb-10">Sign In</h1>

      <div className="grid gap-8 lg:grid-cols-2 lg:gap-14">
        <MemberLoginCard />
        {/* Only there once the cards stack: on desktop it is display:none, which also
            keeps it out of the grid so the two cards sit in the two columns. */}
        <div aria-hidden className="h-px bg-gray-300 lg:hidden" />
        <StaffLoginCard />
      </div>
    </div>
  );
}

function MemberLoginCard() {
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
      // The office may have issued a temporary password, which has to be replaced
      // before anything else in the portal can be seen.
      router.push(res.mustChangePassword ? "/portal/password" : "/portal/dashboard");
      router.refresh();
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <section className="card p-8" aria-labelledby="member-login-heading">
      <h2 id="member-login-heading" className="text-xl font-bold text-forest-900">Member Login</h2>

      {error && <div className="mt-6"><Alert type="error">{error}</Alert></div>}

      <form onSubmit={onSubmit} className="mt-6 space-y-4" autoComplete="off">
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

      <p className="mt-6 text-center text-sm text-gray-600">
        Member accounts are created by the Trust office. Email{" "}
        <a href={`mailto:${TRUST.email}`} className="text-forest-700 font-semibold hover:underline">{TRUST.email}</a> to be set up.
      </p>
    </section>
  );
}

function StaffLoginCard() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  async function onSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api.post("/api/auth/login", { email, password });
      router.push("/workstation");
      router.refresh();
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <section className="card p-8" aria-labelledby="staff-login-heading">
      <h2 id="staff-login-heading" className="text-xl font-bold text-forest-900">Staff Login</h2>

      {error && <div className="mt-6"><Alert type="error">{error}</Alert></div>}

      <form onSubmit={onSubmit} className="mt-6 space-y-4" autoComplete="off">
        <Field label="Work Email" required>
          <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Password" required>
          <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
        </Field>
        <button type="submit" className="btn-primary w-full" disabled={loading}>
          {loading ? "Signing in…" : "Sign In to Workstation"}
        </button>
      </form>

      <div className="mt-6 rounded-lg bg-earth-50 border border-earth-200 p-3 text-xs text-gray-600">
        Staff accounts are issued by the administrator. Contact the administrator if you need access or a password reset.
      </div>
    </section>
  );
}
