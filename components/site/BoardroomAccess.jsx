"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api-client";
import { Alert, Field } from "@/components/ui";

// The whole mechanism is which chairs open the form, so it lives in one array and
// is not spelled out in prose anywhere — this repository is public.
const UNLOCK_CHAIRS = [3, 6, 9];

// Top-down boardroom: three chairs down each side, two along the bottom and the
// head of the table at the top. `rot` turns each chair to face the table.
const CHAIRS = [
  { n: 1, x: 85, y: 130, rot: 90 },
  { n: 2, x: 85, y: 185, rot: 90 },
  { n: 3, x: 85, y: 240, rot: 90 },
  { n: 4, x: 170, y: 310, rot: 0 },
  { n: 5, x: 250, y: 310, rot: 0 },
  { n: 6, x: 335, y: 240, rot: -90 },
  { n: 7, x: 335, y: 185, rot: -90 },
  { n: 8, x: 335, y: 130, rot: -90 },
  { n: 9, x: 210, y: 55, rot: 180 },
];

const FADE_MS = 700;

export default function BoardroomAccess({ open, onClose }) {
  const router = useRouter();
  const [fading, setFading] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [shaking, setShaking] = useState(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const fadeTimer = useRef(null);
  const shakeTimer = useRef(null);

  // Every open starts back at the boardroom with nothing typed into the form.
  useEffect(() => {
    if (!open) return;
    setFading(false);
    setRevealed(false);
    setShaking(null);
    setEmail("");
    setPassword("");
    setError(null);
    setLoading(false);
  }, [open]);

  useEffect(() => () => {
    clearTimeout(fadeTimer.current);
    clearTimeout(shakeTimer.current);
  }, []);

  useEffect(() => {
    if (!open) return;
    function onKey(e) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  function pick(n) {
    if (fading || revealed) return;
    if (UNLOCK_CHAIRS.includes(n)) {
      setFading(true);
      fadeTimer.current = setTimeout(() => setRevealed(true), FADE_MS);
      return;
    }
    clearTimeout(shakeTimer.current);
    setShaking(n);
    shakeTimer.current = setTimeout(() => setShaking(null), 450);
  }

  // The decoy: the table is the obvious thing to click and it only ever leaves.
  function goHome() {
    if (fading || revealed) return;
    onClose();
    router.push("/");
  }

  async function onSubmit(e) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await api.post("/api/auth/login", { email, password });
      onClose();
      router.push("/workstation");
      router.refresh();
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-forest-900 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Boardroom"
    >
      <button
        type="button"
        onClick={onClose}
        aria-label="Close"
        className="absolute right-3 top-3 rounded-md p-2 text-forest-300 transition-colors hover:text-white cursor-pointer"
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <path d="M6 6l12 12M6 18L18 6" />
        </svg>
      </button>

      {revealed ? (
        <div className="boardroom-fade-in w-full max-w-md rounded-2xl bg-white p-8 shadow-2xl">
          {error && <div className="mb-4"><Alert type="error">{error}</Alert></div>}

          {/* No credential autofill, same as every other unauthenticated screen:
              "off" is only a hint, "new-password" is what stops a saved password. */}
          <form onSubmit={onSubmit} className="space-y-4" autoComplete="off" aria-label="Staff sign in">
            <Field label="Work Email" required>
              <input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Password" required>
              <input className="input" type="password" required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
            </Field>
            <div className="flex justify-end">
              <Link href="/workstation/recover" className="text-xs text-forest-700 hover:underline">Forgot password?</Link>
            </div>
            <button type="submit" className="btn-primary w-full" disabled={loading}>
              {loading ? "Signing in…" : "Sign In to Workstation"}
            </button>
          </form>
        </div>
      ) : (
        <div className={`w-full max-w-xl transition-opacity duration-700 ${fading ? "pointer-events-none opacity-0" : "opacity-100"}`}>
          <svg viewBox="0 0 420 360" className="h-auto w-full" role="group" aria-label="Boardroom table with nine chairs">
            <rect x="18" y="12" width="384" height="336" rx="48" className="fill-forest-800" fillOpacity="0.35" />

            {/* The table is the decoy. It is the biggest, brightest, most obviously
                clickable thing on the screen, and all it does is leave — so anyone
                who opened the logo expecting the homepage clicks this and lands
                there, never suspecting the chairs. */}
            <g
              className="boardroom-table cursor-pointer outline-none"
              role="button"
              tabIndex={0}
              aria-label="Go to the home page"
              onClick={goHome}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  goHome();
                }
              }}
            >
              <rect x="130" y="95" width="160" height="170" rx="42" className="fill-earth-700 stroke-earth-600" strokeWidth="2" />
              <rect x="144" y="109" width="132" height="142" rx="30" className="fill-none stroke-earth-500" strokeOpacity="0.35" strokeWidth="1.5" />
              <House />
            </g>

            {CHAIRS.map((chair) => (
              <Chair key={chair.n} {...chair} shaking={shaking === chair.n} onPick={pick} />
            ))}
          </svg>
        </div>
      )}
    </div>
  );
}

// The decoy, drawn last so it sits on top of the table: a warm little house that
// lifts and glows on hover, which is exactly what makes people reach for it.
function House() {
  return (
    <g className="boardroom-house" aria-hidden>
      <rect x="234" y="140" width="12" height="24" rx="2" className="fill-earth-500 stroke-earth-600" strokeWidth="1.5" />
      <path d="M210 136 L262 180 L158 180 Z" className="fill-sunset-500 stroke-sunset-600" strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="174" y="180" width="72" height="46" rx="3" className="fill-cream stroke-earth-300" strokeWidth="2" />
      <rect x="183" y="189" width="17" height="15" rx="2" className="fill-sunset-400 stroke-earth-300" strokeWidth="1.5" />
      <rect x="220" y="189" width="17" height="15" rx="2" className="fill-sunset-400 stroke-earth-300" strokeWidth="1.5" />
      <path d="M200 226 v-19 a10 10 0 0 1 20 0 v19 z" className="fill-earth-600 stroke-earth-700" strokeWidth="1.5" />
      <circle cx="215.5" cy="216" r="1.9" className="fill-earth-200" />
    </g>
  );
}

function Chair({ n, x, y, rot, shaking, onPick }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${rot})`}>
      {/* A CSS transform replaces the SVG transform attribute, so the shake runs on
          an inner group that only ever translates and cannot undo the placement. */}
      <g className={shaking ? "boardroom-shake" : undefined}>
        <g
          role="button"
          tabIndex={0}
          aria-label={`Chair ${n}`}
          className="group cursor-pointer outline-none"
          onClick={() => onPick(n)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              onPick(n);
            }
          }}
        >
          {/* Hit area well past the drawn chair: on a 360px phone the SVG scales to
              about 44px per chair, which is the smallest size worth asking a thumb for. */}
          <circle
            r="26"
            strokeWidth="2"
            className="fill-transparent stroke-transparent transition-colors group-hover:stroke-forest-400 group-focus-visible:stroke-forest-300"
          />
          <rect x="-18" y="9" width="36" height="9" rx="4.5" strokeWidth="2" className="fill-earth-500 stroke-earth-600 transition-colors group-hover:fill-earth-400" />
          <rect x="-16" y="-15" width="32" height="26" rx="8" strokeWidth="2" className="fill-earth-400 stroke-earth-600 transition-colors group-hover:fill-earth-200" />
        </g>
      </g>
    </g>
  );
}
