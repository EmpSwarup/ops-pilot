import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IncidentDetailPage from "@/app/(workspace)/incidents/[id]/page";
import type {
  AuditLog,
  ErrorEvent,
  IncidentComment,
  IncidentDetail,
  OrgMember,
  PaginatedResponse,
} from "@/lib/api";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "inc-42" }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "user-1", email: "dev@acme.dev", full_name: "Jordan Lee" },
    activeOrg: { id: "org-1", name: "Acme Corp", slug: "acme-corp", role: "owner" },
    canManage: true,
    isOwner: true,
  }),
}));

const mockGetIncident = vi.fn<() => Promise<IncidentDetail>>();
const mockUpdateIncident = vi.fn();
const mockListEvents = vi.fn<() => Promise<PaginatedResponse<ErrorEvent>>>();
const mockListComments = vi.fn<() => Promise<IncidentComment[]>>();
const mockCreateComment = vi.fn();
const mockListMembers = vi.fn<() => Promise<OrgMember[]>>();
const mockListAuditLogs = vi.fn<() => Promise<PaginatedResponse<AuditLog>>>();

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    incidentsApi: {
      get: () => mockGetIncident(),
      update: (...args: unknown[]) => mockUpdateIncident(...args),
      listEvents: () => mockListEvents(),
      listComments: () => mockListComments(),
      createComment: (...args: unknown[]) => mockCreateComment(...args),
    },
    orgsApi: {
      listMembers: () => mockListMembers(),
    },
    auditLogsApi: {
      list: () => mockListAuditLogs(),
    },
  };
});

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const SAMPLE_EVENT: ErrorEvent = {
  id: "ev-1",
  organization_id: "org-1",
  project_id: "proj-1",
  incident_id: "inc-42",
  error_type: "OperationalError",
  message: "QueuePool limit reached for [REDACTED_CONN_STRING]",
  stack_trace: 'Traceback (most recent call last):\n  File "/app/db.py", line 12\nOperationalError',
  raw_log: null,
  service_name: "payment-service",
  environment: "production",
  release: "v1.4.2",
  request_context: { method: "POST", path: "/api/payments" },
  tags: { region: "us-east-1" },
  redaction_count: 3,
  idempotency_key: null,
  occurred_at: "2027-01-02T09:50:00Z",
  created_at: "2027-01-02T09:50:00Z",
};

const SAMPLE_INCIDENT: IncidentDetail = {
  id: "inc-42",
  organization_id: "org-1",
  project_id: "proj-1",
  fingerprint: "f1a2b3c4d5e67890",
  title: "OperationalError: QueuePool limit reached",
  service_name: "payment-service",
  environment: "production",
  severity: "high",
  status: "open",
  triage_status: "pending",
  assignee_id: null,
  assignee: null,
  occurrence_count: 5,
  first_seen_at: "2027-01-02T08:00:00Z",
  last_seen_at: "2027-01-02T09:50:00Z",
  resolved_at: null,
  resolution_note: null,
  created_at: "2027-01-02T08:00:00Z",
  updated_at: "2027-01-02T09:50:00Z",
  recent_events: [SAMPLE_EVENT],
};

describe("Incident detail & triage workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetIncident.mockResolvedValue(SAMPLE_INCIDENT);
    mockListEvents.mockResolvedValue({ items: [SAMPLE_EVENT], total: 1, limit: 10, offset: 0 });
    mockListComments.mockResolvedValue([]);
    mockListMembers.mockResolvedValue([
      {
        id: "mem-1",
        user_id: "user-1",
        email: "dev@acme.dev",
        full_name: "Jordan Lee",
        role: "owner",
        created_at: "2027-01-01T00:00:00Z",
      },
    ]);
    mockListAuditLogs.mockResolvedValue({
      items: [
        {
          id: "log-1",
          organization_id: "org-1",
          actor_id: "user-1",
          actor: { id: "user-1", email: "dev@acme.dev", full_name: "Jordan Lee" },
          action: "incident.updated",
          resource_type: "incident",
          resource_id: "inc-42",
          metadata: { status: "investigating" },
          created_at: "2027-01-02T09:55:00Z",
        },
      ],
      total: 1,
      limit: 50,
      offset: 0,
    });
  });

  it("opens resolution modal when marking resolved and saves resolution_note", async () => {
    const user = userEvent.setup();
    mockUpdateIncident.mockResolvedValueOnce({
      ...SAMPLE_INCIDENT,
      status: "resolved",
      resolved_at: "2027-01-02T10:05:00Z",
      resolution_note: "Raised pool_size to 20 and closed leaked session.",
    });

    renderWithQuery(<IncidentDetailPage />);

    expect(await screen.findByText(/OperationalError: QueuePool limit reached/i)).toBeInTheDocument();
    expect(screen.getByText(/3 secrets scrubbed/i)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/incident status/i), "resolved");

    expect(await screen.findByRole("dialog")).toHaveTextContent(/resolve incident/i);
    await user.type(
      screen.getByLabelText(/resolution note/i),
      "Raised pool_size to 20 and closed leaked session."
    );
    await user.click(screen.getByRole("button", { name: /mark as resolved/i }));

    await waitFor(() => {
      expect(mockUpdateIncident).toHaveBeenCalledWith("org-1", "inc-42", {
        status: "resolved",
        resolution_note: "Raised pool_size to 20 and closed leaked session.",
      });
    });

    expect(
      await screen.findByText(/raised pool_size to 20 and closed leaked session\./i)
    ).toBeInTheDocument();
  });

  it("submits comments and switches to audit activity tab", async () => {
    const user = userEvent.setup();
    mockCreateComment.mockResolvedValueOnce({
      id: "com-1",
      organization_id: "org-1",
      incident_id: "inc-42",
      author_id: "user-1",
      author: { id: "user-1", email: "dev@acme.dev", full_name: "Jordan Lee" },
      body: "Confirmed connection spike after deploy v1.4.2.",
      created_at: "2027-01-02T10:01:00Z",
    });

    renderWithQuery(<IncidentDetailPage />);
    expect(await screen.findByText(/stack trace & event inspector/i)).toBeInTheDocument();

    await user.type(
      screen.getByLabelText(/add a comment/i),
      "Confirmed connection spike after deploy v1.4.2."
    );
    await user.click(screen.getByRole("button", { name: /post comment/i }));

    await waitFor(() => {
      expect(mockCreateComment).toHaveBeenCalledWith("org-1", "inc-42", {
        body: "Confirmed connection spike after deploy v1.4.2.",
      });
    });

    await user.click(screen.getByRole("tab", { name: /activity log/i }));
    expect(await screen.findByText(/updated incident/i)).toBeInTheDocument();
  });
});
