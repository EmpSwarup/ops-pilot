"use client";

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  History,
  MessageSquare,
  Send,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import {
  ApiError,
  auditLogsApi,
  incidentsApi,
  orgsApi,
  type AuditLog,
  type ErrorEvent,
  type IncidentStatus,
  type Severity,
  type UpdateIncidentPayload,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import {
  ErrorBanner,
  IncidentStatusBadge,
  Modal,
  SeverityBadge,
  TriageStatusBadge,
  formatDateTime,
  formatRelativeTime,
} from "@/components/ui";

const STATUS_OPTIONS: IncidentStatus[] = ["open", "investigating", "resolved"];
const SEVERITY_OPTIONS: Severity[] = ["critical", "high", "medium", "low"];
const EVENTS_PAGE_SIZE = 10;

function formatAuditAction(log: AuditLog): string {
  const labels: Record<string, string> = {
    "incident.created": "created incident",
    "incident.updated": "updated incident",
    "incident.resolved": "resolved incident",
    "incident.reopened": "auto-reopened incident on new occurrence",
    "incident.commented": "commented on incident",
  };
  return labels[log.action] ?? log.action.replaceAll(".", " ");
}

function summarizeAuditMetadata(metadata: Record<string, unknown>): string | null {
  const parts: string[] = [];
  if (metadata.status) parts.push(`status → ${String(metadata.status)}`);
  if (metadata.severity) parts.push(`severity → ${String(metadata.severity)}`);
  if ("assignee_id" in metadata) {
    parts.push(metadata.assignee_id ? "reassigned" : "unassigned");
  }
  if (metadata.resolution_note) {
    parts.push(`note: "${String(metadata.resolution_note)}"`);
  }
  if (metadata.changes && typeof metadata.changes === "object") {
    for (const [k, v] of Object.entries(metadata.changes as Record<string, unknown>)) {
      parts.push(`${k}: ${JSON.stringify(v)}`);
    }
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export default function IncidentDetailPage() {
  const params = useParams<{ id: string }>();
  const incidentId = params?.id ?? "";
  const queryClient = useQueryClient();
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.id;

  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [eventsOffset, setEventsOffset] = useState(0);
  const [activeTab, setActiveTab] = useState<"comments" | "audit">("comments");
  const [commentBody, setCommentBody] = useState("");
  const [resolveModalOpen, setResolveModalOpen] = useState(false);
  const [resolutionNote, setResolutionNote] = useState("");
  const [copiedTarget, setCopiedTarget] = useState<"fingerprint" | "stack" | null>(null);
  const [actionError, setActionError] = useState<{ message: string; requestId?: string } | null>(
    null
  );

  const incidentQuery = useQuery({
    queryKey: ["incident", orgId, incidentId],
    queryFn: () => incidentsApi.get(orgId!, incidentId),
    enabled: Boolean(orgId && incidentId),
  });

  const membersQuery = useQuery({
    queryKey: ["members", orgId],
    queryFn: () => orgsApi.listMembers(orgId!),
    enabled: Boolean(orgId),
  });

  const eventsQuery = useQuery({
    queryKey: ["incident-events", orgId, incidentId, eventsOffset],
    queryFn: () =>
      incidentsApi.listEvents(orgId!, incidentId, {
        limit: EVENTS_PAGE_SIZE,
        offset: eventsOffset,
      }),
    enabled: Boolean(orgId && incidentId),
  });

  const commentsQuery = useQuery({
    queryKey: ["incident-comments", orgId, incidentId],
    queryFn: () => incidentsApi.listComments(orgId!, incidentId),
    enabled: Boolean(orgId && incidentId),
  });

  const auditLogsQuery = useQuery({
    queryKey: ["incident-audit-logs", orgId, incidentId],
    queryFn: () =>
      auditLogsApi.list(orgId!, {
        resource_type: "incident",
        resource_id: incidentId,
        limit: 50,
        offset: 0,
      }),
    enabled: Boolean(orgId && incidentId),
  });

  const updateMutation = useMutation({
    mutationFn: (payload: UpdateIncidentPayload) =>
      incidentsApi.update(orgId!, incidentId, payload),
    onSuccess: (updated) => {
      queryClient.setQueryData(["incident", orgId, incidentId], updated);
      void queryClient.invalidateQueries({ queryKey: ["incidents", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["incident-audit-logs", orgId, incidentId] });
      void queryClient.invalidateQueries({ queryKey: ["overview-metrics", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["incident-facets", orgId] });
      setActionError(null);
      setResolveModalOpen(false);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setActionError({ message: err.message, requestId: err.requestId });
      } else {
        setActionError({ message: "Unable to update incident." });
      }
    },
  });

  const commentMutation = useMutation({
    mutationFn: (body: string) => incidentsApi.createComment(orgId!, incidentId, { body }),
    onSuccess: () => {
      setCommentBody("");
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ["incident-comments", orgId, incidentId] });
      queryClient.invalidateQueries({ queryKey: ["incident-audit-logs", orgId, incidentId] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setActionError({ message: err.message, requestId: err.requestId });
      } else {
        setActionError({ message: "Unable to post comment." });
      }
    },
  });

  const incident = incidentQuery.data;
  const members = membersQuery.data ?? [];
  const comments = commentsQuery.data ?? [];
  const auditLogs = auditLogsQuery.data?.items ?? [];

  const eventsList: ErrorEvent[] =
    eventsQuery.data?.items ?? incident?.recent_events ?? [];
  const eventsTotal = eventsQuery.data?.total ?? eventsList.length;
  const selectedEvent =
    eventsList.find((e) => e.id === selectedEventId) ?? eventsList[0] ?? null;

  const handleCopy = async (text: string, target: "fingerprint" | "stack") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      setTimeout(() => setCopiedTarget(null), 1800);
    } catch {
      // Clipboard API may be blocked in non-HTTPS contexts.
    }
  };

  const handleStatusChange = (nextStatus: IncidentStatus) => {
    if (!incident || nextStatus === incident.status) return;
    if (nextStatus === "resolved") {
      setResolutionNote(incident.resolution_note ?? "");
      setResolveModalOpen(true);
      return;
    }
    updateMutation.mutate({ status: nextStatus });
  };

  const handleResolveSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    updateMutation.mutate({
      status: "resolved",
      resolution_note: resolutionNote.trim() || null,
    });
  };

  const handleCommentSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = commentBody.trim();
    if (!trimmed) return;
    commentMutation.mutate(trimmed);
  };

  if (incidentQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-5 w-28 animate-pulse rounded bg-border/60" />
        <div className="h-8 w-2/3 animate-pulse rounded bg-border/60" />
        <div className="h-64 w-full animate-pulse rounded-lg bg-border/40" />
      </div>
    );
  }

  if (incidentQuery.error || !incident) {
    return (
      <div className="space-y-4">
        <Link
          href="/incidents"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          Back to incidents
        </Link>
        <ErrorBanner
          message={
            incidentQuery.error instanceof ApiError
              ? incidentQuery.error.message
              : "Incident could not be loaded."
          }
          requestId={
            incidentQuery.error instanceof ApiError ? incidentQuery.error.requestId : undefined
          }
        />
      </div>
    );
  }

  const requestContextEntries = selectedEvent
    ? Object.entries(selectedEvent.request_context ?? {})
    : [];
  const tagEntries = selectedEvent ? Object.entries(selectedEvent.tags ?? {}) : [];

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Header */}
      <div>
        <Link
          href="/incidents"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
          Incidents
        </Link>

        <div className="mt-2.5 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h1 className="break-words text-xl font-semibold tracking-[-0.02em] text-ink sm:text-2xl">
              {incident.title}
            </h1>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-ink-secondary">
              <SeverityBadge severity={incident.severity} />
              <IncidentStatusBadge status={incident.status} />
              <TriageStatusBadge status={incident.triage_status} />
              <span className="font-mono text-ink-secondary">{incident.service_name}</span>
              <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                {incident.environment}
              </span>
              <button
                type="button"
                onClick={() => handleCopy(incident.fingerprint, "fingerprint")}
                title="Copy full fingerprint"
                className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-0.5 font-mono text-[11px] text-ink-muted transition-colors duration-150 hover:border-border-strong hover:text-ink"
              >
                <span>fp:{incident.fingerprint.slice(0, 10)}</span>
                {copiedTarget === "fingerprint" ? (
                  <Check className="h-3 w-3 text-success" strokeWidth={2} />
                ) : (
                  <Copy className="h-3 w-3" strokeWidth={1.75} />
                )}
              </button>
            </div>
          </div>

          {/* Triage Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <div>
              <label htmlFor="incident-status" className="sr-only">
                Incident status
              </label>
              <select
                id="incident-status"
                aria-label="Incident status"
                value={incident.status}
                disabled={updateMutation.isPending}
                onChange={(e) => handleStatusChange(e.target.value as IncidentStatus)}
                className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs font-medium capitalize text-ink focus:border-accent focus:outline-none disabled:opacity-60"
              >
                {STATUS_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="incident-severity" className="sr-only">
                Incident severity
              </label>
              <select
                id="incident-severity"
                aria-label="Incident severity"
                value={incident.severity}
                disabled={updateMutation.isPending}
                onChange={(e) =>
                  updateMutation.mutate({ severity: e.target.value as Severity })
                }
                className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs font-medium capitalize text-ink focus:border-accent focus:outline-none disabled:opacity-60"
              >
                {SEVERITY_OPTIONS.map((sev) => (
                  <option key={sev} value={sev}>
                    {sev}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="incident-assignee" className="sr-only">
                Assignee
              </label>
              <select
                id="incident-assignee"
                aria-label="Assignee"
                value={incident.assignee_id ?? ""}
                disabled={updateMutation.isPending}
                onChange={(e) =>
                  updateMutation.mutate({
                    assignee_id: e.target.value || null,
                  })
                }
                className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-ink focus:border-accent focus:outline-none disabled:opacity-60"
              >
                <option value="">Unassigned</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.full_name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>

      {actionError && (
        <ErrorBanner message={actionError.message} requestId={actionError.requestId} />
      )}

      {/* Resolved Callout Banner */}
      {incident.status === "resolved" && (
        <div
          role="status"
          className="flex items-start gap-3 rounded-lg border border-[#A7F3D0] bg-success-subtle px-4 py-3 text-sm text-success"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              Resolved {incident.resolved_at ? formatDateTime(incident.resolved_at) : ""}
            </p>
            {incident.resolution_note ? (
              <p className="mt-1 text-xs text-success/90 leading-relaxed">
                {incident.resolution_note}
              </p>
            ) : (
              <p className="mt-0.5 text-xs text-success/80">
                No resolution note recorded. Re-occurrences will automatically reopen this
                incident.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 cols: Event Inspector + Comments/Audit */}
        <div className="space-y-6 lg:col-span-2">
          {/* Event & Stack Trace Inspector */}
          <section className="overflow-hidden rounded-lg border border-border bg-surface">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
              <div>
                <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
                  Stack trace &amp; event inspector
                </h2>
                <p className="text-xs text-ink-muted tabular-nums">
                  {incident.occurrence_count} total{" "}
                  {incident.occurrence_count === 1 ? "occurrence" : "occurrences"} · First seen{" "}
                  {formatDateTime(incident.first_seen_at)} · Last seen{" "}
                  {formatRelativeTime(incident.last_seen_at)}
                </p>
              </div>
              {selectedEvent && selectedEvent.redaction_count > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md border border-[#A7F3D0] bg-success-subtle px-2 py-0.5 text-xs font-medium text-success tabular-nums">
                  <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
                  {selectedEvent.redaction_count}{" "}
                  {selectedEvent.redaction_count === 1 ? "secret" : "secrets"} scrubbed
                </span>
              )}
            </div>

            {eventsList.length === 0 ? (
              <div className="px-5 py-8 text-center text-sm text-ink-muted">
                No error events recorded for this incident.
              </div>
            ) : (
              <div className="p-5 space-y-4">
                {/* Occurrence Selector Strip */}
                {eventsList.length > 1 && (
                  <div>
                    <div className="flex items-center justify-between text-xs text-ink-muted">
                      <span>Occurrence timeline</span>
                      {eventsTotal > EVENTS_PAGE_SIZE && (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={eventsOffset === 0}
                            onClick={() =>
                              setEventsOffset((prev) => Math.max(0, prev - EVENTS_PAGE_SIZE))
                            }
                            aria-label="Newer events"
                            className="rounded border border-border p-1 hover:bg-surface-subtle disabled:opacity-40"
                          >
                            <ChevronLeft className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={eventsOffset + EVENTS_PAGE_SIZE >= eventsTotal}
                            onClick={() => setEventsOffset((prev) => prev + EVENTS_PAGE_SIZE)}
                            aria-label="Older events"
                            className="rounded border border-border p-1 hover:bg-surface-subtle disabled:opacity-40"
                          >
                            <ChevronRight className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-1">
                      {eventsList.map((ev) => {
                        const isSelected = selectedEvent?.id === ev.id;
                        return (
                          <button
                            key={ev.id}
                            type="button"
                            onClick={() => setSelectedEventId(ev.id)}
                            className={`shrink-0 rounded-md border px-2.5 py-1.5 text-left text-xs transition-colors duration-150 ${
                              isSelected
                                ? "border-accent bg-accent-subtle text-accent font-medium"
                                : "border-border bg-surface text-ink-secondary hover:border-border-strong hover:text-ink"
                            }`}
                          >
                            <div className="tabular-nums">{formatDateTime(ev.occurred_at)}</div>
                            {ev.release && (
                              <div className="font-mono text-[11px] opacity-80">{ev.release}</div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {selectedEvent && (
                  <>
                    {/* Event Summary */}
                    <div className="rounded-md border border-border bg-surface-subtle/60 px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-ink">
                          {selectedEvent.error_type}
                        </span>
                        <div className="flex items-center gap-2 text-xs text-ink-muted tabular-nums">
                          {selectedEvent.release && (
                            <span className="rounded border border-border bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                              {selectedEvent.release}
                            </span>
                          )}
                          <span>{formatDateTime(selectedEvent.occurred_at)}</span>
                        </div>
                      </div>
                      <p className="mt-1 break-words font-mono text-xs text-ink-secondary leading-relaxed">
                        {selectedEvent.message}
                      </p>
                    </div>

                    {/* Stack Trace Code Block */}
                    {selectedEvent.stack_trace && (
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-ink-secondary">
                            Stack trace
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(selectedEvent.stack_trace!, "stack")}
                            className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-xs font-medium text-ink hover:bg-surface-subtle"
                          >
                            {copiedTarget === "stack" ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-success" strokeWidth={2} />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                                Copy stack trace
                              </>
                            )}
                          </button>
                        </div>
                        <pre className="mt-1.5 max-h-96 overflow-auto rounded-md border border-border bg-[#0F172A] p-3.5 font-mono text-xs leading-relaxed text-[#E2E8F0]">
                          {selectedEvent.stack_trace}
                        </pre>
                      </div>
                    )}

                    {/* Raw Log Block (when different from stack trace) */}
                    {selectedEvent.raw_log &&
                      selectedEvent.raw_log !== selectedEvent.stack_trace && (
                        <div>
                          <span className="text-xs font-medium text-ink-secondary">Raw log</span>
                          <pre className="mt-1.5 max-h-60 overflow-auto rounded-md border border-border bg-surface-subtle p-3 font-mono text-xs leading-relaxed text-ink">
                            {selectedEvent.raw_log}
                          </pre>
                        </div>
                      )}

                    {/* Request Context & Tags */}
                    {(requestContextEntries.length > 0 || tagEntries.length > 0) && (
                      <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2">
                        {requestContextEntries.length > 0 && (
                          <div className="rounded-md border border-border p-3">
                            <h3 className="text-xs font-semibold text-ink">Request context</h3>
                            <dl className="mt-2 space-y-1.5 text-xs">
                              {requestContextEntries.map(([k, v]) => (
                                <div key={k} className="flex justify-between gap-3">
                                  <dt className="font-mono text-ink-muted">{k}</dt>
                                  <dd className="truncate font-mono text-ink">
                                    {typeof v === "object" ? JSON.stringify(v) : String(v)}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        )}
                        {tagEntries.length > 0 && (
                          <div className="rounded-md border border-border p-3">
                            <h3 className="text-xs font-semibold text-ink">Tags</h3>
                            <dl className="mt-2 space-y-1.5 text-xs">
                              {tagEntries.map(([k, v]) => (
                                <div key={k} className="flex justify-between gap-3">
                                  <dt className="font-mono text-ink-muted">{k}</dt>
                                  <dd className="truncate font-mono text-ink">
                                    {typeof v === "object" ? JSON.stringify(v) : String(v)}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </section>

          {/* Comments & Audit History Tabs */}
          <section className="overflow-hidden rounded-lg border border-border bg-surface">
            <div
              role="tablist"
              aria-label="Incident activity"
              className="flex border-b border-border bg-surface-subtle/50 px-4"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "comments"}
                onClick={() => setActiveTab("comments")}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-3 text-xs font-medium transition-colors duration-150 ${
                  activeTab === "comments"
                    ? "border-accent text-ink"
                    : "border-transparent text-ink-muted hover:text-ink"
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.75} />
                Comments ({comments.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "audit"}
                onClick={() => setActiveTab("audit")}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-3 text-xs font-medium transition-colors duration-150 ${
                  activeTab === "audit"
                    ? "border-accent text-ink"
                    : "border-transparent text-ink-muted hover:text-ink"
                }`}
              >
                <History className="h-3.5 w-3.5" strokeWidth={1.75} />
                Activity log ({auditLogs.length})
              </button>
            </div>

            {activeTab === "comments" ? (
              <div className="p-5 space-y-4">
                {comments.length === 0 ? (
                  <p className="text-sm text-ink-muted">
                    No discussion yet. Document findings, suspected commits, or mitigation steps.
                  </p>
                ) : (
                  <ul className="space-y-3">
                    {comments.map((comment) => (
                      <li
                        key={comment.id}
                        className="rounded-md border border-border bg-surface-subtle/50 px-3.5 py-2.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-ink">
                            {comment.author.full_name}
                          </span>
                          <span className="text-ink-muted tabular-nums">
                            {formatRelativeTime(comment.created_at)}
                          </span>
                        </div>
                        <p className="mt-1.5 whitespace-pre-wrap text-sm text-ink-secondary leading-relaxed">
                          {comment.body}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}

                <form onSubmit={handleCommentSubmit} className="space-y-2.5 pt-2">
                  <label htmlFor="incident-comment" className="block text-xs font-medium text-ink">
                    Add a comment
                  </label>
                  <textarea
                    id="incident-comment"
                    rows={3}
                    placeholder="Share investigation notes or debugging evidence..."
                    value={commentBody}
                    onChange={(e) => setCommentBody(e.target.value)}
                    className="block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={commentMutation.isPending || commentBody.trim().length === 0}
                      className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-1.5 text-xs font-medium text-white transition-colors duration-150 hover:bg-accent-hover disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" strokeWidth={1.75} />
                      {commentMutation.isPending ? "Posting..." : "Post comment"}
                    </button>
                  </div>
                </form>
              </div>
            ) : (
              <div className="p-5">
                {auditLogsQuery.isLoading ? (
                  <div className="space-y-2">
                    <div className="h-9 w-full animate-pulse rounded bg-border/40" />
                    <div className="h-9 w-full animate-pulse rounded bg-border/40" />
                  </div>
                ) : auditLogs.length === 0 ? (
                  <p className="text-sm text-ink-muted">No audit activity recorded yet.</p>
                ) : (
                  <ul className="divide-y divide-border">
                    {auditLogs.map((log) => {
                      const detail = summarizeAuditMetadata(log.metadata);
                      return (
                        <li
                          key={log.id}
                          className="flex items-start justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
                        >
                          <div className="min-w-0">
                            <p className="text-ink">
                              <span className="font-medium">
                                {log.actor?.full_name ?? "System"}
                              </span>{" "}
                              <span className="text-ink-secondary">{formatAuditAction(log)}</span>
                            </p>
                            {detail && (
                              <p className="mt-0.5 font-mono text-[11px] text-ink-muted">
                                {detail}
                              </p>
                            )}
                          </div>
                          <span className="shrink-0 text-ink-muted tabular-nums">
                            {formatDateTime(log.created_at)}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: AI Triage Status + Incident Metadata */}
        <div className="space-y-6">
          <section className="rounded-lg border border-border bg-surface p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-accent" strokeWidth={1.75} aria-hidden="true" />
                <h2 className="text-sm font-semibold text-ink">AI root-cause triage</h2>
              </div>
              <TriageStatusBadge status={incident.triage_status} />
            </div>
            <p className="mt-2.5 text-xs text-ink-secondary leading-relaxed">
              Automated Gemini root-cause hypotheses, confidence scoring, evidence bullets, and
              similar past resolutions (PostgreSQL FTS +{" "}
              <code className="font-mono text-ink">pgvector</code>) arrive in Phase 4.
            </p>
            <div className="mt-3.5 rounded-md border border-border bg-surface-subtle/60 px-3 py-2.5 text-xs text-ink-muted">
              Current state:{" "}
              <span className="font-mono font-medium text-ink">{incident.triage_status}</span>
            </div>
          </section>

          <section className="rounded-lg border border-border bg-surface p-5">
            <h2 className="text-sm font-semibold text-ink">Incident details</h2>
            <dl className="mt-3 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-ink-muted">Assignee</dt>
                <dd className="font-medium text-ink">
                  {incident.assignee?.full_name ?? "Unassigned"}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-ink-muted">Service</dt>
                <dd className="font-mono text-ink">{incident.service_name}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-ink-muted">Environment</dt>
                <dd className="font-mono text-ink">{incident.environment}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-ink-muted">Occurrences</dt>
                <dd className="font-mono font-medium text-ink tabular-nums">
                  {incident.occurrence_count}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="inline-flex items-center gap-1 text-ink-muted">
                  <Clock className="h-3 w-3" strokeWidth={1.75} />
                  First seen
                </dt>
                <dd className="text-ink tabular-nums">
                  {formatDateTime(incident.first_seen_at)}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="inline-flex items-center gap-1 text-ink-muted">
                  <Clock className="h-3 w-3" strokeWidth={1.75} />
                  Last seen
                </dt>
                <dd className="text-ink tabular-nums">
                  {formatDateTime(incident.last_seen_at)}
                </dd>
              </div>
            </dl>
          </section>
        </div>
      </div>

      {/* Resolve Incident Modal */}
      <Modal
        open={resolveModalOpen}
        onClose={() => setResolveModalOpen(false)}
        title="Resolve incident"
        description="Record how this failure was fixed so future similar incidents surface your resolution."
      >
        <form onSubmit={handleResolveSubmit} className="space-y-4">
          <div>
            <label htmlFor="resolution-note" className="block text-sm font-medium text-ink">
              Resolution note{" "}
              <span className="font-normal text-ink-muted">(optional)</span>
            </label>
            <textarea
              id="resolution-note"
              rows={4}
              autoFocus
              placeholder="e.g. Increased SQLAlchemy pool_size from 5 to 20 and fixed leaked session in webhook handler."
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setResolveModalOpen(false)}
              className="rounded-md border border-border bg-surface px-3.5 py-2 text-sm font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={updateMutation.isPending}
              className="rounded-md bg-success px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-[#065F46] disabled:opacity-60"
            >
              {updateMutation.isPending ? "Resolving..." : "Mark as resolved"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
