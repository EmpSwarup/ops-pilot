"use client";

import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";

export default function IncidentsPlaceholderPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink">
          Incidents
        </h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Deduplicated error groups, stack traces, and AI root-cause triage.
        </p>
      </div>

      <section className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <div className="rounded-md border border-border bg-surface-subtle p-2.5 text-ink-secondary">
            <AlertTriangle className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-ink">
                Scheduled for Phase 2 &amp; Phase 3
              </h2>
              <span className="rounded border border-border bg-surface-subtle px-2 py-0.5 text-xs font-medium text-ink-secondary">
                Ingestion Engine Next
              </span>
            </div>
            <p className="mt-2 text-sm text-ink-secondary leading-relaxed">
              This view will display fingerprinted incidents from{" "}
              <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs text-ink">
                POST /api/v1/ingest/errors
              </code>{" "}
              and manual stack-trace analysis, complete with secret/PII redaction,
              status transitions, assignment, comments, and Gemini triage hypotheses.
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Link
                href="/projects"
                className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover"
              >
                Prepare projects &amp; API keys
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </Link>
              <Link
                href="/dashboard"
                className="rounded-md border border-border bg-surface px-3.5 py-2 text-sm font-medium text-ink-secondary hover:bg-surface-subtle hover:text-ink"
              >
                Back to overview
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
