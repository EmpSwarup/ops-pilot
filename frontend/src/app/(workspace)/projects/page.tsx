"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FolderPlus,
  KeyRound,
  Lock,
  Plus,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import {
  ApiError,
  projectsApi,
  type ApiKey,
  type CreatedApiKey,
  type Project,
  type ProjectPlatform,
} from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { env } from "@/lib/env";
import { ErrorBanner, Modal, formatShortDate } from "@/components/ui";

const PLATFORMS: Array<{ value: ProjectPlatform; label: string }> = [
  { value: "python", label: "Python" },
  { value: "node", label: "Node.js" },
  { value: "go", label: "Go" },
  { value: "other", label: "Other" },
];

const createProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Project name must be at least 2 characters")
    .max(80, "Project name must be 80 characters or fewer"),
  platform: z.enum(["python", "node", "go", "other"]),
});

type CreateProjectValues = z.infer<typeof createProjectSchema>;

const createKeySchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Key name must be at least 2 characters")
    .max(80, "Key name must be 80 characters or fewer"),
  rate_limit_per_min: z.coerce
    .number()
    .int("Must be a whole number")
    .min(1, "Minimum 1 request/min")
    .max(10_000, "Maximum 10,000 requests/min"),
});

type CreateKeyValues = z.infer<typeof createKeySchema>;

function buildPythonSnippet(apiKey: string, projectSlug: string): string {
  return `import httpx

httpx.post(
    "${env.NEXT_PUBLIC_API_URL}/api/v1/ingest/errors",
    headers={"X-API-Key": "${apiKey}"},
    json={
        "error_type": "OperationalError",
        "message": "Database connection pool exhausted",
        "service_name": "${projectSlug}",
        "environment": "production",
    },
    timeout=5.0,
)`;
}

function ProjectKeysPanel({
  orgId,
  project,
  canManage,
  onMintKey,
  onRequestRevoke,
}: {
  orgId: string;
  project: Project;
  canManage: boolean;
  onMintKey: (project: Project) => void;
  onRequestRevoke: (project: Project, key: ApiKey) => void;
}) {
  const keysQuery = useQuery({
    queryKey: ["project-keys", orgId, project.id],
    queryFn: () => projectsApi.listKeys(orgId, project.id),
  });

  const keys = keysQuery.data ?? [];

  return (
    <div className="border-t border-border bg-surface-subtle/60 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-medium text-ink">Ingestion API keys</h3>
          <p className="text-xs text-ink-muted">
            Authenticate SDK requests via the{" "}
            <code className="font-mono text-ink-secondary">X-API-Key</code> header.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={() => onMintKey(project)}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium text-ink transition-colors duration-150 hover:border-border-strong hover:bg-surface-subtle"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={2} />
            Mint API key
          </button>
        )}
      </div>

      {keysQuery.error instanceof ApiError && (
        <ErrorBanner
          className="mt-3"
          message={keysQuery.error.message}
          requestId={keysQuery.error.requestId}
        />
      )}

      {keysQuery.isLoading ? (
        <div className="mt-3 space-y-2">
          <div className="h-9 w-full animate-pulse rounded bg-border/50" />
          <div className="h-9 w-full animate-pulse rounded bg-border/40" />
        </div>
      ) : keys.length === 0 ? (
        <div className="mt-3 rounded-md border border-dashed border-border-strong bg-surface px-4 py-5 text-center">
          <p className="text-sm font-medium text-ink">No API keys yet</p>
          <p className="mt-0.5 text-xs text-ink-muted">
            {canManage
              ? "Mint a key to ingest errors for this project."
              : "Ask an organization owner or admin to mint an ingestion key."}
          </p>
        </div>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-md border border-border bg-surface">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-surface-subtle/70 text-ink-muted">
                <th className="px-3.5 py-2 font-medium">Name</th>
                <th className="px-3.5 py-2 font-medium">Prefix</th>
                <th className="px-3.5 py-2 font-medium">Status</th>
                <th className="px-3.5 py-2 font-medium">Rate limit</th>
                <th className="px-3.5 py-2 font-medium">Created</th>
                <th className="px-3.5 py-2 font-medium">Last used</th>
                {canManage && <th className="px-3.5 py-2 text-right font-medium">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {keys.map((key) => (
                <tr key={key.id} className="hover:bg-surface-subtle/40">
                  <td className="px-3.5 py-2.5 font-medium text-ink">{key.name}</td>
                  <td className="px-3.5 py-2.5 font-mono text-ink-secondary">
                    {key.key_prefix}…
                  </td>
                  <td className="px-3.5 py-2.5">
                    {key.is_active ? (
                      <span className="inline-flex items-center rounded border border-[#A7F3D0] bg-success-subtle px-1.5 py-0.5 text-[11px] font-medium text-success">
                        Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded border border-border bg-surface-subtle px-1.5 py-0.5 text-[11px] font-medium text-ink-muted">
                        Revoked
                      </span>
                    )}
                  </td>
                  <td className="px-3.5 py-2.5 text-ink-secondary tabular-nums">
                    {key.rate_limit_per_min}/min
                  </td>
                  <td className="px-3.5 py-2.5 text-ink-secondary tabular-nums">
                    {formatShortDate(key.created_at)}
                  </td>
                  <td className="px-3.5 py-2.5 text-ink-muted tabular-nums">
                    {formatShortDate(key.last_used_at)}
                  </td>
                  {canManage && (
                    <td className="px-3.5 py-2.5 text-right">
                      {key.is_active ? (
                        <button
                          type="button"
                          onClick={() => onRequestRevoke(project, key)}
                          className="inline-flex items-center gap-1 rounded px-2 py-1 font-medium text-danger transition-colors duration-150 hover:bg-danger-subtle"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Revoke
                        </button>
                      ) : (
                        <span className="text-ink-muted">
                          {key.revoked_at ? `Revoked ${formatShortDate(key.revoked_at)}` : "Revoked"}
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function ProjectsPage() {
  const queryClient = useQueryClient();
  const { activeOrg, canManage } = useAuth();
  const orgId = activeOrg?.id;

  const [expandedProjectIds, setExpandedProjectIds] = useState<Record<string, boolean>>({});
  const [createProjectOpen, setCreateProjectOpen] = useState(false);
  const [mintTargetProject, setMintTargetProject] = useState<Project | null>(null);
  const [revealedKey, setRevealedKey] = useState<{
    project: Project;
    key: CreatedApiKey;
  } | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<{
    project: Project;
    key: ApiKey;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<"key" | "snippet" | null>(null);
  const [modalError, setModalError] = useState<{ message: string; requestId?: string } | null>(
    null
  );

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => projectsApi.list(orgId!),
    enabled: Boolean(orgId),
  });

  const projectForm = useForm<CreateProjectValues>({
    resolver: zodResolver(createProjectSchema),
    defaultValues: { name: "", platform: "python" },
  });

  const keyForm = useForm<CreateKeyValues>({
    resolver: zodResolver(createKeySchema),
    defaultValues: { name: "", rate_limit_per_min: 120 },
  });

  const createProjectMutation = useMutation({
    mutationFn: (values: CreateProjectValues) => projectsApi.create(orgId!, values),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["projects", orgId] });
      setExpandedProjectIds((prev) => ({ ...prev, [created.id]: true }));
      projectForm.reset();
      setModalError(null);
      setCreateProjectOpen(false);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setModalError({ message: err.message, requestId: err.requestId });
      } else {
        setModalError({ message: "Unable to create project." });
      }
    },
  });

  const mintKeyMutation = useMutation({
    mutationFn: ({
      projectId,
      values,
    }: {
      projectId: string;
      values: CreateKeyValues;
    }) => projectsApi.createKey(orgId!, projectId, values),
    onSuccess: (created, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["project-keys", orgId, variables.projectId],
      });
      if (mintTargetProject) {
        setRevealedKey({ project: mintTargetProject, key: created });
      }
      setMintTargetProject(null);
      keyForm.reset({ name: "", rate_limit_per_min: 120 });
      setModalError(null);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setModalError({ message: err.message, requestId: err.requestId });
      } else {
        setModalError({ message: "Unable to mint API key." });
      }
    },
  });

  const revokeKeyMutation = useMutation({
    mutationFn: ({ projectId, keyId }: { projectId: string; keyId: string }) =>
      projectsApi.revokeKey(orgId!, projectId, keyId),
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({
        queryKey: ["project-keys", orgId, variables.projectId],
      });
      setModalError(null);
      setRevokeTarget(null);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setModalError({ message: err.message, requestId: err.requestId });
      } else {
        setModalError({ message: "Unable to revoke API key." });
      }
    },
  });

  const toggleProject = (projectId: string) => {
    setExpandedProjectIds((prev) => ({ ...prev, [projectId]: !prev[projectId] }));
  };

  const handleCopy = async (text: string, field: "key" | "snippet") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {
      // Clipboard API may be blocked in non-HTTPS contexts.
    }
  };

  const projects = projectsQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink">
            Projects &amp; API keys
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Scope ingestion credentials per service inside{" "}
            <span className="font-medium text-ink">{activeOrg?.name}</span>.
          </p>
        </div>

        {canManage ? (
          <button
            type="button"
            onClick={() => {
              setModalError(null);
              setCreateProjectOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover"
          >
            <FolderPlus className="h-4 w-4" strokeWidth={1.75} />
            New project
          </button>
        ) : (
          <div className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs text-ink-secondary">
            <Lock className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
            Read-only access (member role)
          </div>
        )}
      </div>

      {projectsQuery.error instanceof ApiError && (
        <ErrorBanner
          message={projectsQuery.error.message}
          requestId={projectsQuery.error.requestId}
        />
      )}

      {projectsQuery.isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="h-20 w-full animate-pulse rounded-lg bg-border/40" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface px-6 py-12 text-center">
          <KeyRound
            className="mx-auto h-7 w-7 text-ink-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold text-ink">No projects yet</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-secondary">
            Each project isolates error fingerprints and API keys for one service or
            runtime environment.
          </p>
          {canManage && (
            <button
              type="button"
              onClick={() => {
                setModalError(null);
                setCreateProjectOpen(true);
              }}
              className="mt-5 inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover"
            >
              <FolderPlus className="h-4 w-4" strokeWidth={1.75} />
              Create your first project
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {projects.map((project) => {
            const expanded = Boolean(expandedProjectIds[project.id]);
            return (
              <section
                key={project.id}
                className="overflow-hidden rounded-lg border border-border bg-surface"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                  <button
                    type="button"
                    onClick={() => toggleProject(project.id)}
                    aria-expanded={expanded}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left"
                  >
                    {expanded ? (
                      <ChevronDown
                        className="h-4 w-4 shrink-0 text-ink-muted"
                        strokeWidth={1.75}
                      />
                    ) : (
                      <ChevronRight
                        className="h-4 w-4 shrink-0 text-ink-muted"
                        strokeWidth={1.75}
                      />
                    )}
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="truncate text-sm font-semibold text-ink">
                          {project.name}
                        </span>
                        <span className="rounded border border-border bg-surface-subtle px-1.5 py-0.5 font-mono text-[11px] uppercase text-ink-secondary">
                          {project.platform}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-xs text-ink-muted">
                        {project.slug} · Created {formatShortDate(project.created_at)}
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => toggleProject(project.id)}
                      className="rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:text-ink"
                    >
                      {expanded ? "Hide keys" : "View keys"}
                    </button>
                    {canManage && (
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedProjectIds((prev) => ({ ...prev, [project.id]: true }));
                          setModalError(null);
                          setMintTargetProject(project);
                        }}
                        className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium text-white transition-colors duration-150 hover:bg-accent-hover"
                      >
                        <KeyRound className="h-3.5 w-3.5" strokeWidth={1.75} />
                        Mint key
                      </button>
                    )}
                  </div>
                </div>

                {expanded && orgId && (
                  <ProjectKeysPanel
                    orgId={orgId}
                    project={project}
                    canManage={canManage}
                    onMintKey={(proj) => {
                      setModalError(null);
                      setMintTargetProject(proj);
                    }}
                    onRequestRevoke={(proj, key) => {
                      setModalError(null);
                      setRevokeTarget({ project: proj, key });
                    }}
                  />
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Create Project Modal */}
      <Modal
        open={createProjectOpen}
        onClose={() => {
          setCreateProjectOpen(false);
          setModalError(null);
          projectForm.reset();
        }}
        title="Create project"
        description="Register a service to issue scoped ingestion API keys."
      >
        <form
          onSubmit={projectForm.handleSubmit((values) => createProjectMutation.mutate(values))}
          className="space-y-4"
          noValidate
        >
          {modalError && (
            <ErrorBanner message={modalError.message} requestId={modalError.requestId} />
          )}

          <div>
            <label htmlFor="project-name" className="block text-sm font-medium text-ink">
              Project name
            </label>
            <input
              id="project-name"
              type="text"
              placeholder="payment-service"
              autoFocus
              aria-invalid={Boolean(projectForm.formState.errors.name)}
              {...projectForm.register("name")}
              className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
            {projectForm.formState.errors.name && (
              <p role="alert" className="mt-1.5 text-xs text-danger">
                {projectForm.formState.errors.name.message}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="project-platform" className="block text-sm font-medium text-ink">
              Platform
            </label>
            <select
              id="project-platform"
              {...projectForm.register("platform")}
              className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            >
              {PLATFORMS.map((platform) => (
                <option key={platform.value} value={platform.value}>
                  {platform.label}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setCreateProjectOpen(false);
                projectForm.reset();
              }}
              className="rounded-md border border-border bg-surface px-3.5 py-2 text-sm font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createProjectMutation.isPending}
              className="rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {createProjectMutation.isPending ? "Creating..." : "Create project"}
            </button>
          </div>
        </form>
      </Modal>

      {/* Mint API Key Modal */}
      <Modal
        open={Boolean(mintTargetProject)}
        onClose={() => {
          setMintTargetProject(null);
          setModalError(null);
          keyForm.reset({ name: "", rate_limit_per_min: 120 });
        }}
        title="Mint API key"
        description={
          mintTargetProject
            ? `Generate a scoped op_live_* key for ${mintTargetProject.name}.`
            : undefined
        }
      >
        <form
          onSubmit={keyForm.handleSubmit((values) => {
            if (!mintTargetProject) return;
            mintKeyMutation.mutate({ projectId: mintTargetProject.id, values });
          })}
          className="space-y-4"
          noValidate
        >
          {modalError && (
            <ErrorBanner message={modalError.message} requestId={modalError.requestId} />
          )}

          <div>
            <label htmlFor="key-name" className="block text-sm font-medium text-ink">
              Key label
            </label>
            <input
              id="key-name"
              type="text"
              placeholder="production-worker"
              autoFocus
              aria-invalid={Boolean(keyForm.formState.errors.name)}
              {...keyForm.register("name")}
              className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
            {keyForm.formState.errors.name && (
              <p role="alert" className="mt-1.5 text-xs text-danger">
                {keyForm.formState.errors.name.message}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="key-rate-limit" className="block text-sm font-medium text-ink">
              Rate limit (requests / minute)
            </label>
            <input
              id="key-rate-limit"
              type="number"
              min={1}
              max={10000}
              aria-invalid={Boolean(keyForm.formState.errors.rate_limit_per_min)}
              {...keyForm.register("rate_limit_per_min")}
              className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink tabular-nums focus:border-accent focus:outline-none"
            />
            {keyForm.formState.errors.rate_limit_per_min && (
              <p role="alert" className="mt-1.5 text-xs text-danger">
                {keyForm.formState.errors.rate_limit_per_min.message}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setMintTargetProject(null);
                keyForm.reset({ name: "", rate_limit_per_min: 120 });
              }}
              className="rounded-md border border-border bg-surface px-3.5 py-2 text-sm font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={mintKeyMutation.isPending}
              className="rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white hover:bg-accent-hover disabled:opacity-60"
            >
              {mintKeyMutation.isPending ? "Generating..." : "Generate key"}
            </button>
          </div>
        </form>
      </Modal>

      {/* One-Time API Key Reveal Modal */}
      <Modal
        open={Boolean(revealedKey)}
        onClose={() => {
          setRevealedKey(null);
          setCopiedField(null);
        }}
        title="Save your new API key"
        description="This secret is shown once. OpsPilot stores only its SHA-256 hash and cannot recover it later."
        maxWidthClass="max-w-lg"
      >
        {revealedKey && (
          <div className="space-y-4">
            <div className="rounded-md border border-[#FDE68A] bg-warning-subtle px-3.5 py-2.5 text-xs text-warning leading-relaxed">
              Store this key in your secret manager now. Once you close this dialog, only
              the prefix <code className="font-mono font-medium">{revealedKey.key.key_prefix}</code>{" "}
              remains visible.
            </div>

            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-ink-secondary">
                  Plaintext key ({revealedKey.key.name})
                </span>
                <button
                  type="button"
                  onClick={() => handleCopy(revealedKey.key.raw_key, "key")}
                  className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-xs font-medium text-ink hover:bg-surface-subtle"
                >
                  {copiedField === "key" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-success" strokeWidth={2} />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Copy key
                    </>
                  )}
                </button>
              </div>
              <pre
                data-testid="revealed-raw-key"
                className="mt-1.5 overflow-x-auto rounded-md border border-border bg-surface-subtle px-3 py-2.5 font-mono text-xs text-ink select-all"
              >
                {revealedKey.key.raw_key}
              </pre>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-ink-secondary">
                  Python ingestion snippet
                </span>
                <button
                  type="button"
                  onClick={() =>
                    handleCopy(
                      buildPythonSnippet(revealedKey.key.raw_key, revealedKey.project.slug),
                      "snippet"
                    )
                  }
                  className="inline-flex items-center gap-1 rounded border border-border bg-surface px-2 py-1 text-xs font-medium text-ink hover:bg-surface-subtle"
                >
                  {copiedField === "snippet" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-success" strokeWidth={2} />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" strokeWidth={1.75} />
                      Copy snippet
                    </>
                  )}
                </button>
              </div>
              <pre className="mt-1.5 overflow-x-auto rounded-md border border-border bg-[#0F172A] p-3 font-mono text-xs text-[#E2E8F0] leading-relaxed">
                {buildPythonSnippet(revealedKey.key.raw_key, revealedKey.project.slug)}
              </pre>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => {
                  setRevealedKey(null);
                  setCopiedField(null);
                }}
                className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-hover"
              >
                I have saved this key
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Revoke API Key Confirmation Modal */}
      <Modal
        open={Boolean(revokeTarget)}
        onClose={() => {
          setRevokeTarget(null);
          setModalError(null);
        }}
        title="Revoke API key"
        description="Revoking a key immediately rejects any SDK or webhook still using it."
      >
        {revokeTarget && (
          <div className="space-y-4">
            {modalError && (
              <ErrorBanner message={modalError.message} requestId={modalError.requestId} />
            )}

            <div className="flex items-start gap-2.5 rounded-md border border-[#FECACA] bg-danger-subtle p-3 text-sm text-danger">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} />
              <p className="leading-snug">
                Revoke <span className="font-semibold">{revokeTarget.key.name}</span> (
                <code className="font-mono text-xs">{revokeTarget.key.key_prefix}…</code>) on{" "}
                <span className="font-semibold">{revokeTarget.project.name}</span>? This cannot
                be undone.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setRevokeTarget(null);
                  setModalError(null);
                }}
                className="rounded-md border border-border bg-surface px-3.5 py-2 text-sm font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={revokeKeyMutation.isPending}
                onClick={() =>
                  revokeKeyMutation.mutate({
                    projectId: revokeTarget.project.id,
                    keyId: revokeTarget.key.id,
                  })
                }
                className="rounded-md bg-danger px-3.5 py-2 text-sm font-medium text-white hover:bg-danger-hover disabled:opacity-60"
              >
                {revokeKeyMutation.isPending ? "Revoking..." : "Revoke key"}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
