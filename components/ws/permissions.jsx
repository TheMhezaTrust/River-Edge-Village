"use client";

import { createContext, useContext, useMemo } from "react";
import { effectivePermissions, isOwnerRole } from "@/lib/roles";

const PermissionsContext = createContext({ user: null, can: () => false });

export function PermissionsProvider({ user, children }) {
  // effectivePermissions, not the raw role list: a designated Financial Approver is
  // granted finance:admin and payments:correct on top of their role, and the API
  // honours that. Gating the UI on the role alone would hide from them the very
  // buttons the server would let them press.
  const held = useMemo(() => new Set(effectivePermissions(user)), [user]);
  const value = useMemo(() => ({ user, can: (permission) => held.has(permission) }), [user, held]);
  return <PermissionsContext.Provider value={value}>{children}</PermissionsContext.Provider>;
}

export function usePermissions() {
  return useContext(PermissionsContext);
}

// The software owner audits every module and writes to none of them. A few
// controls were never permission-gated (composing an internal message, marking
// notifications read), so they are hidden on this flag rather than on a perm.
export function useReadOnly() {
  const { user } = usePermissions();
  return isOwnerRole(user?.role);
}

export function ReadOnlyNote({ label = "this module" }) {
  return (
    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
      Read-only view — your role can see {label}, but changes are restricted. Ask an Administrator if you need edit access.
    </p>
  );
}
