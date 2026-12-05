"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import PasswordConfirmModal from "@/components/ws/PasswordConfirmModal";
import { Alert } from "@/components/ui";

// The client half of maker-checker.
//
// It deliberately does not try to work out whether the person signed in is a
// Financial Approver. The server already knows, and it says so in its answer: a
// maker's write comes back 202 with `queued: true`, and an approver's write comes
// back 401 asking for their password. Guessing from the session instead would mean
// two places deciding the same thing, and the client one would be the one an
// attacker edits.
//
// The literal is duplicated from lib/finance-approvals.js on purpose — that module
// imports Prisma and must never reach a browser bundle.
const CONFIRM_REQUIRED = "Password confirmation required or expired. Please try again.";
const QUEUED_MESSAGE = "Change submitted for approval.";

const GateContext = createContext(null);

export function ApprovalGateProvider({ children }) {
  const [askOpen, setAskOpen] = useState(false);
  const [notice, setNotice] = useState(null);
  // Held in a ref rather than state: resolving it re-renders nothing, and a second
  // request arriving before the first is answered must not overwrite the first
  // caller's promise.
  const resolver = useRef(null);

  const askPassword = useCallback(() => {
    setAskOpen(true);
    return new Promise((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const answer = useCallback((token) => {
    setAskOpen(false);
    resolver.current?.(token ?? null);
    resolver.current = null;
  }, []);

  const cancel = useCallback(() => {
    setAskOpen(false);
    resolver.current?.(null);
    resolver.current = null;
  }, []);

  // Runs one money-moving request. `send` receives the confirm token (null on the
  // first attempt) and must return the api promise. Returns the response, or null
  // if the person declined to enter their password.
  const submit = useCallback(
    async (send) => {
      let res;
      try {
        res = await send(null);
      } catch (err) {
        if (err?.status !== 401 || err?.message !== CONFIRM_REQUIRED) throw err;
        const token = await askPassword();
        if (!token) return null;
        res = await send(token);
      }
      if (res?.queued) setNotice(res.message || QUEUED_MESSAGE);
      else setNotice(null);
      return res;
    },
    [askPassword],
  );

  const value = useMemo(() => ({ submit, notice, clearNotice: () => setNotice(null) }), [submit, notice]);

  return (
    <GateContext.Provider value={value}>
      {notice && (
        <div className="mb-4">
          <Alert type="success" onClose={() => setNotice(null)}>{notice}</Alert>
        </div>
      )}
      {children}
      <PasswordConfirmModal
        open={askOpen}
        onClose={cancel}
        onConfirmed={answer}
        title="Confirm this financial change"
        description="You are designated as a Financial Approver, so this change is applied immediately under your name. Re-enter your password to confirm it."
      />
    </GateContext.Provider>
  );
}

export function useFinanceWrite() {
  const ctx = useContext(GateContext);
  if (!ctx) throw new Error("useFinanceWrite must be used inside ApprovalGateProvider");
  return ctx;
}

// Appends the confirm token to a URL, for the DELETE calls that carry no body.
export function withConfirmToken(url, token) {
  if (!token) return url;
  return `${url}${url.includes("?") ? "&" : "?"}confirmToken=${encodeURIComponent(token)}`;
}

// Merges the confirm token into a request body, for POST and PUT.
export function withConfirmBody(body, token) {
  return token ? { ...body, confirmToken: token } : body;
}
