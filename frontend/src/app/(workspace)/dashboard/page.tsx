"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  FolderKey,
  Terminal,
  Users,
} from "lucide-react";
import { ApiError, orgsApi, projectsApi } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { ErrorBanner, RoleBadge } from "@/components/ui";

export default function DashboardPage() {
  const { activeOrg, user, canManage } = useAuth();
  const orgId = activeOrg?.id;

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => projectsApi.list(orgId!),
    enabled: Boolean(orgId),
  });

  const membersQuery = useQuery({
    queryKey: ["members", orgId],
    queryFn: () => orgsApi.listMembers(orgId!),
    enabled: Boolean(orgId),
  });

  const projects = projectsQuery.data ?? [];
  const members = membersQuery.data ?? [];
  const loadError =
    projectsQuery.error instanceof ApiError
      ? projectsQuery.error
      : membersQuery.error instanceof ApiError
        ? membersQuery.error
        : null;

  const checklist = [
    {
      id: "org",
      title: "Isolate your organization workspace",
      detail: activeOrg
        ? `Active tenant: ${activeOrg.name} (${activeOrg.slug})`
        : "Switch or create organizations from the sidebar.",
      done: Boolean(activeOrg),
      href: "/dashboard",
      cta: null,
    },
    {
      id: "project",
      title: "Register a monitored service project",
      detail:
        projects.length > 0
          ? `${projects.length} project${projects.length === 1 ? "" : "s"} configured in this organization.`
          : "Create a project for each backend or worker service you want to monitor.",
      done: projects.length > 0,
      href: "/projects",
      cta: projects.length > 0 ? "Manage projects" : "Create project",
    },
    {
      id: "key",
      title: "Mint a project ingestion API key",
      detail:
        "Generate an op_live_* key scoped to a project so SDKs can submit errors to POST /api/v1/ingest/errors.",
      done: false,
      href: "/projects",
      cta: "Open API keys",
    },
    {
      id: "team",
      title: "Invite teammates and assign RBAC roles",
      detail:
        members.length > 1
          ? `${members.length} team members have access to this organization.`
          : "Add developers as members or leads as admins to collaborate on triage.",
      done: members.length > 1,
      href: "/team",
      cta: canManage ? "Manage team" : "View team",
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink">
            Workspace overview
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Signed in as {user?.full_name} in{" "}
            <span className="font-medium text-ink">{activeOrg?.name}</span>.
          </p>
        </div>
        {canManage && (
          <Link
            href="/projects"
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover"
          >
            <FolderKey className="h-4 w-4" strokeWidth={1.75} />
            Projects &amp; API keys
          </Link>
        )}
      </div>

      {loadError && (
        <ErrorBanner message={loadError.message} requestId={loadError.requestId} />
      )}

      {/* Compact operational summary strip */}
      <div className="grid grid-cols-1 divide-y divide-border rounded-lg border border-border bg-surface sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-ink-muted">Projects</p>
          <div className="mt-1 flex items-baseline justify-between">
            {projectsQuery.isLoading ? (
              <div className="h-6 w-10 animate-pulse rounded bg-border/60" />
            ) : (
              <p className="text-lg font-semibold text-ink tabular-nums">
                {projects.length}
              </p>
            )}
            <Link
              href="/projects"
              className="text-xs font-medium text-accent hover:underline"
            >
              View all
            </Link>
          </div>
        </div>

        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-ink-muted">Team members</p>
          <div className="mt-1 flex items-baseline justify-between">
            {membersQuery.isLoading ? (
              <div className="h-6 w-10 animate-pulse rounded bg-border/60" />
            ) : (
              <p className="text-lg font-semibold text-ink tabular-nums">
                {members.length}
              </p>
            )}
            <Link
              href="/team"
              className="text-xs font-medium text-accent hover:underline"
            >
              Manage
            </Link>
          </div>
        </div>

        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-ink-muted">Your access</p>
          <div className="mt-1 flex items-center justify-between gap-2">
            {activeOrg ? <RoleBadge role={activeOrg.role} /> : <span className="text-sm">—</span>}
            <span className="font-mono text-xs text-ink-muted truncate">
              {activeOrg?.slug}
            </span>
          </div>
        </div>
      </div>

      {/* Two-column workspace body */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        {/* Onboarding Checklist */}
        <section className="rounded-lg border border-border bg-surface lg:col-span-3">
          <div className="border-b border-border px-5 py-4">
            <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
              Quick-start setup
            </h2>
            <p className="mt-0.5 text-sm text-ink-secondary">
              Prepare your tenant credentials before wiring error ingestion.
            </p>
          </div>
          <ul className="divide-y divide-border">
            {checklist.map((item) => (
              <li
                key={item.id}
                className="flex items-start justify-between gap-4 px-5 py-3.5"
              >
                <div className="flex items-start gap-3">
                  {item.done ? (
                    <CheckCircle2
                      className="mt-0.5 h-4 w-4 shrink-0 text-success"
                      strokeWidth={2}
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle
                      className="mt-0.5 h-4 w-4 shrink-0 text-border-strong"
                      strokeWidth={1.75}
                      aria-hidden="true"
                    />
                  )}
                  <div>
                    <p
                      className={`text-sm font-medium ${
                        item.done ? "text-ink-secondary" : "text-ink"
                      }`}
                    >
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-muted leading-relaxed">
                      {item.detail}
                    </p>
                  </div>
                </div>
                {item.cta && (
                  <Link
                    href={item.href}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-ink transition-colors duration-150 hover:border-border-strong hover:bg-surface-subtle"
                  >
                    {item.cta}
                    <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>

        {/* Phase 2 Ingestion Readiness Panel */}
        <section className="flex flex-col justify-between rounded-lg border border-border bg-surface p-5 lg:col-span-2">
          <div>
            <div className="flex items-center gap-2 text-ink">
              <Terminal className="h-4 w-4 text-accent" strokeWidth={1.75} />
              <h2 className="text-base font-semibold tracking-[-0.015em]">
                Error ingestion pipeline
              </h2>
            </div>
            <p className="mt-2 text-sm text-ink-secondary leading-relaxed">
              No error events have been ingested yet. Phase 2 unlocks{" "}
              <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs text-ink">
                POST /api/v1/ingest/errors
              </code>
              , automatic secret redaction, deterministic fingerprinting, and
              the manual stack-trace analyzer.
            </p>
            <div className="mt-4 rounded-md border border-border bg-surface-subtle p-3">
              <p className="text-xs font-medium text-ink-secondary">
                Active tenant projects
              </p>
              {projects.length === 0 ? (
                <p className="mt-1 text-xs text-ink-muted">
                  No projects registered yet. Create one to mint your first{" "}
                  <span className="font-mono">op_live_*</span> key.
                </p>
              ) : (
                <ul className="mt-2 space-y-1.5">
                  {projects.slice(0, 4).map((project) => (
                    <li
                      key={project.id}
                      className="flex items-center justify-between text-xs"
                    >
                      <span className="font-medium text-ink truncate">
                        {project.name}
                      </span>
                      <span className="font-mono uppercase text-ink-muted">
                        {project.platform}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="mt-5 flex items-center gap-3 border-t border-border pt-4">
            <Link
              href="/projects"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-accent hover:underline"
            >
              Configure projects
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </Link>
            <span className="text-border-strong">·</span>
            <Link
              href="/team"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink hover:underline"
            >
              <Users className="h-3.5 w-3.5" strokeWidth={1.75} />
              Team permissions
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
