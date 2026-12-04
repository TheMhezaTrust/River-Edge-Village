"use client";

import { useMemo, useState } from "react";
import { useFetch, PageHeader, LoadingBlock, ErrorBlock, Pager } from "@/components/ws/common";
import { dateTimeFmt } from "@/lib/format";

const TYPE_LABELS = {
  LOGIN_FAILED: "Failed sign-in",
  LOGIN_BRUTE_FORCE: "Brute-force sign-in",
  UNAUTHORIZED_ACCESS: "Unauthorized access",
  IDOR_ATTEMPT: "Cross-member access attempt",
  SENSITIVE_DATA_CHANGE: "Sensitive data change",
  OUTBOUND_BLOCKED: "Outbound request blocked",
};

// Red / orange / green, as asked for: HIGH is an alert, MEDIUM is something to
// review, LOW is ordinary noise worth having on record.
const SEVERITY_BADGE = {
  HIGH: "bg-red-100 text-red-800 border-red-300",
  MEDIUM: "bg-orange-100 text-orange-800 border-orange-300",
  LOW: "bg-green-100 text-green-800 border-green-300",
};
const SEVERITY_ROW = {
  HIGH: "bg-red-50",
  MEDIUM: "bg-orange-50",
  LOW: "",
};

const PERIODS = [
  ["1", "Last 24 hours"],
  ["7", "Last 7 days"],
  ["30", "Last 30 days"],
  ["0", "All time"],
];

// A detail value is either a short scalar or a nested before/after object; both have
// to fit a table cell without swallowing the row.
function DetailCell({ details }) {
  const entries = Object.entries(details || {}).filter(([, v]) => v !== null && v !== undefined && v !== "");
  if (entries.length === 0) return <span className="text-gray-400">-</span>;
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-gray-600 hover:text-gray-900">
        {entries.length} field{entries.length === 1 ? "" : "s"}
      </summary>
      <dl className="mt-1 space-y-0.5 font-mono text-gray-700">
        {entries.map(([k, v]) => (
          <div key={k} className="break-words">
            <dt className="inline font-semibold">{k}: </dt>
            <dd className="inline">{typeof v === "object" ? JSON.stringify(v) : String(v)}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

function actorOf(e) {
  const d = e.details || {};
  if (d.email) return `${d.email}${d.role ? ` · ${d.role}` : ""}`;
  if (d.memberEmail) return `${d.memberEmail} · member`;
  if (d.identifier) return d.identifier;
  if (e.userId) return `User #${e.userId}`;
  return "Anonymous";
}

export default function SecurityCenter() {
  const [severity, setSeverity] = useState("ALL");
  const [eventType, setEventType] = useState("ALL");
  const [days, setDays] = useState("7");
  const [page, setPage] = useState(1);

  const url = useMemo(() => {
    const sp = new URLSearchParams({ page: String(page), pageSize: "50", days });
    if (severity !== "ALL") sp.set("severity", severity);
    if (eventType !== "ALL") sp.set("eventType", eventType);
    return `/api/security/events?${sp.toString()}`;
  }, [page, severity, eventType, days]);

  const { data, loading, error, reload } = useFetch(url);

  if (loading && !data) return <LoadingBlock label="Loading security events…" />;
  if (error) return <ErrorBlock message={error} />;

  const events = data.data;
  const highLast24h = data.highLast24h;

  return (
    <div>
      <PageHeader
        title="Security Center"
        subtitle="Sign-in failures, blocked access attempts and sensitive record changes"
        actions={<button className="btn-outline btn-sm" onClick={reload}>Refresh</button>}
      />

      {highLast24h > 0 ? (
        <div role="alert" className="mb-4 rounded-lg border-2 border-red-300 bg-red-50 p-4">
          <p className="font-bold text-red-800">
            {highLast24h} high-severity event{highLast24h === 1 ? "" : "s"} in the last 24 hours
          </p>
          <p className="text-sm text-red-700 mt-1">
            Review the red rows below. A high-severity event means someone reached for access their role does not allow,
            tried to open another member&rsquo;s record, or the system refused an outbound request it did not recognise.
          </p>
        </div>
      ) : (
        <div className="mb-4 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
          No high-severity events in the last 24 hours.
        </div>
      )}

      <div className="card p-4 mb-4 flex flex-wrap gap-3 items-center">
        <select className="input max-w-52" value={severity} onChange={(e) => { setSeverity(e.target.value); setPage(1); }} aria-label="Filter by severity">
          <option value="ALL">All severities</option>
          {["HIGH", "MEDIUM", "LOW"].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select className="input max-w-64" value={eventType} onChange={(e) => { setEventType(e.target.value); setPage(1); }} aria-label="Filter by event type">
          <option value="ALL">All event types</option>
          {Object.entries(TYPE_LABELS).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
        <select className="input max-w-48" value={days} onChange={(e) => { setDays(e.target.value); setPage(1); }} aria-label="Filter by period">
          {PERIODS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
        </select>
        <span className="text-sm text-gray-500 ml-auto">{data.total} event(s)</span>
      </div>

      <div className="card overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr><th>When</th><th>Severity</th><th>Event</th><th>Actor</th><th>IP address</th><th>Details</th></tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id} className={SEVERITY_ROW[e.severity] || ""}>
                <td className="whitespace-nowrap text-xs text-gray-600">{dateTimeFmt(e.timestamp)}</td>
                <td>
                  <span className={`inline-block rounded border px-2 py-0.5 text-xs font-bold ${SEVERITY_BADGE[e.severity] || ""}`}>
                    {e.severity}
                  </span>
                </td>
                <td className="text-sm font-semibold text-gray-800 whitespace-nowrap">
                  {TYPE_LABELS[e.eventType] || e.eventType}
                </td>
                <td className="text-xs text-gray-600 break-words">{actorOf(e)}</td>
                <td className="font-mono text-xs text-gray-500 whitespace-nowrap">{e.ipAddress || "-"}</td>
                <td><DetailCell details={e.details} /></td>
              </tr>
            ))}
            {events.length === 0 && (
              <tr><td colSpan={6} className="text-center text-gray-500 py-10">No events match these filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <Pager page={page} pageSize={50} total={data.total} totalPages={data.totalPages} onPage={setPage} label="events" />

      <p className="mt-4 text-xs text-gray-400">
        This log is append-only. Nothing in the workstation can edit or delete a security event, including for the
        Main Administrator; rows can only be removed directly in the database by the Trust owner.
      </p>
    </div>
  );
}
