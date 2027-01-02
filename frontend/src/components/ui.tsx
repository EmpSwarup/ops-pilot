"use client";

import { useEffect, useId, type ReactNode } from "react";
import { AlertCircle, X } from "lucide-react";
import type { IncidentStatus, OrgRole, Severity, TriageStatus } from "@/lib/api";

export function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 select-none">
      <svg
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect x="2" y="2" width="20" height="20" rx="5" fill="#0F172A" />
        <path
          d="M7.5 14.5L10.5 10L13.25 13L16.5 8.5"
          stroke="#FFFFFF"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="16.5" cy="8.5" r="1.5" fill="#60A5FA" />
      </svg>
      {!compact && (
        <span className="text-[15px] font-semibold tracking-[-0.02em] text-ink">
          OpsPilot
        </span>
      )}
    </span>
  );
}

export function RoleBadge({ role }: { role: OrgRole }) {
  const styles: Record<OrgRole, string> = {
    owner: "bg-accent-subtle text-accent border-[#C7D8FE]",
    admin: "bg-warning-subtle text-warning border-[#FDE68A]",
    member: "bg-surface-subtle text-ink-secondary border-border",
  };

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium capitalize ${styles[role]}`}
    >
      {role}
    </span>
  );
}

export function ErrorBanner({
  message,
  requestId,
  className = "",
}: {
  message: string;
  requestId?: string;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={`flex items-start gap-2.5 rounded-md border border-[#FECACA] bg-danger-subtle px-3.5 py-2.5 text-sm text-danger ${className}`}
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="leading-snug">{message}</p>
        {requestId && (
          <p className="mt-1 font-mono text-xs text-danger/80">
            Request ID: {requestId}
          </p>
        )}
      </div>
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  maxWidthClass = "max-w-md",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  maxWidthClass?: string;
}) {
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/40 p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={`w-full ${maxWidthClass} rounded-lg border border-border bg-surface shadow-[0_16px_40px_-8px_rgba(15,23,42,0.18),0_4px_12px_-2px_rgba(15,23,42,0.08)]`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="text-base font-semibold tracking-[-0.015em] text-ink"
            >
              {title}
            </h2>
            {description && (
              <p
                id={descriptionId}
                className="mt-1 text-sm text-ink-secondary leading-snug"
              >
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="rounded-md p-1 text-ink-muted transition-colors duration-150 hover:bg-surface-subtle hover:text-ink"
          >
            <X className="h-4 w-4" strokeWidth={1.75} />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d ago`;
  return formatShortDate(iso);
}

export function formatDurationMinutes(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined) return "—";
  if (minutes < 1) return "<1m";
  if (minutes < 60) return `${Math.round(minutes)}m`;
  const hours = Math.floor(minutes / 60);
  const remMin = Math.round(minutes % 60);
  if (hours < 24) return remMin > 0 ? `${hours}h ${remMin}m` : `${hours}h`;
  const days = Math.floor(hours / 24);
  const remHr = hours % 24;
  return remHr > 0 ? `${days}d ${remHr}h` : `${days}d`;
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const styles: Record<Severity, { pill: string; dot: string }> = {
    critical: {
      pill: "bg-danger-subtle text-danger border-[#FECACA]",
      dot: "bg-danger",
    },
    high: {
      pill: "bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]",
      dot: "bg-[#EA580C]",
    },
    medium: {
      pill: "bg-warning-subtle text-warning border-[#FDE68A]",
      dot: "bg-[#D97706]",
    },
    low: {
      pill: "bg-surface-subtle text-ink-secondary border-border",
      dot: "bg-ink-muted",
    },
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium capitalize ${styles[severity].pill}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${styles[severity].dot}`} aria-hidden="true" />
      {severity}
    </span>
  );
}

export function IncidentStatusBadge({ status }: { status: IncidentStatus }) {
  const styles: Record<IncidentStatus, string> = {
    open: "bg-danger-subtle text-danger border-[#FECACA]",
    investigating: "bg-accent-subtle text-accent border-[#C7D8FE]",
    resolved: "bg-success-subtle text-success border-[#A7F3D0]",
  };

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium capitalize ${styles[status]}`}
    >
      {status}
    </span>
  );
}

export function TriageStatusBadge({ status }: { status: TriageStatus }) {
  const labels: Record<TriageStatus, string> = {
    pending: "AI pending",
    analyzing: "AI analyzing",
    completed: "AI triaged",
    failed: "AI failed",
  };
  const styles: Record<TriageStatus, string> = {
    pending: "bg-surface-subtle text-ink-muted border-border",
    analyzing: "bg-accent-subtle text-accent border-[#C7D8FE]",
    completed: "bg-success-subtle text-success border-[#A7F3D0]",
    failed: "bg-warning-subtle text-warning border-[#FDE68A]",
  };

  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${styles[status]}`}
    >
      {labels[status]}
    </span>
  );
}
