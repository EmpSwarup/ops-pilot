"use client";

import Link from "next/link";
import { Activity, ArrowRight } from "lucide-react";

export default function MetricsPlaceholderPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink">
          Metrics &amp; AI observability
        </h1>
        <p className="mt-1 text-sm text-ink-secondary">
          Error volume, resolution times, and Gemini token/latency telemetry.
        </p>
      </div>

      <section className="rounded-lg border border-border bg-surface p-6 sm:p-8">
        <div className="flex items-start gap-4">
          <div className="rounded-md border border-border bg-surface-subtle p-2.5 text-ink-secondary">
            <Activity className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
          </div>
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-ink">
                Scheduled for Phase 4
              </h2>
              <span className="rounded border border-border bg-surface-subtle px-2 py-0.5 text-xs font-medium text-ink-secondary">
                AI Telemetry
              </span>
            </div>
            <p className="mt-2 text-sm text-ink-secondary leading-relaxed">
              Once async AI triage and usage logging are wired, this view will track
              p50/p95 Gemini analysis latency, daily token consumption against your
              free-tier quota, rate-limit fallback counts, and error volume trends
              from{" "}
              <code className="rounded bg-surface-subtle px-1.5 py-0.5 font-mono text-xs text-ink">
                /api/v1/orgs/&#123;org_id&#125;/metrics/ai
              </code>
              .
            </p>
            <div className="mt-5">
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-3.5 py-2 text-sm font-medium text-ink transition-colors duration-150 hover:border-border-strong hover:bg-surface-subtle"
              >
                Return to overview
                <ArrowRight className="h-4 w-4" strokeWidth={1.75} />
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
