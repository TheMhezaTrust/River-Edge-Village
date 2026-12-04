"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { Spinner } from "@/components/ui";

export function PageHeader({ title, subtitle, actions }) {
  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">{title}</h1>
        {subtitle && <p className="text-sm text-gray-500 mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

// Fetch-on-mount hook with refresh capability. `enabled` lets a page skip a request
// its role is not allowed to make, rather than firing it and discarding the answer.
export function useFetch(url, deps = [], enabled = true) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(enabled);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get(url);
      setData(res);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);

  useEffect(() => { if (enabled) load(); }, [load, enabled]);

  return { data, error, loading, reload: load, setData };
}

export function LoadingBlock({ label = "Loading…" }) {
  return (
    <div className="flex items-center justify-center gap-3 py-16 text-gray-500">
      <Spinner /> {label}
    </div>
  );
}

export function ErrorBlock({ message }) {
  return <div className="rounded-lg bg-red-50 border border-red-200 p-4 text-sm text-red-700">{message}</div>;
}

export function ConfirmButton({ onConfirm, label = "Delete", className = "btn-danger btn-sm", confirmText = "Are you sure?" }) {
  return (
    <button
      className={className}
      onClick={async () => {
        if (window.confirm(confirmText)) await onConfirm();
      }}
    >
      {label}
    </button>
  );
}

// Shared pager for the list routes that are capped at MAX_PAGE_SIZE records per
// request (lib/diode.js). Renders nothing when everything already fits on one page,
// so a short list looks exactly as it did before pagination existed.
export function Pager({ page = 1, pageSize = 50, total = 0, totalPages = 1, onPage, label = "records" }) {
  if (totalPages <= 1) {
    return (
      <div className="flex items-center justify-between gap-3 px-1 pt-3 text-sm text-gray-500">
        <span>{total} {label}</span>
      </div>
    );
  }
  const from = (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-1 pt-3 text-sm text-gray-500">
      <span>
        Showing {from}–{to} of {total} {label}
      </span>
      <div className="flex items-center gap-2">
        <button
          className="btn-outline btn-sm"
          onClick={() => onPage(page - 1)}
          disabled={page <= 1}
          aria-label="Previous page"
        >
          ← Prev
        </button>
        <span aria-live="polite">
          Page {page} of {totalPages}
        </span>
        <button
          className="btn-outline btn-sm"
          onClick={() => onPage(page + 1)}
          disabled={page >= totalPages}
          aria-label="Next page"
        >
          Next →
        </button>
      </div>
    </div>
  );
}
