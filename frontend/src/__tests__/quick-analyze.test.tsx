import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import QuickAnalyzePage from "@/app/(workspace)/analyze/page";
import type { IngestErrorResponse, Project } from "@/lib/api";

const mockPush = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "dev@acme.dev", full_name: "Jordan Lee" },
    activeOrg: { id: "org-1", name: "Acme Corp", slug: "acme-corp", role: "owner" },
    canManage: true,
    isOwner: true,
  }),
}));

const mockListProjects = vi.fn<() => Promise<Project[]>>();
const mockAnalyzeRaw = vi.fn<() => Promise<IngestErrorResponse>>();

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    projectsApi: {
      list: () => mockListProjects(),
      analyzeRaw: (...args: unknown[]) => mockAnalyzeRaw(...(args as [])),
    },
  };
});

function renderWithQuery(ui: ReactNode, client?: QueryClient) {
  const queryClient =
    client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return {
    queryClient,
    ...render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>),
  };
}

describe("Quick Analyze page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListProjects.mockResolvedValue([
      {
        id: "proj-1",
        organization_id: "org-1",
        name: "Payments API",
        slug: "payment-service",
        platform: "python",
        created_at: "2027-01-01T00:00:00Z",
      },
    ]);
  });

  it("validates empty input, loads sample traceback, submits analyzeRaw, and redirects", async () => {
    const user = userEvent.setup();
    mockAnalyzeRaw.mockResolvedValueOnce({
      event_id: "ev-99",
      incident_id: "inc-77",
      is_new_incident: true,
      triage_status: "pending",
      redactions_applied: 3,
    });

    const { queryClient } = renderWithQuery(<QuickAnalyzePage />);
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    expect(await screen.findByLabelText(/stack trace or raw log/i)).toBeInTheDocument();

    // Empty submit blocked by Zod
    await user.click(screen.getByRole("button", { name: /analyze & create incident/i }));
    expect(
      await screen.findByText(/paste a stack trace or error log/i)
    ).toBeInTheDocument();
    expect(mockAnalyzeRaw).not.toHaveBeenCalled();

    // 1-click Load Sample Traceback populates realistic traceback
    await user.click(screen.getByRole("button", { name: /load sample traceback/i }));
    expect(
      (screen.getByLabelText(/stack trace or raw log/i) as HTMLTextAreaElement).value
    ).toContain("QueuePool limit of size 5");

    await user.click(screen.getByRole("button", { name: /analyze & create incident/i }));

    await waitFor(() => {
      expect(mockAnalyzeRaw).toHaveBeenCalledWith(
        "org-1",
        "proj-1",
        expect.objectContaining({
          service_name: "payment-service",
          environment: "production",
          release: "v1.4.2",
        })
      );
    });

    expect(await screen.findByText(/3/i)).toBeInTheDocument();
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["incidents", "org-1"] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ["overview-metrics", "org-1"] });
    expect(mockPush).toHaveBeenCalledWith("/incidents/inc-77");
  });
});
