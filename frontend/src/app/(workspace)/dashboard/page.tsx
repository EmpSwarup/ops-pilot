"use client";

import { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowRight,
  RefreshCw,
  Terminal,
  X,
} from "lucide-react";
import {
  ApiError,
  incidentsApi,
  metricsApi,
  projectsApi,
  type MetricsRange,
  type Severity,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import {
  ErrorBanner,
  IncidentStatusBadge,
  SeverityBadge,
  formatDurationMinutes,
  formatRelativeTime,
} from "@/components/ui";

const RANGES: Array<{ value: MetricsRange; label: string }> = [
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
  { value: "30d", label: "30d" },
];

const SEVERITY_ORDER: Array<{
  key: Severity;
  label: string;
  barClass: string;
  dotClass: string;
}> = [
  { key: "critical", label: "Critical", barClass: "bg-danger", dotClass: "bg-danger" },
  { key: "high", label: "High", barClass: "bg-[#EA580C]", dotClass: "bg-[#EA580C]" },
  { key: "medium", label: "Medium", barClass: "bg-[#D97706]", dotClass: "bg-[#D97706]" },
  { key: "low", label: "Low", barClass: "bg-ink-muted", dotClass: "bg-ink-muted" },
];

function formatBucketTick(iso: string, range: MetricsRange): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  if (range === "24h") {
    return new Intl.DateTimeFormat("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
    }).format(date);
  }
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatTooltipBucket(iso: string, range: MetricsRange): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  if (range === "24h") {
    return `${new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "UTC",
    }).format(date)} UTC`;
  }
  return `${new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date)} (UTC)`;
}

export default function DashboardPage() {
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.id;

  const [range, setRange] = useState<MetricsRange>("24h");
  const [projectId, setProjectId] = useState("");
  const [environment, setEnvironment] = useState("");
  const [serviceName, setServiceName] = useState("");

  const hasFilters = Boolean(projectId || environment || serviceName);

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => projectsApi.list(orgId!),
    enabled: Boolean(orgId),
  });

  const metricsQuery = useQuery({
    queryKey: ["overview-metrics", orgId, range, projectId, environment, serviceName],
    queryFn: () =>
      metricsApi.getOverview(orgId!, {
        range,
        project_id: projectId || undefined,
        environment: environment || undefined,
        service_name: serviceName || undefined,
      }),
    enabled: Boolean(orgId),
  });

  const recentIncidentsQuery = useQuery({
    queryKey: ["incidents", orgId, "recent", projectId, environment, serviceName],
    queryFn: () =>
      incidentsApi.list(orgId!, {
        limit: 8,
        offset: 0,
        project_id: projectId || undefined,
        environment: environment || undefined,
        service_name: serviceName || undefined,
      }),
    enabled: Boolean(orgId),
  });

  const projects = projectsQuery.data ?? [];
  const overview = metricsQuery.data;
  const recentIncidents = recentIncidentsQuery.data?.items ?? [];

  const activeSeverityTotal = overview
    ? SEVERITY_ORDER.reduce((sum, item) => sum + (overview.by_severity[item.key] ?? 0), 0)
    : 0;

  const loadError =
    metricsQuery.error instanceof ApiError
      ? metricsQuery.error
      : recentIncidentsQuery.error instanceof ApiError
        ? recentIncidentsQuery.error
        : null;

  const clearFilters = () => {
    setProjectId("");
    setEnvironment("");
    setServiceName("");
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink">
            Monitoring overview
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Error volume, open incidents, and response health for{" "}
            <span className="font-medium text-ink">{activeOrg?.name}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void metricsQuery.refetch();
              void recentIncidentsQuery.refetch();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-2 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
            Refresh
          </button>
          <Link
            href="/analyze"
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover"
          >
            <Terminal className="h-4 w-4" strokeWidth={1.75} />
            Analyze raw log
          </Link>
        </div>
      </div>

      {/* Range & Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-border bg-surface px-3.5 py-2.5">
        <div
          role="group"
          aria-label="Time range"
          className="inline-flex rounded-md border border-border bg-surface-subtle p-0.5"
        >
          {RANGES.map((item) => {
            const active = range === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => setRange(item.value)}
                className={`rounded px-2.5 py-1 text-xs font-medium transition-colors duration-150 ${
                  active
                    ? "bg-surface text-ink shadow-[0_1px_2px_rgba(15,23,42,0.08)]"
                    : "text-ink-secondary hover:text-ink"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <select
          aria-label="Filter by project"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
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
          aria-label="Filter by environment"
          value={environment}
          onChange={(e) => setEnvironment(e.target.value)}
          className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
        >
          <option value="">All environments</option>
          {(overview?.available_environments ?? []).map((env) => (
            <option key={env} value={env}>
              {env}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by service"
          value={serviceName}
          onChange={(e) => setServiceName(e.target.value)}
          className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
        >
          <option value="">All services</option>
          {(overview?.available_services ?? []).map((svc) => (
            <option key={svc} value={svc}>
              {svc}
            </option>
          ))}
        </select>

        {hasFilters && (
          <button
            type="button"
            onClick={clearFilters}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            Clear
          </button>
        )}
      </div>

      {loadError && (
        <ErrorBanner message={loadError.message} requestId={loadError.requestId} />
      )}

      {/* Compact Operational KPI Strip */}
      <div className="grid grid-cols-2 divide-y divide-border rounded-lg border border-border bg-surface sm:grid-cols-5 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-ink-muted">Error events ({range})</p>
          {metricsQuery.isLoading ? (
            <div className="mt-1.5 h-6 w-12 animate-pulse rounded bg-border/60" />
          ) : (
            <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
              {overview?.total_events ?? 0}
            </p>
          )}
        </div>

        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-ink-muted">Open incidents</p>
          {metricsQuery.isLoading ? (
            <div className="mt-1.5 h-6 w-12 animate-pulse rounded bg-border/60" />
          ) : (
            <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
              {overview?.open_incidents ?? 0}
            </p>
          )}
        </div>

        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-ink-muted">Investigating</p>
          {metricsQuery.isLoading ? (
            <div className="mt-1.5 h-6 w-12 animate-pulse rounded bg-border/60" />
          ) : (
            <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
              {overview?.investigating_incidents ?? 0}
            </p>
          )}
        </div>

        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-ink-muted">Mean time to resolve</p>
          {metricsQuery.isLoading ? (
            <div className="mt-1.5 h-6 w-14 animate-pulse rounded bg-border/60" />
          ) : (
            <p className="mt-1 text-lg font-semibold text-ink tabular-nums">
              {formatDurationMinutes(overview?.mttr_minutes)}
            </p>
          )}
        </div>

        <div className="col-span-2 px-4 py-3.5 sm:col-span-1">
          <p className="text-xs font-medium text-ink-muted">Projects</p>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            {projectsQuery.isLoading ? (
              <div className="h-6 w-10 animate-pulse rounded bg-border/60" />
            ) : (
              <p className="text-lg font-semibold text-ink tabular-nums">
                {projects.length}
              </p>
            )}
            <Link href="/projects" className="text-xs font-medium text-accent hover:underline">
              Keys
            </Link>
          </div>
        </div>
      </div>

      {/* Charts Row: Error Volume + Active Severity Breakdown */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <section className="rounded-lg border border-border bg-surface p-5 lg:col-span-3">
          <div className="flex items-baseline justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
                Error volume
              </h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                Ingested error events grouped by UTC {range === "24h" ? "hour" : "day"}.
              </p>
            </div>
            <span className="font-mono text-xs text-ink-muted tabular-nums">
              {overview?.total_events ?? 0} total
            </span>
          </div>

          <div className="mt-4 h-60 w-full">
            {metricsQuery.isLoading ? (
              <div className="h-full w-full animate-pulse rounded-md bg-border/40" />
            ) : !overview || overview.total_events === 0 ? (
              <div className="flex h-full flex-col items-center justify-center rounded-md border border-dashed border-border-strong bg-surface-subtle/50 px-4 text-center">
                <p className="text-sm font-medium text-ink">
                  No error events recorded in the last {range}
                </p>
                <p className="mt-1 max-w-sm text-xs text-ink-muted">
                  Send events from the Python SDK or paste a stack trace in Quick Analyze to
                  see volume trends populate live.
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <Link
                    href="/analyze"
                    className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
                  >
                    <Terminal className="h-3.5 w-3.5" strokeWidth={1.75} />
                    Paste a stack trace
                  </Link>
                  <Link
                    href="/projects"
                    className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-ink-secondary hover:border-border-strong hover:text-ink"
                  >
                    Manage API keys
                  </Link>
                </div>
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={overview.error_volume}
                  margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                >
                  <CartesianGrid stroke="#E2E8F0" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="bucket"
                    tickFormatter={(val: string) => formatBucketTick(val, range)}
                    tick={{ fontSize: 11, fill: "#64748B" }}
                    axisLine={{ stroke: "#DDE2EA" }}
                    tickLine={false}
                    minTickGap={24}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: "#64748B" }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    labelFormatter={(label) => formatTooltipBucket(String(label), range)}
                    formatter={(value) => [`${value} events`, "Volume"]}
                    contentStyle={{
                      backgroundColor: "#FFFFFF",
                      border: "1px solid #DDE2EA",
                      borderRadius: "6px",
                      fontSize: "12px",
                      color: "#0F172A",
                      boxShadow: "0 8px 20px -4px rgba(15, 23, 42, 0.12)",
                    }}
                  />
                  <Area
                    type="monotone"
                    dataKey="count"
                    stroke="#1D4ED8"
                    strokeWidth={2}
                    fill="#DBEAFE"
                    fillOpacity={0.55}
                    activeDot={{ r: 4, fill: "#1D4ED8", stroke: "#FFFFFF", strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </section>

        {/* Active Incidents by Severity */}
        <section className="flex flex-col justify-between rounded-lg border border-border bg-surface p-5 lg:col-span-2">
          <div>
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
                  Active by severity
                </h2>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Open and investigating incidents.
                </p>
              </div>
              <span className="font-mono text-xs text-ink-muted tabular-nums">
                {activeSeverityTotal} active
              </span>
            </div>

            <div className="mt-5 space-y-4">
              {metricsQuery.isLoading
                ? Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-8 w-full animate-pulse rounded bg-border/40" />
                  ))
                : SEVERITY_ORDER.map((item) => {
                    const count = overview?.by_severity[item.key] ?? 0;
                    const pct =
                      activeSeverityTotal > 0 ? Math.round((count / activeSeverityTotal) * 100) : 0;
                    return (
                      <div key={item.key} className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="inline-flex items-center gap-2 font-medium text-ink">
                            <span
                              className={`h-2 w-2 rounded-full ${item.dotClass}`}
                              aria-hidden="true"
                            />
                            {item.label}
                          </span>
                          <span className="font-mono text-ink-secondary tabular-nums">
                            {count}
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle">
                          <div
                            className={`h-full rounded-full transition-all duration-200 ${item.barClass}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-border pt-3.5 text-xs text-ink-muted">
            <span>
              Resolved:{" "}
              <strong className="font-medium text-ink tabular-nums">
                {overview?.resolved_incidents ?? 0}
              </strong>
            </span>
            <Link href="/incidents" className="font-medium text-accent hover:underline">
              Explore incidents
            </Link>
          </div>
        </section>
      </div>

      {/* Recent Incidents Feed */}
      <section className="overflow-hidden rounded-lg border border-border bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-5 py-3.5">
          <div>
            <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
              Recent incidents
            </h2>
            <p className="text-xs text-ink-muted">
              Latest deduplicated error groups ordered by most recent occurrence.
            </p>
          </div>
          <Link
            href="/incidents"
            className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
          >
            View all incidents
            <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
          </Link>
        </div>

        {recentIncidentsQuery.isLoading ? (
          <div className="space-y-2 p-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-12 w-full animate-pulse rounded bg-border/40" />
            ))}
          </div>
        ) : recentIncidents.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-medium text-ink">No incidents match the current filters</p>
            <p className="mt-1 text-xs text-ink-muted">
              {hasFilters
                ? "Clear your filters to inspect all organization incidents."
                : "Ingest an error via SDK or test a stack trace in Quick Analyze."}
            </p>
            <div className="mt-4 flex justify-center gap-2">
              {hasFilters ? (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-subtle"
                >
                  Clear filters
                </button>
              ) : (
                <Link
                  href="/analyze"
                  className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover"
                >
                  Open Quick Analyze
                </Link>
              )}
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {recentIncidents.map((incident) => (
              <li key={incident.id}>
                <Link
                  href={`/incidents/${incident.id}`}
                  className="flex flex-col gap-2 px-5 py-3.5 transition-colors duration-150 hover:bg-surface-subtle/60 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={incident.severity} />
                      <IncidentStatusBadge status={incident.status} />
                      <span className="truncate text-sm font-medium text-ink">
                        {incident.title}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                      <span className="font-mono text-ink-secondary">{incident.service_name}</span>
                      <span>·</span>
                      <span className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
                        {incident.environment}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-4 text-xs text-ink-secondary tabular-nums">
                    <span title="Total occurrences">
                      <strong className="font-semibold text-ink">
                        {incident.occurrence_count}
                      </strong>{" "}
                      {incident.occurrence_count === 1 ? "event" : "events"}
                    </span>
                    <span className="w-16 text-right text-ink-muted">
                      {formatRelativeTime(incident.last_seen_at)}
                    </span>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
