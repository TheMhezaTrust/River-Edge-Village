"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { api } from "@/lib/api-client";
import { useFetch, PageHeader, LoadingBlock, ErrorBlock, ConfirmButton } from "@/components/ws/common";
import { usePermissions, ReadOnlyNote } from "@/components/ws/permissions";
import { Modal, Field, StatusPill, Alert } from "@/components/ui";
import { zar, dateFmt, dateTimeFmt } from "@/lib/format";

const STATUSES = ["NEW", "CONTACTED", "CONVERTED", "CLOSED"];
// The progress-only tier (Operations / Site Manager) may not pick CONVERTED: that
// status belongs to the convert flow, which creates a member record the role
// cannot reach. An inquiry already converted is left alone rather than showing a
// dropdown whose value is not one of its options.
const PROGRESS_STATUSES = ["NEW", "CONTACTED", "CLOSED"];
const EMPTY = { name: "", email: "", phone: "", message: "", source: "PHONE", plotId: "" };
const EMPTY_CONVERT = { fullName: "", idNumber: "", phone: "", purchasePrice: "", paymentPlan: "", status: "RESERVED" };
const DEFAULT_SUBJECT = "Re: your inquiry to The Mheza Trust";
const HISTORY_ERROR = "Communication history could not be loaded.";
const EMPTY_CONTACT = { notes: "", followUpRequired: false, nextFollowUpDate: "" };

// A follow-up is "due" once its date is today or earlier. nextFollowUpDate is
// mirrored from the newest communication-log entry, so logging a fresh contact (which
// pushes the date out or clears it) automatically drops the lead off the Due list.
function isFollowUpDue(inquiry) {
  if (!inquiry?.nextFollowUpDate) return false;
  const endOfToday = new Date();
  endOfToday.setHours(23, 59, 59, 999);
  return new Date(inquiry.nextFollowUpDate) <= endOfToday;
}

// Green once the office has acknowledged the lead (Mark as Contacted, or a reply
// that actually delivered in-app); red while the prospect is still waiting. Driven
// by the `replied` flag the API computes, so the badge and the escalation cron can
// never disagree about the same inquiry.
function SlaBadge({ replied }) {
  return replied
    ? <span className="pill pill-replied">Replied</span>
    : <span className="pill pill-awaiting_reply">Awaiting Reply</span>;
}

// The current assignment as a list of user ids. The join table (assignees) is the
// source of truth; the legacy single assignedTo column is the fallback for a row
// that predates the multi-assignee backfill.
function assignedIdsOf(inquiry) {
  if (inquiry.assignees?.length) return inquiry.assignees.map((a) => a.id);
  return inquiry.assignedTo ? [inquiry.assignedTo] : [];
}

function assignedNamesOf(inquiry) {
  if (inquiry.assignees?.length) return inquiry.assignees.map((a) => a.name).join(", ");
  return inquiry.assignee?.name || "";
}

// Multi-assignee checkboxes. A lead can be handed to several people at once (e.g.
// both Lihle and Sydney for a site viewing) so whoever is free first picks it up.
// Selection is kept in local state and committed as the full id list on each tick,
// so rapid clicks never race a still-reloading props value. Read-only viewers just
// see the assigned names.
function AssigneeCell({ inquiry, users, canManage, onCommit }) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(() => assignedIdsOf(inquiry));
  const serverKey = assignedIdsOf(inquiry).join(",");
  useEffect(() => {
    setSel(serverKey ? serverKey.split(",").map(Number) : []);
  }, [serverKey]);

  const names = assignedNamesOf(inquiry);
  if (!canManage || !users) {
    return <span className="text-xs text-gray-500">{names || "Unassigned"}</span>;
  }
  const active = users.filter((u) => u.isActive !== false);
  const toggle = (id) => {
    const next = sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id];
    setSel(next);
    onCommit(inquiry.id, { assigneeIds: next });
  };
  return (
    <div>
      <button
        type="button"
        className="btn-ghost btn-sm text-xs whitespace-nowrap"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label={`Assignees for ${inquiry.name}`}
      >
        {sel.length ? `${sel.length} assigned` : "Assign"} {open ? "▴" : "▾"}
      </button>
      {names && !open && <div className="text-[11px] text-gray-500 max-w-[160px] truncate">{names}</div>}
      {open && (
        <div className="mt-1 rounded-lg border border-gray-200 bg-white p-2 space-y-1 min-w-[170px]">
          {active.length === 0 && <p className="text-xs text-gray-500">No active staff.</p>}
          {active.map((u) => (
            <label key={u.id} className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={sel.includes(u.id)} onChange={() => toggle(u.id)} />
              <span>{u.name}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}


export default function InquiriesPage() {
  return (
    <Suspense fallback={<LoadingBlock label="Loading inquiries…" />}>
      <InquiriesInner />
    </Suspense>
  );
}

function InquiriesInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { can } = usePermissions();
  const canManage = can("inquiries:manage");
  // Operations / Site Manager holds the narrow progress write instead: it may move
  // a lead to Contacted and add staff notes, but not create, delete, reassign,
  // rewrite the prospect's details, email them or convert them.
  const canProgress = canManage || can("inquiries:progress");
  const canConvert = can("members:manage");
  const canSetStatus = (i) => canManage || (canProgress && PROGRESS_STATUSES.includes(i.status));
  const { data: inquiries, loading, error, reload } = useFetch("/api/inquiries");
  const { data: plots } = useFetch("/api/plots");
  const [users, setUsers] = useState(null);

  const [statusFilter, setStatusFilter] = useState("ALL");
  const [q, setQ] = useState("");
  const [addOpen, setAddOpen] = useState(canManage && searchParams.get("new") === "1");
  const [form, setForm] = useState(EMPTY);
  const [viewing, setViewing] = useState(null);
  const [convertFor, setConvertFor] = useState(null);
  const [convertForm, setConvertForm] = useState(EMPTY_CONVERT);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState(null);

  // Detail modal: the full inquiry (including its communication history) is
  // fetched separately, because the list endpoint does not carry reply bodies.
  const [detail, setDetail] = useState(null);
  const [historyError, setHistoryError] = useState(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyForm, setReplyForm] = useState({ subject: DEFAULT_SUBJECT, message: "" });
  const [sending, setSending] = useState(false);
  const [replyNotice, setReplyNotice] = useState(null);
  const [replyError, setReplyError] = useState(null);

  // Communication-log modal: replaces the old one-click Mark as Contacted. The
  // button now opens this so the office records what was actually said and whether a
  // follow-up is owed, rather than silently flipping a flag.
  const [contactFor, setContactFor] = useState(null);
  const [contactForm, setContactForm] = useState(EMPTY_CONTACT);
  const [contactError, setContactError] = useState(null);
  const [savingContact, setSavingContact] = useState(false);
  // "Follow-ups Due" sub-tab: narrows the list to leads whose next follow-up date has
  // arrived and no new contact has been logged since.
  const [followUpsOnly, setFollowUpsOnly] = useState(false);

  useEffect(() => {
    if (!canManage) return;
    api.get("/api/admin/users").then(setUsers).catch(() => setUsers(null));
  }, [canManage]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const setConv = (k) => (e) => setConvertForm((f) => ({ ...f, [k]: e.target.value }));

  const filtered = useMemo(() => {
    if (!inquiries) return [];
    let list = inquiries;
    if (q.trim()) {
      const s = q.trim().toLowerCase();
      list = list.filter((i) => [i.name, i.email, i.phone, i.plot?.number, i.message].some((v) => (v || "").toLowerCase().includes(s)));
    }
    if (followUpsOnly) list = list.filter(isFollowUpDue);
    else if (statusFilter !== "ALL") list = list.filter((i) => i.status === statusFilter);
    return list;
  }, [inquiries, q, statusFilter, followUpsOnly]);

  const dueCount = useMemo(() => (inquiries || []).filter(isFollowUpDue).length, [inquiries]);

  const counts = useMemo(() => {
    const c = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    (inquiries || []).forEach((i) => { if (c[i.status] != null) c[i.status] += 1; });
    return c;
  }, [inquiries]);

  const total = inquiries?.length || 0;
  const conversionRate = total ? Math.round((counts.CONVERTED / total) * 100) : 0;
  const contactedRate = total ? Math.round(((counts.CONTACTED + counts.CONVERTED) / total) * 100) : 0;

  // Read the open inquiry back out of the reloaded list so the modal reflects a
  // status change (e.g. New → Contacted after a reply) without closing it.
  const current = viewing ? inquiries?.find((i) => i.id === viewing.id) || viewing : null;
  const viewingId = viewing?.id;

  useEffect(() => {
    if (!viewingId) {
      setDetail(null);
      return;
    }
    let alive = true;
    setHistoryError(null);
    api
      .get(`/api/inquiries/${viewingId}`)
      .then((d) => { if (alive) setDetail(d); })
      .catch(() => { if (alive) { setDetail(null); setHistoryError(HISTORY_ERROR); } });
    return () => { alive = false; };
  }, [viewingId]);

  async function loadDetail(id) {
    setHistoryError(null);
    try {
      setDetail(await api.get(`/api/inquiries/${id}`));
    } catch {
      setDetail(null);
      setHistoryError(HISTORY_ERROR);
    }
  }

  function closeView() {
    setViewing(null);
    setReplyOpen(false);
    setReplyNotice(null);
    setReplyError(null);
  }

  function openView(i) {
    setFormError(null);
    setReplyOpen(false);
    setReplyNotice(null);
    setReplyError(null);
    setViewing(i);
  }

  function openReply() {
    setReplyForm({ subject: DEFAULT_SUBJECT, message: "" });
    setReplyNotice(null);
    setReplyError(null);
    setReplyOpen(true);
  }

  async function submitReply(e) {
    e.preventDefault();
    setSending(true);
    setReplyError(null);
    setReplyNotice(null);
    try {
      const res = await api.post(`/api/inquiries/${current.id}/reply`, replyForm);
      setReplyOpen(false);
      setReplyNotice(
        res.status === "CONTACTED"
          ? `Email sent to ${res.to}. Status set to Contacted.`
          : `Email sent to ${res.to}.`
      );
      await Promise.all([loadDetail(current.id), reload()]);
    } catch (err) {
      setReplyError(err.message);
      // A failed send is recorded in the history too, so refresh it and let the
      // member of staff see what the provider reported.
      await loadDetail(current.id);
    } finally {
      setSending(false);
    }
  }

  async function putInquiry(id, patch) {
    try {
      await api.put(`/api/inquiries/${id}`, patch);
      reload();
    } catch (err) {
      setFormError(err.message);
    }
  }

  // Open the communication-log modal for an inquiry. Staff often reply from a
  // personal Gmail or over WhatsApp, which leaves no trace here, so logging a contact
  // is how they tell the system the prospect was reached: it appends a permanent note,
  // flips the SLA badge green and schedules (or clears) the next follow-up.
  function openContact(i) {
    setContactForm(EMPTY_CONTACT);
    setContactError(null);
    setContactFor(i);
  }

  async function submitContact(e) {
    e.preventDefault();
    setSavingContact(true);
    setContactError(null);
    const id = contactFor.id;
    try {
      await api.post(`/api/inquiries/${id}/log`, {
        notes: contactForm.notes,
        followUpRequired: contactForm.followUpRequired,
        nextFollowUpDate: contactForm.followUpRequired ? contactForm.nextFollowUpDate : null,
      });
      setContactFor(null);
      await Promise.all([loadDetail(id), reload()]);
      setReplyNotice("Contact logged — Response SLA is now Replied.");
    } catch (err) {
      setContactError(err.message);
    } finally {
      setSavingContact(false);
    }
  }

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      await api.post("/api/inquiries", { ...form, plotId: form.plotId || null });
      setAddOpen(false);
      setForm(EMPTY);
      reload();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function openConvert(i) {
    setConvertForm({ ...EMPTY_CONVERT, fullName: i.name, phone: i.phone });
    setFormError(null);
    setConvertFor(i);
  }

  async function submitConvert(e) {
    e.preventDefault();
    setSaving(true);
    setFormError(null);
    try {
      const body = { ...convertForm };
      if (!body.purchasePrice) delete body.purchasePrice;
      const member = await api.post(`/api/inquiries/${convertFor.id}/convert`, body);
      setConvertFor(null);
      router.push(`/workstation/members/${member.id}`);
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading && !inquiries) return <LoadingBlock label="Loading inquiries…" />;
  if (error) return <ErrorBlock message={error} />;

  return (
    <div>
      <PageHeader
        title="Inquiry Management"
        subtitle={`${total} inquiries · qualify, assign, follow up and convert to members`}
        actions={canManage ? <button className="btn-primary btn-sm" onClick={() => setAddOpen(true)}>+ Add Inquiry</button> : undefined}
      />

      {!canProgress && <div className="mb-4"><ReadOnlyNote label="all inquiries" /></div>}

      {formError && !addOpen && !convertFor && (
        <div className="mb-4"><Alert type="error" onClose={() => setFormError(null)}>{formError}</Alert></div>
      )}

      {/* Stat chips + filters */}
      <div className="card p-4 mb-4 flex flex-wrap gap-3 items-center">
        <div className="flex flex-wrap gap-2">
          {["ALL", ...STATUSES].map((s) => (
            <button
              key={s}
              className={`btn-sm rounded-full px-3 border ${!followUpsOnly && statusFilter === s ? "btn-primary" : "btn-outline"}`}
              onClick={() => { setStatusFilter(s); setFollowUpsOnly(false); }}
            >
              {s === "ALL" ? `All (${total})` : `${s.charAt(0) + s.slice(1).toLowerCase()} (${counts[s]})`}
            </button>
          ))}
          <button
            className={`btn-sm rounded-full px-3 border ${followUpsOnly ? "btn-primary" : dueCount > 0 ? "border-amber-300 text-amber-700 bg-amber-50" : "btn-outline"}`}
            onClick={() => setFollowUpsOnly((v) => !v)}
            aria-pressed={followUpsOnly}
          >
            Follow-ups Due ({dueCount})
          </button>
        </div>
        <input className="input max-w-xs ml-auto" placeholder="Search name, email, phone, plot…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search inquiries" />
      </div>

      <div className="card overflow-x-auto">
        <table className="table-base">
          <thead>
            <tr>
              <th>Name</th><th>Contact</th><th>Plot</th><th>Source</th><th>Status</th><th>Response SLA</th><th>Assignee</th><th>Received</th><th></th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((i) => (
              <tr key={i.id}>
                <td className="font-semibold text-forest-700">
                  {i.name}
                  {i.latestLog?.notes && (
                    <div className="font-normal text-[11px] text-gray-500 max-w-[220px] truncate" title={i.latestLog.notes}>
                      “{i.latestLog.notes}”
                    </div>
                  )}
                </td>
                <td className="text-xs text-gray-600">{i.phone}<br />{i.email}</td>
                <td>{i.plot ? `Plot ${i.plot.number}` : "-"}</td>
                <td className="text-xs">{i.source}</td>
                <td>
                  {canSetStatus(i) ? (
                    <select
                      className="input btn-sm py-0.5 text-xs"
                      value={i.status}
                      onChange={(e) => putInquiry(i.id, { status: e.target.value })}
                      aria-label={`Status for ${i.name}`}
                    >
                      {(canManage ? STATUSES : PROGRESS_STATUSES).map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  ) : null}
                  <div className={canSetStatus(i) ? "mt-1" : ""}><StatusPill status={i.status} /></div>
                </td>
                <td>
                  <SlaBadge replied={i.replied} />
                  {isFollowUpDue(i) && (
                    <div className="mt-1 text-[11px] font-semibold text-amber-600 whitespace-nowrap">Follow-up {dateFmt(i.nextFollowUpDate)}</div>
                  )}
                </td>
                <td>
                  <AssigneeCell inquiry={i} users={users} canManage={canManage} onCommit={putInquiry} />
                </td>
                <td className="text-xs whitespace-nowrap">{dateFmt(i.createdAt)}</td>
                <td className="whitespace-nowrap">
                  <button className="btn-ghost btn-sm" onClick={() => openView(i)}>View</button>
                  {canConvert && i.status !== "CONVERTED" && i.status !== "CLOSED" && (
                    <button className="btn-ghost btn-sm text-forest-700" onClick={() => openConvert(i)}>Convert</button>
                  )}
                  {canManage && (
                    <ConfirmButton
                      label="Delete"
                      className="btn-ghost btn-sm text-red-600"
                      confirmText={`Delete inquiry from ${i.name}?`}
                      onConfirm={async () => { await api.del(`/api/inquiries/${i.id}`); reload(); }}
                    />
                  )}
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={9} className="text-center text-gray-500 py-10">No inquiries match your filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Reports strip */}
      <div className="grid gap-4 sm:grid-cols-3 mt-4">
        <div className="card p-4 text-center">
          <p className="text-xs uppercase tracking-wide text-gray-500 font-semibold">Total Inquiries</p>
          <p className="text-2xl font-bold text-forest-700">{total}</p>
        </div>
        <div className="card p-4 text-center">
          <p className="text-xs uppercase tracking-wide text-gray-500 font-semibold">Conversion Rate</p>
          <p className="text-2xl font-bold text-forest-700">{conversionRate}%</p>
          <p className="text-xs text-gray-500">{counts.CONVERTED} converted</p>
        </div>
        <div className="card p-4 text-center">
          <p className="text-xs uppercase tracking-wide text-gray-500 font-semibold">Contacted</p>
          <p className="text-2xl font-bold text-amber-600">{contactedRate}%</p>
          <p className="text-xs text-gray-500">{counts.CONTACTED + counts.CONVERTED} engaged</p>
        </div>
      </div>

      {/* Add inquiry modal */}
      <Modal open={addOpen} onClose={() => setAddOpen(false)} title="Add Inquiry">
        {formError && <div className="mb-4"><Alert type="error">{formError}</Alert></div>}
        <form onSubmit={submit} className="grid gap-4">
          <Field label="Full Name" required><input className="input" required value={form.name} onChange={set("name")} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email"><input className="input" type="email" value={form.email} onChange={set("email")} /></Field>
            <Field label="Phone"><input className="input" value={form.phone} onChange={set("phone")} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Source">
              <select className="input" value={form.source} onChange={set("source")}>
                {["PHONE", "EMAIL", "WEBSITE", "WALK_IN", "REFERRAL", "SOCIAL_MEDIA"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
              </select>
            </Field>
            <Field label="Interested Plot">
              <select className="input" value={form.plotId} onChange={set("plotId")}>
                <option value="">- None -</option>
                {plots?.filter((p) => p.status === "AVAILABLE").map((p) => <option key={p.id} value={p.id}>Plot {p.number} (Block {p.block})</option>)}
              </select>
            </Field>
          </div>
          <Field label="Message"><textarea className="input" rows={3} value={form.message} onChange={set("message")} /></Field>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setAddOpen(false)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Saving…" : "Add Inquiry"}</button>
          </div>
        </form>
      </Modal>

      {/* View modal */}
      <Modal open={!!current} onClose={closeView} title={`Inquiry · ${current?.name || ""}`} wide>
        {current && (
          <div className="space-y-4">
            {replyNotice && <Alert type="success" onClose={() => setReplyNotice(null)}>{replyNotice}</Alert>}
            {replyError && <Alert type="error" onClose={() => setReplyError(null)}>{replyError}</Alert>}

            <div className="flex flex-wrap items-center gap-2">
              <StatusPill status={current.status} />
              <SlaBadge replied={current.replied} />
              <span className="text-xs text-gray-500">Received {dateTimeFmt(current.createdAt)}</span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 text-sm">
              <p><span className="font-semibold text-gray-700">Email:</span> {current.email || "-"}</p>
              <p><span className="font-semibold text-gray-700">Phone:</span> {current.phone || "-"}</p>
              <p><span className="font-semibold text-gray-700">Plot:</span> {current.plot ? `Plot ${current.plot.number}` : "-"}</p>
              <p><span className="font-semibold text-gray-700">Source:</span> {current.source}</p>
              <p><span className="font-semibold text-gray-700">Assignee{current.assignees?.length > 1 ? "s" : ""}:</span> {assignedNamesOf(current) || "Unassigned"}</p>
              <p>
                <span className="font-semibold text-gray-700">Next follow-up:</span>{" "}
                {current.nextFollowUpDate ? dateFmt(current.nextFollowUpDate) : "-"}
                {isFollowUpDue(current) && <span className="ml-1 text-amber-600 font-semibold">(due)</span>}
              </p>
            </div>
            {current.message && (
              <div>
                <p className="label">Message</p>
                <p className="text-sm text-gray-700 rounded-lg bg-gray-50 border border-gray-200 p-3">{current.message}</p>
              </div>
            )}
            <div>
              <p className="label">Internal Notes</p>
              <textarea
                className="input"
                rows={3}
                defaultValue={current.notes || ""}
                placeholder={canProgress ? "Add notes visible to staff only…" : "No notes."}
                readOnly={!canProgress}
                onBlur={(e) => {
                  if (canProgress && e.target.value !== (current.notes || "")) putInquiry(current.id, { notes: e.target.value });
                }}
              />
            </div>
            <div>
              <p className="label">Communication Log</p>
              {historyError ? (
                <p className="text-xs text-red-600">{historyError}</p>
              ) : !detail ? (
                <p className="text-xs text-gray-500">Loading log…</p>
              ) : detail.logs?.length ? (
                <ul className="space-y-2">
                  {detail.logs.map((l) => (
                    <li key={l.id} className="rounded-lg border border-gray-200 p-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
                        <span className="font-semibold text-gray-700">{l.authorName}</span>
                        <span>· {dateTimeFmt(l.createdAt)}</span>
                        {l.followUpRequired && l.nextFollowUpDate
                          ? <span className="pill pill-reserved">Follow-up {dateFmt(l.nextFollowUpDate)}</span>
                          : <span className="pill pill-none">No further action</span>}
                      </div>
                      <p className="mt-2 text-sm text-gray-700 whitespace-pre-wrap">{l.notes}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-gray-500">No contacts logged yet. Use “Mark as Contacted” below to record the first one.</p>
              )}
            </div>

            <div>
              <p className="label">Email History</p>
              {historyError ? (
                <p className="text-xs text-red-600">{historyError}</p>
              ) : !detail ? (
                <p className="text-xs text-gray-500">Loading history…</p>
              ) : detail.replies?.length ? (
                <ul className="space-y-2">
                  {detail.replies.map((r) => (
                    <li key={r.id} className="rounded-lg border border-gray-200 p-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-500">
                        <StatusPill status={r.status} />
                        <span className="font-semibold text-gray-700">{r.subject}</span>
                        <span>to {r.toEmail}</span>
                        <span>· {dateTimeFmt(r.createdAt)}</span>
                        {r.sentBy?.name && <span>· sent by {r.sentBy.name}</span>}
                      </div>
                      <p className="mt-2 text-sm text-gray-700 whitespace-pre-wrap">{r.body}</p>
                      {r.error && <p className="mt-2 text-xs text-red-600">{r.error}</p>}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-gray-500">No emails have been sent to this customer yet.</p>
              )}
            </div>

            {canManage && replyOpen && (
              <form onSubmit={submitReply} className="grid gap-3 rounded-lg border border-forest-200 bg-forest-50 p-4">
                <p className="text-xs text-gray-600">
                  Replying to <span className="font-semibold">{current.name}</span> at {current.email}.
                  A successful send moves this inquiry to Contacted.
                </p>
                <Field label="Subject">
                  <input
                    className="input"
                    value={replyForm.subject}
                    maxLength={200}
                    onChange={(e) => setReplyForm((f) => ({ ...f, subject: e.target.value }))}
                  />
                </Field>
                <Field label="Message" required>
                  <textarea
                    className="input"
                    rows={6}
                    required
                    maxLength={5000}
                    value={replyForm.message}
                    placeholder={`Dear ${current.name}, …`}
                    onChange={(e) => setReplyForm((f) => ({ ...f, message: e.target.value }))}
                  />
                </Field>
                <p className="text-xs text-gray-500">
                  The customer&apos;s reply is routed to the Trust inbox. Every send — including a failed one — is recorded in the history above.
                </p>
                <div className="flex justify-end gap-2">
                  <button type="button" className="btn-ghost" onClick={() => setReplyOpen(false)} disabled={sending}>Cancel</button>
                  <button type="submit" className="btn-primary" disabled={sending || !replyForm.message.trim()}>
                    {sending ? "Sending…" : "Send"}
                  </button>
                </div>
              </form>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                {canManage && (
                  current.email ? (
                    <button className="btn-primary btn-sm" onClick={() => (replyOpen ? setReplyOpen(false) : openReply())}>
                      {replyOpen ? "Hide reply box" : "Reply to Customer"}
                    </button>
                  ) : (
                    <span className="text-xs text-gray-500">This inquiry has no email address, so a reply cannot be sent.</span>
                  )
                )}
                {canProgress && (
                  <button className="btn-outline btn-sm" onClick={() => openContact(current)}>
                    {current.replied ? "Log Contact" : "Mark as Contacted"}
                  </button>
                )}
                {current.replied && current.markedContactedAt && (
                  <span className="text-xs text-gray-500">Contacted {dateTimeFmt(current.markedContactedAt)}</span>
                )}
              </div>
              <button className="btn-outline" onClick={closeView}>Close</button>
            </div>
          </div>
        )}
      </Modal>

      {/* Log Contact modal */}
      <Modal open={!!contactFor} onClose={() => setContactFor(null)} title={`Log Contact · ${contactFor?.name || ""}`}>
        {contactError && <div className="mb-4"><Alert type="error">{contactError}</Alert></div>}
        <form onSubmit={submitContact} className="grid gap-4">
          <p className="text-xs text-gray-600">
            Record what was said on this contact. Saving flips the Response SLA to green and, if a follow-up
            is owed, puts the inquiry into the Follow-ups Due list until the next contact is logged.
          </p>
          <Field label="Communication Notes" required>
            <textarea
              className="input"
              rows={4}
              required
              maxLength={4000}
              value={contactForm.notes}
              placeholder='Exactly what the client said, e.g. "Requested viewing for Saturday", "Needs 2 weeks to pay"'
              onChange={(e) => setContactForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </Field>
          <Field label="Follow-up Required?" required>
            <select
              className="input"
              value={contactForm.followUpRequired ? "YES" : "NO"}
              onChange={(e) => setContactForm((f) => ({ ...f, followUpRequired: e.target.value === "YES" }))}
            >
              <option value="NO">No Further Action Needed</option>
              <option value="YES">Yes - Schedule Follow-up</option>
            </select>
          </Field>
          {contactForm.followUpRequired && (
            <Field label="Next Follow-up Date" required>
              <input
                className="input"
                type="date"
                required
                value={contactForm.nextFollowUpDate}
                onChange={(e) => setContactForm((f) => ({ ...f, nextFollowUpDate: e.target.value }))}
              />
            </Field>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setContactFor(null)} disabled={savingContact}>Cancel</button>
            <button
              type="submit"
              className="btn-primary"
              disabled={savingContact || !contactForm.notes.trim() || (contactForm.followUpRequired && !contactForm.nextFollowUpDate)}
            >
              {savingContact ? "Saving…" : "Save Contact"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Convert modal */}
      <Modal open={!!convertFor} onClose={() => setConvertFor(null)} title={`Convert ${convertFor?.name || ""} to Member`}>
        {formError && <div className="mb-4"><Alert type="error">{formError}</Alert></div>}
        <form onSubmit={submitConvert} className="grid gap-4">
          <Field label="Full Name" required><input className="input" required value={convertForm.fullName} onChange={setConv("fullName")} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="ID Number"><input className="input" value={convertForm.idNumber} onChange={setConv("idNumber")} /></Field>
            <Field label="Phone"><input className="input" value={convertForm.phone} onChange={setConv("phone")} /></Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Purchase Price">
              <input className="input" type="number" min="0" value={convertForm.purchasePrice} onChange={setConv("purchasePrice")} placeholder={convertFor?.plot ? String(convertFor.plot.price ?? "") : "75000"} />
            </Field>
            <Field label="Payment Plan">
              <select className="input" value={convertForm.paymentPlan} onChange={setConv("paymentPlan")}>
                <option value="">-</option><option value="FULL">Full payment</option><option value="PLAN_6">6 months</option><option value="PLAN_12">12 months</option><option value="PLAN_24">24 months</option>
              </select>
            </Field>
          </div>
          <Field label="Plot Status After Conversion">
            <select className="input" value={convertForm.status} onChange={setConv("status")}>
              <option value="RESERVED">Reserved</option><option value="SOLD">Sold</option>
            </select>
          </Field>
          {convertFor?.plot && <p className="text-xs text-gray-500">Plot {convertFor.plot.number} will be linked to the new member{convertFor.plot.price ? ` at ${zar(convertFor.plot.price)}` : ""}.</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-ghost" onClick={() => setConvertFor(null)}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? "Converting…" : "Convert to Member"}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
