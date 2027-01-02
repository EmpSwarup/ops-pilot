"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  Terminal,
  X,
} from "lucide-react";
import {
  ApiError,
  incidentsApi,
  metricsApi,
  projectsApi,
  type IncidentStatus,
  type Severity,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import {
  ErrorBanner,
  IncidentStatusBadge,
  SeverityBadge,
  TriageStatusBadge,
  formatRelativeTime,
} from "@/components/ui";

const PAGE_SIZE = 20;
const STATUS_OPTIONS: IncidentStatus[] = ["open", "investigating", "resolved"];
const SEVERITY_OPTIONS: Severity[] = ["critical", "high", "medium", "low"];
const DEFAULT_ENVIRONMENTS = ["production", "staging", "development"];

export default function IncidentsPage() {
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.id;

  const [search, setSearch] = useState("");
  const [projectId, setProjectId] = useState("");
  const [status, setStatus] = useState<IncidentStatus | "">("");
  const [severity, setSeverity] = useState<Severity | "">("");
  const [environment, setEnvironment] = useState("");
  const [serviceName, setServiceName] = useState("");
  const [offset, setOffset] = useState(0);

  const hasFilters = Boolean(
    search.trim() || projectId || status || severity || environment || serviceName
  );

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => projectsApi.list(orgId!),
    enabled: Boolean(orgId),
  });

  const facetsQuery = useQuery({
    queryKey: ["incident-facets", orgId],
    queryFn: () => metricsApi.getOverview(orgId!, { range: "30d" }),
    enabled: Boolean(orgId),
  });

  const incidentsQuery = useQuery({
    queryKey: [
      "incidents",
      orgId,
      search.trim(),
      projectId,
      status,
      severity,
      environment,
      serviceName,
      offset,
    ],
    queryFn: () =>
      incidentsApi.list(orgId!, {
        q: search.trim() || undefined,
        project_id: projectId || undefined,
        status: status || undefined,
        severity: severity || undefined,
        environment: environment || undefined,
        service_name: serviceName || undefined,
        limit: PAGE_SIZE,
        offset,
      }),
    enabled: Boolean(orgId),
  });

  const projects = projectsQuery.data ?? [];
  const environments = Array.from(
    new Set([...DEFAULT_ENVIRONMENTS, ...(facetsQuery.data?.available_environments ?? [])])
  ).sort();
  const services = facetsQuery.data?.available_services ?? [];

  const items = incidentsQuery.data?.items ?? [];
  const total = incidentsQuery.data?.total ?? 0;
  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + items.length, total);
  const hasPrev = offset > 0;
  const hasNext = offset + PAGE_SIZE < total;

  const updateFilter = <T,>(setter: (val: T) => void) => (val: T) => {
    setter(val);
    setOffset(0);
  };

  const clearFilters = () => {
    setSearch("");
    setProjectId("");
    setStatus("");
    setSeverity("");
    setEnvironment("");
    setServiceName("");
    setOffset(0);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink">
            Incidents
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Deduplicated error groups across{" "}
            <span className="font-medium text-ink">{activeOrg?.name}</span>.
          </p>
        </div>

        <Link
          href="/analyze"
          className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover"
        >
          <Terminal className="h-4 w-4" strokeWidth={1.75} />
          Analyze raw log
        </Link>
      </div>

      {/* Filter Toolbar */}
      <div className="rounded-lg border border-border bg-surface p-3.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative min-w-[210px] flex-1">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
              strokeWidth={1.75}
              aria-hidden="true"
            />
            <input
              type="search"
              aria-label="Search incidents"
              placeholder="Search title or service..."
              value={search}
              onChange={(e) => updateFilter(setSearch)(e.target.value)}
              className="block w-full rounded-md border border-border bg-surface py-1.5 pl-8 pr-3 text-xs text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
          </div>

          <select
            aria-label="Filter by project"
            value={projectId}
            onChange={(e) => updateFilter(setProjectId)(e.target.value)}
            className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
          >
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by status"
            value={status}
            onChange={(e) => updateFilter(setStatus)(e.target.value as IncidentStatus | "")}
            className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs capitalize text-ink focus:border-accent focus:outline-none"
          >
            <option value="">All statuses</option>
            {STATUS_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by severity"
            value={severity}
            onChange={(e) => updateFilter(setSeverity)(e.target.value as Severity | "")}
            className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs capitalize text-ink focus:border-accent focus:outline-none"
          >
            <option value="">All severities</option>
            {SEVERITY_OPTIONS.map((sev) => (
              <option key={sev} value={sev}>
                {sev}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by environment"
            value={environment}
            onChange={(e) => updateFilter(setEnvironment)(e.target.value)}
            className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
          >
            <option value="">All environments</option>
            {environments.map((env) => (
              <option key={env} value={env}>
                {env}
              </option>
            ))}
          </select>

          {services.length > 0 && (
            <select
              aria-label="Filter by service"
              value={serviceName}
              onChange={(e) => updateFilter(setServiceName)(e.target.value)}
              className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
            >
              <option value="">All services</option>
              {services.map((svc) => (
                <option key={svc} value={svc}>
                  {svc}
                </option>
              ))}
            </select>
          )}

          {hasFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Error State */}
      {incidentsQuery.error && (
        <div className="space-y-2">
          <ErrorBanner
            message={
              incidentsQuery.error instanceof ApiError
                ? incidentsQuery.error.message
                : "Unable to load incidents."
            }
            requestId={
              incidentsQuery.error instanceof ApiError
                ? incidentsQuery.error.requestId
                : undefined
            }
          />
          <button
            type="button"
            onClick={() => void incidentsQuery.refetch()}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-subtle"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
            Retry
          </button>
        </div>
      )}

      {/* Incident Table */}
      <section className="overflow-hidden rounded-lg border border-border bg-surface">
        {incidentsQuery.isLoading ? (
          <div className="space-y-2.5 p-5">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-12 w-full animate-pulse rounded bg-border/40" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <h2 className="text-base font-semibold text-ink">
              {hasFilters ? "No incidents match your filters" : "No incidents yet"}
            </h2>
            <p className="mx-auto mt-1 max-w-md text-sm text-ink-secondary">
              {hasFilters
                ? "Try broadening your search query or clearing active status and severity filters."
                : "Send exceptions from the Python SDK or paste a stack trace in Quick Analyze to create your first incident."}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              {hasFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-md border border-border bg-surface px-3.5 py-2 text-xs font-medium text-ink hover:bg-surface-subtle"
                >
                  Clear filters
                </button>
              ) : (
                <>
                  <Link
                    href="/analyze"
                    className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-2 text-xs font-medium text-white hover:bg-accent-hover"
                  >
                    <Terminal className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Analyze raw log
                  </Link>
                  <Link
                    href="/projects"
                    className="rounded-md border border-border bg-surface px-3.5 py-2 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink"
                  >
                    Configure project API keys
                  </Link>
                </>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-subtle/60 text-xs text-ink-muted">
                    <th className="px-4 py-2.5 font-medium">Severity</th>
                    <th className="px-4 py-2.5 font-medium">Incident</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">AI triage</th>
                    <th className="px-4 py-2.5 text-right font-medium">Events</th>
                    <th className="px-4 py-2.5 text-right font-medium">Last seen</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {items.map((incident) => (
                    <tr
                      key={incident.id}
                      className="transition-colors duration-150 hover:bg-surface-subtle/50"
                    >
                      <td className="whitespace-nowrap px-4 py-3 align-top">
                        <SeverityBadge severity={incident.severity} />
                      </td>
                      <td className="min-w-[260px] px-4 py-3 align-top">
                        <Link
                          href={`/incidents/${incident.id}`}
                          className="font-medium text-ink hover:text-accent hover:underline"
                        >
                          {incident.title}
                        </Link>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                          <span className="font-mono text-ink-secondary">
                            {incident.service_name}
                          </span>
                          <span>·</span>
                          <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                            {incident.environment}
                          </span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 align-top">
                        <IncidentStatusBadge status={incident.status} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 align-top">
                        <TriageStatusBadge status={incident.triage_status} />
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right align-top font-mono text-xs font-medium text-ink tabular-nums">
                        {incident.occurrence_count}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right align-top text-xs text-ink-muted tabular-nums">
                        {formatRelativeTime(incident.last_seen_at)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Pagination Footer */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-surface-subtle/40 px-4 py-3 text-xs text-ink-secondary">
              <p className="tabular-nums">
                Showing <strong className="font-medium text-ink">{pageStart}</strong>–
                <strong className="font-medium text-ink">{pageEnd}</strong> of{" "}
                <strong className="font-medium text-ink">{total}</strong> incidents
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={!hasPrev}
                  onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2.5 py-1.5 font-medium text-ink transition-colors duration-150 hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <ChevronLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                  Previous
                </button>
                <button
                  type="button"
                  disabled={!hasNext}
                  onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-surface px-2.5 py-1.5 font-medium text-ink transition-colors duration-150 hover:bg-surface-subtle disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
                </button>
              </div>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
