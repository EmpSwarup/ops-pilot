import { env } from "./env";

export type OrgRole = "owner" | "admin" | "member";
export type ProjectPlatform = "python" | "node" | "go" | "other";

export interface User {
  id: string;
  email: string;
  full_name: string;
}

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  role: OrgRole;
}

export interface AuthResponse {
  access_token: string;
  token_type: "bearer";
  user: User;
  organizations: OrganizationSummary[];
}

export interface MeResponse {
  user: User;
  organizations: OrganizationSummary[];
}

export interface RefreshResponse {
  access_token: string;
  token_type: "bearer";
}

export interface OrgMember {
  id: string;
  user_id: string;
  email: string;
  full_name: string;
  role: OrgRole;
  created_at: string;
}

export interface Project {
  id: string;
  organization_id?: string;
  name: string;
  slug: string;
  platform: ProjectPlatform;
  created_at: string;
}

export interface ApiKey {
  id: string;
  project_id?: string;
  name: string;
  key_prefix: string;
  is_active: boolean;
  rate_limit_per_min: number;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface CreatedApiKey extends ApiKey {
  raw_key: string;
}

export type Severity = "critical" | "high" | "medium" | "low";
export type IncidentStatus = "open" | "investigating" | "resolved";
export type TriageStatus = "pending" | "analyzing" | "completed" | "failed";
export type MetricsRange = "24h" | "7d" | "30d";

export interface ErrorVolumeBucket {
  bucket: string;
  count: number;
}

export interface OverviewMetricsResponse {
  range: MetricsRange;
  total_events: number;
  open_incidents: number;
  investigating_incidents: number;
  resolved_incidents: number;
  mttr_minutes: number | null;
  by_severity: Record<Severity, number>;
  error_volume: ErrorVolumeBucket[];
  available_services: string[];
  available_environments: string[];
}

export interface ErrorEvent {
  id: string;
  organization_id: string;
  project_id: string;
  incident_id: string;
  error_type: string;
  message: string;
  stack_trace: string | null;
  raw_log: string | null;
  service_name: string;
  environment: string;
  release: string | null;
  request_context: Record<string, unknown>;
  tags: Record<string, unknown>;
  redaction_count: number;
  idempotency_key: string | null;
  occurred_at: string;
  created_at: string;
}

export interface IncidentSummary {
  id: string;
  organization_id: string;
  project_id: string;
  fingerprint: string;
  title: string;
  service_name: string;
  environment: string;
  severity: Severity;
  status: IncidentStatus;
  triage_status: TriageStatus;
  assignee_id: string | null;
  occurrence_count: number;
  first_seen_at: string;
  last_seen_at: string;
  resolved_at: string | null;
  resolution_note: string | null;
  created_at: string;
  updated_at: string;
}

export interface IncidentDetail extends IncidentSummary {
  assignee: User | null;
  recent_events: ErrorEvent[];
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface UpdateIncidentPayload {
  status?: IncidentStatus;
  severity?: Severity;
  assignee_id?: string | null;
  resolution_note?: string | null;
}

export interface IncidentComment {
  id: string;
  organization_id: string;
  incident_id: string;
  author_id: string;
  author: User;
  body: string;
  created_at: string;
}

export interface AuditLog {
  id: string;
  organization_id: string;
  actor_id: string | null;
  actor: User | null;
  action: string;
  resource_type: string;
  resource_id: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AnalyzeRawPayload {
  raw_log?: string;
  stack_trace?: string;
  message?: string;
  error_type?: string;
  service_name?: string;
  environment?: string;
  release?: string;
  request_context?: Record<string, unknown>;
  tags?: Record<string, unknown>;
}

export interface IngestErrorResponse {
  event_id: string;
  incident_id: string;
  is_new_incident: boolean;
  triage_status: TriageStatus;
  redactions_applied: number;
}

export interface OverviewMetricsParams {
  range: MetricsRange;
  project_id?: string;
  environment?: string;
  service_name?: string;
}

export interface ListIncidentsParams {
  project_id?: string;
  status?: IncidentStatus;
  severity?: Severity;
  environment?: string;
  service_name?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface ListAuditLogsParams {
  resource_type?: string;
  resource_id?: string;
  limit?: number;
  offset?: number;
}

interface BackendErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    request_id?: string;
  };
  detail?: string | Array<{ msg?: string }>;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

let accessToken: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;
let authFailureHandler: (() => void) | null = null;

export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function clearAccessToken(): void {
  accessToken = null;
}

export function registerAuthFailureHandler(handler: (() => void) | null): void {
  authFailureHandler = handler;
}

const AUTH_NO_RETRY_PATHS = new Set([
  "/api/v1/auth/login",
  "/api/v1/auth/register",
  "/api/v1/auth/refresh",
  "/api/v1/auth/logout",
]);

async function parseErrorResponse(response: Response): Promise<ApiError> {
  const status = response.status;
  let code = `HTTP_${status}`;
  let message = response.statusText || "Request failed";
  let requestId: string | undefined;

  try {
    const body = (await response.json()) as BackendErrorEnvelope;
    if (body?.error) {
      if (body.error.code) code = body.error.code;
      if (body.error.message) message = body.error.message;
      if (body.error.request_id) requestId = body.error.request_id;
    } else if (typeof body?.detail === "string") {
      message = body.detail;
    } else if (Array.isArray(body?.detail) && body.detail[0]?.msg) {
      message = body.detail[0].msg;
    }
  } catch {
    // Non-JSON error body; keep status defaults.
  }

  return new ApiError(status, code, message, requestId);
}

export async function refreshAccessToken(): Promise<string | null> {
  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const response = await fetch(`${env.NEXT_PUBLIC_API_URL}/api/v1/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
        },
      });

      if (!response.ok) {
        clearAccessToken();
        return null;
      }

      const data = (await response.json()) as RefreshResponse;
      setAccessToken(data.access_token);
      return data.access_token;
    } catch {
      clearAccessToken();
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

interface RequestOptions extends Omit<RequestInit, "body"> {
  body?: unknown;
  includeCredentials?: boolean;
  skipAuthRetry?: boolean;
}

async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, includeCredentials = false, skipAuthRetry = false, headers: customHeaders, ...rest } = options;

  const buildHeaders = (token: string | null): HeadersInit => {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(customHeaders as Record<string, string> | undefined),
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }
    return headers;
  };

  const execute = (token: string | null) =>
    fetch(`${env.NEXT_PUBLIC_API_URL}${path}`, {
      ...rest,
      credentials: includeCredentials ? "include" : rest.credentials,
      headers: buildHeaders(token),
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

  let response = await execute(accessToken);

  if (response.status === 401 && !skipAuthRetry && !AUTH_NO_RETRY_PATHS.has(path)) {
    const refreshed = await refreshAccessToken();
    if (refreshed) {
      response = await execute(refreshed);
    } else {
      authFailureHandler?.();
    }
  }

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export const authApi = {
  async register(payload: {
    email: string;
    password: string;
    full_name: string;
    organization_name?: string;
  }): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>("/api/v1/auth/register", {
      method: "POST",
      body: payload,
      includeCredentials: true,
    });
    setAccessToken(data.access_token);
    return data;
  },

  async login(payload: { email: string; password: string }): Promise<AuthResponse> {
    const data = await apiRequest<AuthResponse>("/api/v1/auth/login", {
      method: "POST",
      body: payload,
      includeCredentials: true,
    });
    setAccessToken(data.access_token);
    return data;
  },

  refresh: refreshAccessToken,

  async logout(): Promise<void> {
    try {
      await apiRequest<void>("/api/v1/auth/logout", {
        method: "POST",
        includeCredentials: true,
      });
    } finally {
      clearAccessToken();
    }
  },

  me(): Promise<MeResponse> {
    return apiRequest<MeResponse>("/api/v1/auth/me", {
      method: "GET",
      includeCredentials: true,
    });
  },
};

export const orgsApi = {
  create(payload: { name: string }): Promise<OrganizationSummary> {
    return apiRequest<OrganizationSummary>("/api/v1/orgs", {
      method: "POST",
      body: payload,
    });
  },

  listMembers(orgId: string): Promise<OrgMember[]> {
    return apiRequest<OrgMember[]>(`/api/v1/orgs/${orgId}/members`, {
      method: "GET",
    });
  },

  addMember(orgId: string, payload: { email: string; role: OrgRole }): Promise<OrgMember> {
    return apiRequest<OrgMember>(`/api/v1/orgs/${orgId}/members`, {
      method: "POST",
      body: payload,
    });
  },

  updateMemberRole(orgId: string, memberId: string, payload: { role: OrgRole }): Promise<OrgMember> {
    return apiRequest<OrgMember>(`/api/v1/orgs/${orgId}/members/${memberId}`, {
      method: "PATCH",
      body: payload,
    });
  },

  removeMember(orgId: string, memberId: string): Promise<void> {
    return apiRequest<void>(`/api/v1/orgs/${orgId}/members/${memberId}`, {
      method: "DELETE",
    });
  },
};

export const projectsApi = {
  list(orgId: string): Promise<Project[]> {
    return apiRequest<Project[]>(`/api/v1/orgs/${orgId}/projects`, {
      method: "GET",
    });
  },

  create(orgId: string, payload: { name: string; platform: ProjectPlatform }): Promise<Project> {
    return apiRequest<Project>(`/api/v1/orgs/${orgId}/projects`, {
      method: "POST",
      body: payload,
    });
  },

  listKeys(orgId: string, projectId: string): Promise<ApiKey[]> {
    return apiRequest<ApiKey[]>(`/api/v1/orgs/${orgId}/projects/${projectId}/keys`, {
      method: "GET",
    });
  },

  createKey(
    orgId: string,
    projectId: string,
    payload: { name: string; rate_limit_per_min?: number }
  ): Promise<CreatedApiKey> {
    return apiRequest<CreatedApiKey>(`/api/v1/orgs/${orgId}/projects/${projectId}/keys`, {
      method: "POST",
      body: payload,
    });
  },

  revokeKey(orgId: string, projectId: string, keyId: string): Promise<void> {
    return apiRequest<void>(`/api/v1/orgs/${orgId}/projects/${projectId}/keys/${keyId}`, {
      method: "DELETE",
    });
  },

  analyzeRaw(
    orgId: string,
    projectId: string,
    payload: AnalyzeRawPayload
  ): Promise<IngestErrorResponse> {
    return apiRequest<IngestErrorResponse>(
      `/api/v1/orgs/${orgId}/projects/${projectId}/analyze-raw`,
      {
        method: "POST",
        body: payload,
      }
    );
  },
};

function buildQuery(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      sp.set(key, String(value));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

export const metricsApi = {
  getOverview(
    orgId: string,
    params: OverviewMetricsParams
  ): Promise<OverviewMetricsResponse> {
    const qs = buildQuery({
      range: params.range,
      project_id: params.project_id,
      environment: params.environment,
      service_name: params.service_name,
    });
    return apiRequest<OverviewMetricsResponse>(
      `/api/v1/orgs/${orgId}/metrics/overview${qs}`,
      { method: "GET" }
    );
  },
};

export const incidentsApi = {
  list(
    orgId: string,
    params: ListIncidentsParams = {}
  ): Promise<PaginatedResponse<IncidentSummary>> {
    const qs = buildQuery({
      project_id: params.project_id,
      status: params.status,
      severity: params.severity,
      environment: params.environment,
      service_name: params.service_name,
      q: params.q,
      limit: params.limit,
      offset: params.offset,
    });
    return apiRequest<PaginatedResponse<IncidentSummary>>(
      `/api/v1/orgs/${orgId}/incidents${qs}`,
      { method: "GET" }
    );
  },

  get(orgId: string, incidentId: string): Promise<IncidentDetail> {
    return apiRequest<IncidentDetail>(
      `/api/v1/orgs/${orgId}/incidents/${incidentId}`,
      { method: "GET" }
    );
  },

  update(
    orgId: string,
    incidentId: string,
    payload: UpdateIncidentPayload
  ): Promise<IncidentDetail> {
    return apiRequest<IncidentDetail>(
      `/api/v1/orgs/${orgId}/incidents/${incidentId}`,
      {
        method: "PATCH",
        body: payload,
      }
    );
  },

  listEvents(
    orgId: string,
    incidentId: string,
    params: { limit?: number; offset?: number } = {}
  ): Promise<PaginatedResponse<ErrorEvent>> {
    const qs = buildQuery({ limit: params.limit, offset: params.offset });
    return apiRequest<PaginatedResponse<ErrorEvent>>(
      `/api/v1/orgs/${orgId}/incidents/${incidentId}/events${qs}`,
      { method: "GET" }
    );
  },

  listComments(orgId: string, incidentId: string): Promise<IncidentComment[]> {
    return apiRequest<IncidentComment[]>(
      `/api/v1/orgs/${orgId}/incidents/${incidentId}/comments`,
      { method: "GET" }
    );
  },

  createComment(
    orgId: string,
    incidentId: string,
    payload: { body: string }
  ): Promise<IncidentComment> {
    return apiRequest<IncidentComment>(
      `/api/v1/orgs/${orgId}/incidents/${incidentId}/comments`,
      {
        method: "POST",
        body: payload,
      }
    );
  },
};

export const auditLogsApi = {
  list(
    orgId: string,
    params: ListAuditLogsParams = {}
  ): Promise<PaginatedResponse<AuditLog>> {
    const qs = buildQuery({
      resource_type: params.resource_type,
      resource_id: params.resource_id,
      limit: params.limit,
      offset: params.offset,
    });
    return apiRequest<PaginatedResponse<AuditLog>>(
      `/api/v1/orgs/${orgId}/audit-logs${qs}`,
      { method: "GET" }
    );
  },
};

export const getOverviewMetrics = metricsApi.getOverview;
export const listIncidents = incidentsApi.list;
export const getIncident = incidentsApi.get;
export const updateIncident = incidentsApi.update;
export const listIncidentEvents = incidentsApi.listEvents;
export const listIncidentComments = incidentsApi.listComments;
export const createIncidentComment = incidentsApi.createComment;
export const listAuditLogs = auditLogsApi.list;
export const analyzeRaw = projectsApi.analyzeRaw;
