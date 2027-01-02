"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  Activity,
  AlertTriangle,
  Building2,
  Check,
  ChevronsUpDown,
  FolderKey,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Terminal,
  Users,
  X,
} from "lucide-react";
import { ApiError, orgsApi } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { BrandMark, ErrorBanner, Modal, RoleBadge } from "./ui";

const createOrgSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Organization name must be at least 2 characters")
    .max(80, "Organization name must be 80 characters or fewer"),
});

type CreateOrgFormValues = z.infer<typeof createOrgSchema>;

const NAV_ITEMS: Array<{
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  tag?: string;
}> = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/incidents", label: "Incidents", icon: AlertTriangle },
  { href: "/analyze", label: "Quick Analyze", icon: Terminal },
  { href: "/projects", label: "Projects & Keys", icon: FolderKey },
  { href: "/team", label: "Team & RBAC", icon: Users },
  { href: "/metrics", label: "Metrics", icon: Activity, tag: "Phase 4" },
];

export function WorkspaceShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const {
    user,
    organizations,
    activeOrg,
    isLoading,
    isAuthenticated,
    setActiveOrgId,
    logout,
    addOrganization,
  } = useAuth();

  const [orgMenuOpen, setOrgMenuOpen] = useState(false);
  const [newOrgOpen, setNewOrgOpen] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [orgError, setOrgError] = useState<{ message: string; requestId?: string } | null>(null);
  const orgMenuRef = useRef<HTMLDivElement | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CreateOrgFormValues>({
    resolver: zodResolver(createOrgSchema),
    defaultValues: { name: "" },
  });

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      router.replace("/login");
    }
  }, [isLoading, isAuthenticated, router]);

  useEffect(() => {
    if (!orgMenuOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (orgMenuRef.current && !orgMenuRef.current.contains(event.target as Node)) {
        setOrgMenuOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOrgMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [orgMenuOpen]);

  const handleCreateOrg = async (values: CreateOrgFormValues) => {
    setOrgError(null);
    try {
      const created = await orgsApi.create({ name: values.name });
      addOrganization(created);
      reset();
      setNewOrgOpen(false);
    } catch (err) {
      if (err instanceof ApiError) {
        setOrgError({ message: err.message, requestId: err.requestId });
      } else {
        setOrgError({ message: "Unable to create organization. Try again." });
      }
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await logout();
      router.replace("/login");
    } finally {
      setSigningOut(false);
    }
  };

  if (isLoading || !isAuthenticated) {
    return (
      <div className="flex min-h-screen bg-canvas">
        <div className="hidden w-64 shrink-0 border-r border-border bg-sidebar p-4 md:block">
          <div className="h-6 w-28 animate-pulse rounded bg-border/70" />
          <div className="mt-5 h-10 w-full animate-pulse rounded-md bg-border/60" />
          <div className="mt-6 space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-8 w-full animate-pulse rounded-md bg-border/50" />
            ))}
          </div>
        </div>
        <main className="flex-1 p-6 md:p-8">
          <div className="h-7 w-48 animate-pulse rounded bg-border/70" />
          <div className="mt-6 h-40 w-full max-w-4xl animate-pulse rounded-lg bg-border/40" />
        </main>
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between border-b border-border px-4">
        <Link href="/dashboard" className="rounded-md py-1">
          <BrandMark />
        </Link>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation menu"
          className="rounded-md p-1 text-ink-muted hover:bg-surface hover:text-ink md:hidden"
        >
          <X className="h-4 w-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Organization Switcher */}
      <div className="border-b border-border p-3" ref={orgMenuRef}>
        <div className="relative">
          <button
            type="button"
            onClick={() => setOrgMenuOpen((prev) => !prev)}
            aria-haspopup="listbox"
            aria-expanded={orgMenuOpen}
            className="flex w-full items-center justify-between gap-2 rounded-md border border-border bg-surface px-2.5 py-2 text-left text-sm transition-colors duration-150 hover:border-border-strong"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Building2 className="h-4 w-4 shrink-0 text-ink-muted" strokeWidth={1.75} />
              <span className="truncate font-medium text-ink">
                {activeOrg?.name ?? "Select organization"}
              </span>
            </span>
            <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-ink-muted" strokeWidth={1.75} />
          </button>

          {orgMenuOpen && (
            <div
              role="listbox"
              aria-label="Organizations"
              className="absolute left-0 right-0 z-30 mt-1.5 rounded-md border border-border bg-surface py-1 shadow-[0_10px_24px_-4px_rgba(15,23,42,0.14)]"
            >
              <div className="max-h-56 overflow-y-auto">
                {organizations.map((org) => {
                  const selected = org.id === activeOrg?.id;
                  return (
                    <button
                      key={org.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setActiveOrgId(org.id);
                        setOrgMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm transition-colors duration-150 ${
                        selected
                          ? "bg-accent-subtle text-accent font-medium"
                          : "text-ink hover:bg-surface-subtle"
                      }`}
                    >
                      <span className="truncate">{org.name}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <span className="text-xs capitalize text-ink-muted">{org.role}</span>
                        {selected && <Check className="h-3.5 w-3.5 text-accent" strokeWidth={2} />}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-1 border-t border-border pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setOrgMenuOpen(false);
                    setOrgError(null);
                    setNewOrgOpen(true);
                  }}
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-accent transition-colors duration-150 hover:bg-surface-subtle"
                >
                  <Plus className="h-4 w-4" strokeWidth={1.75} />
                  New organization
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Navigation */}
      <nav aria-label="Workspace navigation" className="flex-1 space-y-0.5 p-3">
        {NAV_ITEMS.map(({ href, label, icon: Icon, tag }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          return (
            <Link
              key={href}
              href={href}
              onClick={() => setMobileNavOpen(false)}
              aria-current={active ? "page" : undefined}
              className={`flex items-center justify-between rounded-md px-2.5 py-2 text-sm transition-colors duration-150 ${
                active
                  ? "bg-surface font-medium text-ink shadow-[0_1px_2px_rgba(15,23,42,0.06)] ring-1 ring-border"
                  : "text-ink-secondary hover:bg-surface/70 hover:text-ink"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 ${active ? "text-accent" : "text-ink-muted"}`}
                  strokeWidth={1.75}
                />
                <span>{label}</span>
              </span>
              {tag && (
                <span className="rounded bg-border/60 px-1.5 py-0.5 text-[11px] font-medium text-ink-muted">
                  {tag}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* User Account Footer */}
      <div className="border-t border-border p-3">
        <div className="rounded-md bg-surface/80 px-2.5 py-2 ring-1 ring-border/80">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-sm font-medium text-ink">{user?.full_name}</p>
            {activeOrg && <RoleBadge role={activeOrg.role} />}
          </div>
          <p className="mt-0.5 truncate text-xs text-ink-muted">{user?.email}</p>
          <button
            type="button"
            onClick={handleSignOut}
            disabled={signingOut}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-md border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition-colors duration-150 hover:border-border-strong hover:bg-surface-subtle hover:text-ink disabled:opacity-50"
          >
            <LogOut className="h-3.5 w-3.5" strokeWidth={1.75} />
            {signingOut ? "Signing out..." : "Sign out"}
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-canvas">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-border bg-sidebar md:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 flex bg-[#0F172A]/40 md:hidden"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setMobileNavOpen(false);
          }}
        >
          <aside className="h-full w-68 border-r border-border bg-sidebar">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 items-center justify-between border-b border-border bg-surface px-4 md:hidden">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open navigation menu"
            className="rounded-md border border-border p-1.5 text-ink-secondary hover:bg-surface-subtle"
          >
            <Menu className="h-4 w-4" strokeWidth={1.75} />
          </button>
          <BrandMark />
          <div className="w-8" />
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {children}
        </main>
      </div>

      {/* Create Organization Dialog */}
      <Modal
        open={newOrgOpen}
        onClose={() => {
          setNewOrgOpen(false);
          setOrgError(null);
          reset();
        }}
        title="Create organization"
        description="Organizations isolate projects, API keys, incidents, and team permissions."
      >
        <form onSubmit={handleSubmit(handleCreateOrg)} className="space-y-4" noValidate>
          {orgError && (
            <ErrorBanner message={orgError.message} requestId={orgError.requestId} />
          )}
          <div>
            <label
              htmlFor="new-org-name"
              className="block text-sm font-medium text-ink"
            >
              Organization name
            </label>
            <input
              id="new-org-name"
              type="text"
              placeholder="Acme Platform"
              autoFocus
              aria-invalid={Boolean(errors.name)}
              {...register("name")}
              className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
            />
            {errors.name && (
              <p role="alert" className="mt-1.5 text-xs text-danger">
                {errors.name.message}
              </p>
            )}
          </div>
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setNewOrgOpen(false);
                reset();
              }}
              className="rounded-md border border-border bg-surface px-3.5 py-2 text-sm font-medium text-ink-secondary transition-colors duration-150 hover:bg-surface-subtle hover:text-ink"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-md bg-accent px-3.5 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
            >
              {isSubmitting ? "Creating..." : "Create organization"}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
