import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPage from "@/app/(workspace)/dashboard/page";
import type {
  IncidentSummary,
  OverviewMetricsResponse,
  PaginatedResponse,
  Project,
} from "@/lib/api";

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "dev@acme.dev", full_name: "Jordan Lee" },
    activeOrg: { id: "org-1", name: "Acme Corp", slug: "acme-corp", role: "owner" },
    canManage: true,
    isOwner: true,
  }),
}));

const mockListProjects = vi.fn<() => Promise<Project[]>>();
const mockGetOverview =
  vi.fn<(orgId: string, params?: Record<string, unknown>) => Promise<OverviewMetricsResponse>>();
const mockListIncidents = vi.fn<() => Promise<PaginatedResponse<IncidentSummary>>>();

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    projectsApi: {
      list: () => mockListProjects(),
    },
    metricsApi: {
      getOverview: (orgId: string, params?: Record<string, unknown>) =>
        mockGetOverview(orgId, params),
    },
    incidentsApi: {
      list: () => mockListIncidents(),
    },
  };
});

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("Monitoring Dashboard page", () => {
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

  it("renders overview KPIs, severity counts, recent incidents, and range toggle", async () => {
    const user = userEvent.setup();
    mockGetOverview.mockResolvedValue({
      range: "24h",
      total_events: 42,
      open_incidents: 5,
      investigating_incidents: 2,
      resolved_incidents: 8,
      mttr_minutes: 34.5,
      by_severity: { critical: 1, high: 2, medium: 3, low: 1 },
      error_volume: [
        { bucket: "2027-01-02T08:00:00Z", count: 18 },
        { bucket: "2027-01-02T09:00:00Z", count: 24 },
      ],
      available_services: ["payment-service"],
      available_environments: ["production"],
    });
    mockListIncidents.mockResolvedValue({
      items: [
        {
          id: "inc-1",
          organization_id: "org-1",
          project_id: "proj-1",
          fingerprint: "abcd",
          title: "TimeoutError: upstream stripe timeout",
          service_name: "payment-service",
          environment: "production",
          severity: "critical",
          status: "open",
          triage_status: "pending",
          assignee_id: null,
          occurrence_count: 12,
          first_seen_at: "2027-01-02T08:00:00Z",
          last_seen_at: "2027-01-02T09:50:00Z",
          resolved_at: null,
          resolution_note: null,
          created_at: "2027-01-02T08:00:00Z",
          updated_at: "2027-01-02T09:50:00Z",
        },
      ],
      total: 1,
      limit: 8,
      offset: 0,
    });

    renderWithQuery(<DashboardPage />);

    expect(await screen.findByText("42")).toBeInTheDocument();
    expect(screen.getByText("35m")).toBeInTheDocument();
    expect(screen.getByText("7 active")).toBeInTheDocument();
    expect(screen.getByText(/TimeoutError: upstream stripe timeout/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "7d" }));
    await waitFor(() => {
      expect(mockGetOverview).toHaveBeenLastCalledWith(
        "org-1",
        expect.objectContaining({ range: "7d" })
      );
    });
  });

  it("renders clean empty state when 0 error events and 0 incidents exist", async () => {
    mockGetOverview.mockResolvedValue({
      range: "24h",
      total_events: 0,
      open_incidents: 0,
      investigating_incidents: 0,
      resolved_incidents: 0,
      mttr_minutes: null,
      by_severity: { critical: 0, high: 0, medium: 0, low: 0 },
      error_volume: [],
      available_services: [],
      available_environments: [],
    });
    mockListIncidents.mockResolvedValue({ items: [], total: 0, limit: 8, offset: 0 });

    renderWithQuery(<DashboardPage />);

    expect(
      await screen.findByText(/no error events recorded in the last 24h/i)
    ).toBeInTheDocument();
    expect(screen.getByText("—")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /paste a stack trace/i })).toHaveAttribute(
      "href",
      "/analyze"
    );
  });
});
