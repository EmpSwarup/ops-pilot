import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProjectsPage from "@/app/(workspace)/projects/page";
import TeamPage from "@/app/(workspace)/team/page";
import type { ApiKey, CreatedApiKey, OrgMember, OrgRole, Project } from "@/lib/api";

const mockAuthState: {
  user: { id: string; email: string; full_name: string };
  activeOrg: { id: string; name: string; slug: string; role: OrgRole };
  canManage: boolean;
  isOwner: boolean;
} = {
  user: { id: "user-1", email: "owner@acme.dev", full_name: "Jordan Lee" },
  activeOrg: { id: "org-1", name: "Acme Corp", slug: "acme-corp", role: "owner" },
  canManage: true,
  isOwner: true,
};

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => mockAuthState,
}));

const mockListProjects = vi.fn<() => Promise<Project[]>>();
const mockCreateProject = vi.fn();
const mockListKeys = vi.fn<() => Promise<ApiKey[]>>();
const mockCreateKey = vi.fn<() => Promise<CreatedApiKey>>();
const mockRevokeKey = vi.fn<() => Promise<void>>();
const mockListMembers = vi.fn<() => Promise<OrgMember[]>>();
const mockAddMember = vi.fn();
const mockUpdateMemberRole = vi.fn();
const mockRemoveMember = vi.fn();

vi.mock("@/lib/api", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api")>("@/lib/api");
  return {
    ...actual,
    projectsApi: {
      list: (...args: unknown[]) => mockListProjects(...(args as [])),
      create: (...args: unknown[]) => mockCreateProject(...args),
      listKeys: (...args: unknown[]) => mockListKeys(...(args as [])),
      createKey: (...args: unknown[]) => mockCreateKey(...(args as [])),
      revokeKey: (...args: unknown[]) => mockRevokeKey(...(args as [])),
    },
    orgsApi: {
      listMembers: (...args: unknown[]) => mockListMembers(...(args as [])),
      addMember: (...args: unknown[]) => mockAddMember(...args),
      updateMemberRole: (...args: unknown[]) => mockUpdateMemberRole(...args),
      removeMember: (...args: unknown[]) => mockRemoveMember(...args),
    },
  };
});

function renderWithQuery(ui: ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const SAMPLE_PROJECT: Project = {
  id: "proj-1",
  organization_id: "org-1",
  name: "payment-service",
  slug: "payment-service",
  platform: "python",
  created_at: "2026-03-01T12:00:00Z",
};

const SAMPLE_KEY: ApiKey = {
  id: "key-1",
  project_id: "proj-1",
  name: "prod-ingest",
  key_prefix: "op_live_abcd",
  is_active: true,
  rate_limit_per_min: 120,
  last_used_at: null,
  revoked_at: null,
  created_at: "2026-03-02T12:00:00Z",
};

const SAMPLE_MEMBERS: OrgMember[] = [
  {
    id: "mem-1",
    user_id: "user-1",
    email: "owner@acme.dev",
    full_name: "Jordan Lee",
    role: "owner",
    created_at: "2026-03-01T12:00:00Z",
  },
  {
    id: "mem-2",
    user_id: "user-2",
    email: "dev@acme.dev",
    full_name: "Sam Patel",
    role: "member",
    created_at: "2026-03-02T12:00:00Z",
  },
];

describe("Projects API key lifecycle & RBAC gating", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.activeOrg = {
      id: "org-1",
      name: "Acme Corp",
      slug: "acme-corp",
      role: "owner",
    };
    mockAuthState.canManage = true;
    mockAuthState.isOwner = true;

    mockListProjects.mockResolvedValue([SAMPLE_PROJECT]);
    mockListKeys.mockResolvedValue([SAMPLE_KEY]);
    mockListMembers.mockResolvedValue(SAMPLE_MEMBERS);
  });

  it("reveals raw_key once after minting and hides it when dismissed, then supports revoke confirmation", async () => {
    const user = userEvent.setup();
    mockCreateKey.mockResolvedValueOnce({
      ...SAMPLE_KEY,
      id: "key-2",
      name: "staging-worker",
      key_prefix: "op_live_9876",
      raw_key: "op_live_9876_super_secret_once",
    });
    mockRevokeKey.mockResolvedValueOnce(undefined);

    renderWithQuery(<ProjectsPage />);

    expect(await screen.findByText("payment-service")).toBeInTheDocument();

    // Mint key flow
    await user.click(screen.getByRole("button", { name: /^mint key$/i }));
    await user.type(screen.getByLabelText(/key label/i), "staging-worker");
    await user.click(screen.getByRole("button", { name: /generate key/i }));

    // One-time reveal dialog displays plaintext key & Python snippet
    expect(await screen.findByTestId("revealed-raw-key")).toHaveTextContent(
      "op_live_9876_super_secret_once"
    );
    expect(screen.getByText(/python ingestion snippet/i)).toBeInTheDocument();

    // Dismissing hides the raw secret
    await user.click(screen.getByRole("button", { name: /i have saved this key/i }));
    expect(screen.queryByTestId("revealed-raw-key")).not.toBeInTheDocument();

    // Existing key is visible in the expanded project panel and can be revoked
    expect(await screen.findByText("prod-ingest")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^revoke$/i }));

    expect(await screen.findByRole("dialog")).toHaveTextContent(/cannot be undone/i);
    await user.click(screen.getByRole("button", { name: /revoke key/i }));

    await waitFor(() => {
      expect(mockRevokeKey).toHaveBeenCalledWith("org-1", "proj-1", "key-1");
    });
  });

  it("hides admin-only project and key mutations from member role", async () => {
    const user = userEvent.setup();
    mockAuthState.activeOrg = {
      id: "org-1",
      name: "Acme Corp",
      slug: "acme-corp",
      role: "member",
    };
    mockAuthState.canManage = false;
    mockAuthState.isOwner = false;

    renderWithQuery(<ProjectsPage />);

    expect(await screen.findByText("payment-service")).toBeInTheDocument();
    expect(screen.getByText(/read-only access/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /new project/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /mint key/i })).not.toBeInTheDocument();

    // Expand keys and verify member can view prefixes but sees no Mint or Revoke buttons
    await user.click(screen.getByRole("button", { name: /view keys/i }));
    expect(await screen.findByText("prod-ingest")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /mint api key/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /revoke/i })).not.toBeInTheDocument();
  });

  it("renders TeamPage read-only for member role without add, role-change, or remove controls", async () => {
    mockAuthState.activeOrg = {
      id: "org-1",
      name: "Acme Corp",
      slug: "acme-corp",
      role: "member",
    };
    mockAuthState.canManage = false;
    mockAuthState.isOwner = false;

    renderWithQuery(<TeamPage />);

    expect(await screen.findByText("Jordan Lee")).toBeInTheDocument();
    expect(screen.getByText("Sam Patel")).toBeInTheDocument();
    expect(screen.getByText(/read-only access/i)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /add member/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
  });
});
