"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  CheckCircle2,
  FileCode2,
  FolderPlus,
  Send,
  ShieldCheck,
} from "lucide-react";
import { ApiError, projectsApi, type IngestErrorResponse } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { ErrorBanner } from "@/components/ui";

const ENVIRONMENTS = ["production", "staging", "development"] as const;

const SAMPLE_TRACEBACK = `Traceback (most recent call last):
  File "/app/services/payments/checkout.py", line 142, in charge_customer
    conn = await engine.connect()
  File "/app/db/pool.py", line 87, in connect
    raise OperationalError(
sqlalchemy.exc.OperationalError: QueuePool limit of size 5 overflow 10 reached, connection timed out (target=postgresql://ops_writer:s3cr3t_db_pass@db.prod.internal:5432/payments, customer=billing.user@acme.io, auth=Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NSJ9.signature123)`;

const analyzeSchema = z.object({
  project_id: z.string().min(1, "Select a project"),
  environment: z.string().trim().min(1, "Environment is required").max(50),
  service_name: z.string().trim().min(1, "Service name is required").max(100),
  release: z.string().trim().max(100).optional(),
  error_type: z.string().trim().max(255).optional(),
  raw_log: z
    .string()
    .trim()
    .min(5, "Paste a stack trace or error log (at least 5 characters)")
    .max(50_000, "Input exceeds 50,000 character limit"),
});

type AnalyzeFormValues = z.infer<typeof analyzeSchema>;

export default function QuickAnalyzePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { activeOrg } = useAuth();
  const orgId = activeOrg?.id;

  const [submitError, setSubmitError] = useState<{ message: string; requestId?: string } | null>(
    null
  );
  const [ingestResult, setIngestResult] = useState<IngestErrorResponse | null>(null);

  const projectsQuery = useQuery({
    queryKey: ["projects", orgId],
    queryFn: () => projectsApi.list(orgId!),
    enabled: Boolean(orgId),
  });

  const projects = useMemo(() => projectsQuery.data ?? [], [projectsQuery.data]);

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    formState: { errors },
  } = useForm<AnalyzeFormValues>({
    resolver: zodResolver(analyzeSchema),
    defaultValues: {
      project_id: "",
      environment: "production",
      service_name: "",
      release: "",
      error_type: "",
      raw_log: "",
    },
  });

  const selectedProjectId = watch("project_id");
  const currentServiceName = watch("service_name");

  useEffect(() => {
    if (!selectedProjectId && projects.length > 0) {
      setValue("project_id", projects[0].id);
      if (!currentServiceName) {
        setValue("service_name", projects[0].slug);
      }
    }
  }, [projects, selectedProjectId, currentServiceName, setValue]);

  const analyzeMutation = useMutation({
    mutationFn: (values: AnalyzeFormValues) =>
      projectsApi.analyzeRaw(orgId!, values.project_id, {
        raw_log: values.raw_log,
        stack_trace: values.raw_log,
        service_name: values.service_name,
        environment: values.environment,
        ...(values.release ? { release: values.release } : {}),
        ...(values.error_type ? { error_type: values.error_type } : {}),
      }),
    onSuccess: (result) => {
      setSubmitError(null);
      setIngestResult(result);
      void queryClient.invalidateQueries({ queryKey: ["incidents", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["overview-metrics", orgId] });
      void queryClient.invalidateQueries({ queryKey: ["incident-facets", orgId] });
      router.push(`/incidents/${result.incident_id}`);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setSubmitError({ message: err.message, requestId: err.requestId });
      } else {
        setSubmitError({ message: "Unable to ingest log right now. Verify the API is reachable." });
      }
    },
  });

  const handleLoadSample = () => {
    setValue("environment", "production", { shouldValidate: true });
    setValue("service_name", "payment-service", { shouldValidate: true });
    setValue("release", "v1.4.2");
    setValue("error_type", "OperationalError");
    setValue("raw_log", SAMPLE_TRACEBACK, { shouldValidate: true });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink">
            Quick Analyze
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Paste a raw stack trace or error log to test secret redaction, fingerprinting, and
            incident creation without wiring an external SDK.
          </p>
        </div>

        <button
          type="button"
          onClick={handleLoadSample}
          className="inline-flex items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-3.5 py-2 text-xs font-medium text-ink transition-colors duration-150 hover:border-border-strong hover:bg-surface-subtle"
        >
          <FileCode2 className="h-4 w-4 text-accent" strokeWidth={1.75} />
          Load sample traceback
        </button>
      </div>

      {projectsQuery.error instanceof ApiError && (
        <ErrorBanner
          message={projectsQuery.error.message}
          requestId={projectsQuery.error.requestId}
        />
      )}

      {projectsQuery.isLoading ? (
        <div className="h-72 w-full animate-pulse rounded-lg bg-border/40" />
      ) : projects.length === 0 ? (
        <section className="rounded-lg border border-border bg-surface px-6 py-12 text-center">
          <FolderPlus
            className="mx-auto h-7 w-7 text-ink-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold text-ink">
            Create a project first
          </h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-ink-secondary">
            Quick Analyze scopes ingested stack traces to a project inside{" "}
            <span className="font-medium text-ink">{activeOrg?.name}</span>.
          </p>
          <Link
            href="/projects"
            className="mt-5 inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white hover:bg-accent-hover"
          >
            Go to Projects &amp; Keys
          </Link>
        </section>
      ) : (
        <form
          onSubmit={handleSubmit((values) => analyzeMutation.mutate(values))}
          className="rounded-lg border border-border bg-surface p-5 sm:p-6 space-y-5"
          noValidate
        >
          {submitError && (
            <ErrorBanner message={submitError.message} requestId={submitError.requestId} />
          )}

          {ingestResult && (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-md border border-[#A7F3D0] bg-success-subtle px-3.5 py-2.5 text-sm text-success"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
              <p>
                Ingested into incident —{" "}
                <strong className="font-semibold tabular-nums">
                  {ingestResult.redactions_applied}
                </strong>{" "}
                {ingestResult.redactions_applied === 1 ? "secret/PII value" : "secrets/PII values"}{" "}
                scrubbed before storage. Opening incident...
              </p>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label htmlFor="analyze-project" className="block text-xs font-medium text-ink">
                Project
              </label>
              <select
                id="analyze-project"
                aria-invalid={Boolean(errors.project_id)}
                {...register("project_id", {
                  onChange: (event) => {
                    const proj = projects.find((p) => p.id === event.target.value);
                    if (proj) setValue("service_name", proj.slug);
                  },
                })}
                className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name} ({project.platform})
                  </option>
                ))}
              </select>
              {errors.project_id && (
                <p role="alert" className="mt-1 text-xs text-danger">
                  {errors.project_id.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="analyze-env" className="block text-xs font-medium text-ink">
                Environment
              </label>
              <select
                id="analyze-env"
                aria-invalid={Boolean(errors.environment)}
                {...register("environment")}
                className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              >
                {ENVIRONMENTS.map((env) => (
                  <option key={env} value={env}>
                    {env}
                  </option>
                ))}
              </select>
              {errors.environment && (
                <p role="alert" className="mt-1 text-xs text-danger">
                  {errors.environment.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="analyze-service" className="block text-xs font-medium text-ink">
                Service name
              </label>
              <input
                id="analyze-service"
                type="text"
                placeholder="payment-service"
                aria-invalid={Boolean(errors.service_name)}
                {...register("service_name")}
                className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
              {errors.service_name && (
                <p role="alert" className="mt-1 text-xs text-danger">
                  {errors.service_name.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="analyze-release" className="block text-xs font-medium text-ink">
                Release <span className="font-normal text-ink-muted">(optional)</span>
              </label>
              <input
                id="analyze-release"
                type="text"
                placeholder="v1.4.2"
                {...register("release")}
                className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label htmlFor="analyze-raw-log" className="block text-xs font-medium text-ink">
                Stack trace or raw log
              </label>
              <span className="inline-flex items-center gap-1 text-xs text-ink-muted">
                <ShieldCheck className="h-3.5 w-3.5 text-success" strokeWidth={1.75} />
                Tokens, DB URLs, API keys, and emails are scrubbed server-side before storage.
              </span>
            </div>
            <textarea
              id="analyze-raw-log"
              rows={12}
              spellCheck={false}
              placeholder="Paste a Python traceback, Node.js error stack, or raw server log line..."
              aria-invalid={Boolean(errors.raw_log)}
              {...register("raw_log")}
              className="mt-1.5 block w-full rounded-md border border-border bg-[#0F172A] p-3.5 font-mono text-xs leading-relaxed text-[#E2E8F0] placeholder:text-[#94A3B8] focus:border-accent focus:outline-none"
            />
            {errors.raw_log && (
              <p role="alert" className="mt-1.5 text-xs text-danger">
                {errors.raw_log.message}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-xs text-ink-muted">
              Runs through{" "}
              <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-ink-secondary">
                POST /api/v1/orgs/&#123;org_id&#125;/projects/&#123;project_id&#125;/analyze-raw
              </code>
            </p>
            <button
              type="submit"
              disabled={analyzeMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
            >
              <Send className="h-4 w-4" strokeWidth={1.75} />
              {analyzeMutation.isPending ? "Ingesting & redacting..." : "Analyze & create incident"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
