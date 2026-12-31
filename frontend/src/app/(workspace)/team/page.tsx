"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Lock, Trash2, UserPlus } from "lucide-react";
import { ApiError, orgsApi, type OrgRole } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { ErrorBanner, RoleBadge, formatShortDate } from "@/components/ui";

const addMemberSchema = z.object({
  email: z.string().trim().email("Enter a valid member email address"),
  role: z.enum(["owner", "admin", "member"]),
});

type AddMemberValues = z.infer<typeof addMemberSchema>;

const ROLE_OPTIONS: OrgRole[] = ["member", "admin", "owner"];

export default function TeamPage() {
  const queryClient = useQueryClient();
  const { activeOrg, user, canManage } = useAuth();
  const orgId = activeOrg?.id;
  const [actionError, setActionError] = useState<{ message: string; requestId?: string } | null>(
    null
  );

  const membersQuery = useQuery({
    queryKey: ["members", orgId],
    queryFn: () => orgsApi.listMembers(orgId!),
    enabled: Boolean(orgId),
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<AddMemberValues>({
    resolver: zodResolver(addMemberSchema),
    defaultValues: { email: "", role: "member" },
  });

  const addMemberMutation = useMutation({
    mutationFn: (values: AddMemberValues) => orgsApi.addMember(orgId!, values),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["members", orgId] });
      reset({ email: "", role: "member" });
      setActionError(null);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setActionError({ message: err.message, requestId: err.requestId });
      } else {
        setActionError({ message: "Unable to add member." });
      }
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: OrgRole }) =>
      orgsApi.updateMemberRole(orgId!, memberId, { role }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["members", orgId] });
      setActionError(null);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setActionError({ message: err.message, requestId: err.requestId });
      } else {
        setActionError({ message: "Unable to update member role." });
      }
    },
  });

  const removeMemberMutation = useMutation({
    mutationFn: (memberId: string) => orgsApi.removeMember(orgId!, memberId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["members", orgId] });
      setActionError(null);
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setActionError({ message: err.message, requestId: err.requestId });
      } else {
        setActionError({ message: "Unable to remove member." });
      }
    },
  });

  const members = membersQuery.data ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-[-0.02em] text-ink">
            Team &amp; RBAC
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Manage who can access projects, mint API keys, and triage incidents in{" "}
            <span className="font-medium text-ink">{activeOrg?.name}</span>.
          </p>
        </div>

        {!canManage && (
          <div className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface px-3 py-1.5 text-xs text-ink-secondary">
            <Lock className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.75} />
            Read-only access (member role)
          </div>
        )}
      </div>

      {actionError && (
        <ErrorBanner message={actionError.message} requestId={actionError.requestId} />
      )}

      {membersQuery.error instanceof ApiError && (
        <ErrorBanner
          message={membersQuery.error.message}
          requestId={membersQuery.error.requestId}
        />
      )}

      {/* Inline Add Member Form (Owners & Admins only) */}
      {canManage && (
        <section className="rounded-lg border border-border bg-surface p-5">
          <h2 className="text-sm font-semibold text-ink">Add existing user to organization</h2>
          <p className="mt-0.5 text-xs text-ink-secondary">
            Enter a registered OpsPilot email address and assign an RBAC role.
          </p>

          <form
            onSubmit={handleSubmit((values) => addMemberMutation.mutate(values))}
            className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start"
            noValidate
          >
            <div className="flex-1">
              <label htmlFor="member-email" className="sr-only">
                Member email
              </label>
              <input
                id="member-email"
                type="email"
                placeholder="teammate@company.com"
                aria-invalid={Boolean(errors.email)}
                {...register("email")}
                className="block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
              {errors.email && (
                <p role="alert" className="mt-1.5 text-xs text-danger">
                  {errors.email.message}
                </p>
              )}
            </div>

            <div className="sm:w-36">
              <label htmlFor="member-role" className="sr-only">
                Role
              </label>
              <select
                id="member-role"
                {...register("role")}
                className="block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm capitalize text-ink focus:border-accent focus:outline-none"
              >
                {ROLE_OPTIONS.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={addMemberMutation.isPending}
              className="inline-flex items-center justify-center gap-1.5 rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
            >
              <UserPlus className="h-4 w-4" strokeWidth={1.75} />
              {addMemberMutation.isPending ? "Adding..." : "Add member"}
            </button>
          </form>
        </section>
      )}

      {/* Members Table */}
      <section className="overflow-hidden rounded-lg border border-border bg-surface">
        <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold text-ink">
            Members{" "}
            <span className="ml-1 font-normal text-ink-muted tabular-nums">
              ({members.length})
            </span>
          </h2>
          <p className="hidden text-xs text-ink-muted sm:block">
            Owners and admins manage projects, keys, and roles.
          </p>
        </div>

        {membersQuery.isLoading ? (
          <div className="space-y-2 p-5">
            {Array.from({ length: 3 }).map((_, idx) => (
              <div key={idx} className="h-11 w-full animate-pulse rounded bg-border/40" />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-subtle/60 text-xs text-ink-muted">
                  <th className="px-5 py-2.5 font-medium">User</th>
                  <th className="px-5 py-2.5 font-medium">Role</th>
                  <th className="px-5 py-2.5 font-medium">Joined</th>
                  {canManage && <th className="px-5 py-2.5 text-right font-medium">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {members.map((member) => {
                  const isCurrentUser = member.user_id === user?.id;
                  return (
                    <tr key={member.id} className="hover:bg-surface-subtle/40">
                      <td className="px-5 py-3">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-ink">{member.full_name}</span>
                          {isCurrentUser && (
                            <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[11px] font-medium text-ink-muted">
                              You
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-ink-muted">{member.email}</p>
                      </td>

                      <td className="px-5 py-3">
                        {canManage ? (
                          <select
                            aria-label={`Role for ${member.full_name}`}
                            value={member.role}
                            disabled={updateRoleMutation.isPending}
                            onChange={(event) =>
                              updateRoleMutation.mutate({
                                memberId: member.id,
                                role: event.target.value as OrgRole,
                              })
                            }
                            className="rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium capitalize text-ink focus:border-accent focus:outline-none disabled:opacity-60"
                          >
                            {ROLE_OPTIONS.map((role) => (
                              <option key={role} value={role}>
                                {role}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <RoleBadge role={member.role} />
                        )}
                      </td>

                      <td className="px-5 py-3 text-xs text-ink-secondary tabular-nums">
                        {formatShortDate(member.created_at)}
                      </td>

                      {canManage && (
                        <td className="px-5 py-3 text-right">
                          <button
                            type="button"
                            disabled={removeMemberMutation.isPending}
                            onClick={() => removeMemberMutation.mutate(member.id)}
                            aria-label={`Remove ${member.full_name}`}
                            className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-danger transition-colors duration-150 hover:bg-danger-subtle disabled:opacity-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                            Remove
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
