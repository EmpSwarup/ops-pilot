"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { BrandMark, ErrorBanner } from "@/components/ui";

const registerSchema = z.object({
  full_name: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters")
    .max(100, "Full name must be 100 characters or fewer"),
  email: z.string().trim().email("Enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be 128 characters or fewer"),
  organization_name: z
    .string()
    .trim()
    .max(80, "Organization name must be 80 characters or fewer")
    .optional(),
});

type RegisterFormValues = z.infer<typeof registerSchema>;

export default function RegisterPage() {
  const router = useRouter();
  const { register: registerAccount, isAuthenticated, isLoading } = useAuth();
  const [serverError, setServerError] = useState<{ message: string; requestId?: string } | null>(
    null
  );

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFormValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      full_name: "",
      email: "",
      password: "",
      organization_name: "",
    },
  });

  useEffect(() => {
    if (!isLoading && isAuthenticated) {
      router.replace("/dashboard");
    }
  }, [isLoading, isAuthenticated, router]);

  const onSubmit = async (values: RegisterFormValues) => {
    setServerError(null);
    try {
      await registerAccount({
        full_name: values.full_name,
        email: values.email,
        password: values.password,
        ...(values.organization_name ? { organization_name: values.organization_name } : {}),
      });
      router.replace("/dashboard");
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError({ message: err.message, requestId: err.requestId });
      } else {
        setServerError({
          message: "Unable to create your account right now. Verify the API is reachable.",
        });
      }
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-center bg-canvas px-4 py-12">
      <div className="mx-auto w-full max-w-[420px]">
        <div className="mb-6 flex justify-center">
          <BrandMark />
        </div>

        <div className="rounded-lg border border-border bg-surface p-6 shadow-[0_6px_20px_-6px_rgba(15,23,42,0.08)]">
          <h1 className="text-xl font-semibold tracking-[-0.02em] text-ink">
            Create your OpsPilot workspace
          </h1>
          <p className="mt-1 text-sm text-ink-secondary">
            Starts with an isolated organization where you are the owner.
          </p>

          <form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4" noValidate>
            {serverError && (
              <ErrorBanner message={serverError.message} requestId={serverError.requestId} />
            )}

            <div>
              <label htmlFor="register-name" className="block text-sm font-medium text-ink">
                Full name
              </label>
              <input
                id="register-name"
                type="text"
                autoComplete="name"
                placeholder="Alex Rivera"
                aria-invalid={Boolean(errors.full_name)}
                {...register("full_name")}
                className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
              {errors.full_name && (
                <p role="alert" className="mt-1.5 text-xs text-danger">
                  {errors.full_name.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="register-email" className="block text-sm font-medium text-ink">
                Work email
              </label>
              <input
                id="register-email"
                type="email"
                autoComplete="email"
                placeholder="alex@company.com"
                aria-invalid={Boolean(errors.email)}
                {...register("email")}
                className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
              {errors.email && (
                <p role="alert" className="mt-1.5 text-xs text-danger">
                  {errors.email.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="register-password" className="block text-sm font-medium text-ink">
                Password
              </label>
              <input
                id="register-password"
                type="password"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                aria-invalid={Boolean(errors.password)}
                {...register("password")}
                className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
              {errors.password && (
                <p role="alert" className="mt-1.5 text-xs text-danger">
                  {errors.password.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="register-org" className="block text-sm font-medium text-ink">
                Organization name{" "}
                <span className="font-normal text-ink-muted">(optional)</span>
              </label>
              <input
                id="register-org"
                type="text"
                placeholder="Acme Engineering"
                aria-invalid={Boolean(errors.organization_name)}
                {...register("organization_name")}
                className="mt-1.5 block w-full rounded-md border border-border bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus:border-accent focus:outline-none"
              />
              {errors.organization_name && (
                <p role="alert" className="mt-1.5 text-xs text-danger">
                  {errors.organization_name.message}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-md bg-accent px-4 py-2 text-sm font-medium text-white transition-colors duration-150 hover:bg-accent-hover disabled:opacity-60"
            >
              {isSubmitting ? "Creating account..." : "Create account"}
            </button>
          </form>
        </div>

        <p className="mt-5 text-center text-sm text-ink-secondary">
          Already have an account?{" "}
          <Link href="/login" className="font-medium text-accent hover:underline">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
