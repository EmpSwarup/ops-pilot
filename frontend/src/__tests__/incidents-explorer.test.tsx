import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IncidentsPage from "@/app/(workspace)/incidents/page";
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
const mockGetOverview = vi.fn<() => Promise<OverviewMetricsResponse>>();
const mockListIncidents =
  vi.fn<(orgId: string, params?: Record<string, unknown>) => Promise<PaginatedResponse<IncidentSummary>>>();

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    projectsApi: {
      list: () => mockListProjects(),
    },
    metricsApi: {
      getOverview: () => mockGetOverview(),
    },
    incidentsApi: {
      list: (orgId: string, params?: Record<string, unknown>) => mockListIncidents(orgId, params),
    },
  };
});

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const SAMPLE_INCIDENT: IncidentSummary = {
  id: "inc-1",
  organization_id: "org-1",
  project_id: "proj-1",
  fingerprint: "abc123def4567890",
  title: "OperationalError: QueuePool limit reached",
  service_name: "payment-service",
  environment: "production",
  severity: "critical",
  status: "open",
  triage_status: "pending",
  assignee_id: null,
  occurrence_count: 14,
  first_seen_at: "2027-01-01T10:00:00Z",
  last_seen_at: "2027-01-02T10:00:00Z",
  resolved_at: null,
  resolution_note: null,
  created_at: "2027-01-01T10:00:00Z",
  updated_at: "2027-01-02T10:00:00Z",
};

describe("Incidents explorer page", () => {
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
    mockGetOverview.mockResolvedValue({
      range: "30d",
      total_events: 14,
      open_incidents: 1,
      investigating_incidents: 0,
      resolved_incidents: 0,
      mttr_minutes: null,
      by_severity: { critical: 1, high: 0, medium: 0, low: 0 },
      error_volume: [],
      available_services: ["payment-service"],
      available_environments: ["production"],
    });
  });

  it("filters incidents by status, severity, and search query, and paginates", async () => {
    const user = userEvent.setup();
    mockListIncidents.mockResolvedValue({
      items: [SAMPLE_INCIDENT],
      total: 25,
      limit: 20,
      offset: 0,
    });

    renderWithQuery(<IncidentsPage />);

    expect(await screen.findByText(/OperationalError: QueuePool limit reached/i)).toBeInTheDocument();
    expect(
      screen.getByText((_, el) => el?.tagName === "P" && el.textContent === "Showing 1–1 of 25 incidents")
    ).toBeInTheDocument();

    // Pagination Next -> offset: 20
    await user.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => {
      expect(mockListIncidents).toHaveBeenLastCalledWith(
        "org-1",
        expect.objectContaining({ limit: 20, offset: 20 })
      );
    });

    // Filtering resets offset to 0
    await user.selectOptions(screen.getByLabelText(/filter by status/i), "open");
    await user.selectOptions(screen.getByLabelText(/filter by severity/i), "critical");
    await user.type(screen.getByLabelText(/search incidents/i), "QueuePool");

    await waitFor(() => {
      expect(mockListIncidents).toHaveBeenLastCalledWith(
        "org-1",
        expect.objectContaining({
          status: "open",
          severity: "critical",
          q: "QueuePool",
          offset: 0,
        })
      );
    });

    await user.click(screen.getByRole("button", { name: /clear filters/i }));
    await waitFor(() => {
      expect(mockListIncidents).toHaveBeenLastCalledWith(
        "org-1",
        expect.objectContaining({
          status: undefined,
          severity: undefined,
          q: undefined,
          offset: 0,
        })
      );
    });
  });

  it("renders clean empty state with Quick Analyze CTA when there are no incidents", async () => {
    mockListIncidents.mockResolvedValue({
      items: [],
      total: 0,
      limit: 20,
      offset: 0,
    });

    renderWithQuery(<IncidentsPage />);

    expect(await screen.findByText(/no incidents yet/i)).toBeInTheDocument();
    expect(screen.getAllByRole("link", { name: /analyze raw log/i })[0]).toHaveAttribute(
      "href",
      "/analyze"
    );
    expect(screen.getByRole("link", { name: /configure project api keys/i })).toHaveAttribute(
      "href",
      "/projects"
    );
  });
});
