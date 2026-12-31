# OpsPilot — Database Schema & API Specification

## 1. Entity-Relationship Diagram

Every tenant-scoped entity carries `organization_id` to enforce hard multi-tenant isolation at the query layer.

```mermaid
erDiagram
    users ||--o{ memberships : has
    organizations ||--o{ memberships : has
    organizations ||--o{ projects : owns
    organizations ||--o{ incidents : scopes
    organizations ||--o{ audit_logs : records
    organizations ||--o{ alert_rules : configures

    projects ||--o{ api_keys : authenticates
    projects ||--o{ incidents : tracks
    projects ||--o{ alert_rules : monitors

    incidents ||--o{ error_events : groups
    incidents ||--o{ ai_analyses : analyzed_by
    incidents ||--o{ incident_comments : discussed_in
    incidents ||--o{ ai_usage_logs : tracks
    alert_rules ||--o{ alert_deliveries : triggers
```

---

## 2. Core PostgreSQL Tables (12 Tables)

PostgreSQL 16 with extensions: `pgcrypto` (UUIDv4/v7) and `vector` (`pgvector`).

### 2.1 Identity & Multi-Tenancy
1. **`users`**
   - `id` (UUID PK), `email` (unique, citext/lowercased), `password_hash`, `full_name`, `is_active`, `created_at`, `updated_at`
2. **`organizations`**
   - `id` (UUID PK), `name`, `slug` (unique), `created_at`
3. **`memberships`**
   - `id` (UUID PK), `organization_id` (FK → `organizations`), `user_id` (FK → `users`), `role` (`owner` | `admin` | `member`), `created_at`
   - Unique constraint: `(organization_id, user_id)`

### 2.2 Projects & Ingestion Credentials
4. **`projects`**
   - `id` (UUID PK), `organization_id` (FK), `name`, `slug`, `platform` (`python` | `node` | `go` | `other`), `created_at`
   - Unique constraint: `(organization_id, slug)`
5. **`api_keys`**
   - `id` (UUID PK), `organization_id` (FK), `project_id` (FK → `projects`), `name`, `key_prefix` (e.g. `op_live_9a3f`), `key_hash` (SHA-256 hex, unique), `is_active`, `rate_limit_per_min` (default `120`), `last_used_at`, `revoked_at`, `created_by` (FK → `users`), `created_at`

### 2.3 Error Tracking & Incident Management
6. **`incidents`** (One row per fingerprinted error group)
   - `id` (UUID PK), `organization_id` (FK), `project_id` (FK)
   - `fingerprint` (VARCHAR(64) — SHA-256 of normalized error type + top stack frames + service)
   - `title` (TEXT), `service_name` (VARCHAR(100)), `environment` (VARCHAR(50), e.g., `production`, `staging`)
   - `severity` (`critical` | `high` | `medium` | `low`), `status` (`open` | `investigating` | `resolved`)
   - `triage_status` (`pending` | `analyzing` | `completed` | `failed`)
   - `assignee_id` (UUID nullable FK → `users`)
   - `occurrence_count` (INT default 1), `first_seen_at`, `last_seen_at`, `resolved_at` (nullable), `resolution_note` (TEXT nullable)
   - `search_vector` (`TSVECTOR` generated/updated from title, service, latest root cause, resolution note)
   - `embedding` (`vector(768)` nullable — HNSW index for cosine similarity search)
   - Unique constraint: `(project_id, environment, fingerprint)` (prevents duplicate incidents under concurrent ingestion via `ON CONFLICT DO UPDATE`)
7. **`error_events`** (Individual error occurrences)
   - `id` (UUID PK), `organization_id` (FK), `project_id` (FK), `incident_id` (FK → `incidents`)
   - `error_type` (VARCHAR(255)), `message` (TEXT), `stack_trace` (TEXT nullable), `raw_log` (TEXT nullable)
   - `service_name` (VARCHAR(100)), `environment` (VARCHAR(50)), `release` (VARCHAR(100) nullable)
   - `request_context` (JSONB — redacted HTTP method, path, status, duration_ms, request_id)
   - `tags` (JSONB), `redaction_count` (INT default 0), `idempotency_key` (VARCHAR(128) nullable)
   - `occurred_at`, `created_at`
   - Index: `(incident_id, occurred_at DESC)`, `(organization_id, occurred_at DESC)`

### 2.4 AI Analysis & Observability
8. **`ai_analyses`** (Versioned Gemini investigation records)
   - `id` (UUID PK), `organization_id` (FK), `incident_id` (FK → `incidents`)
   - `prompt_version` (VARCHAR(32), e.g. `triage_v1`), `model_name` (VARCHAR(64))
   - `probable_root_cause` (TEXT), `suggested_severity` (VARCHAR(16)), `confidence` (FLOAT 0..1)
   - `evidence` (JSONB array of strings), `recommended_actions` (JSONB array of strings), `summary` (TEXT)
   - `similar_incident_ids` (JSONB array of `{incident_id, score}`), `is_latest` (BOOLEAN)
   - `created_at`
9. **`ai_usage_logs`** (Powers the built-in `/metrics` AI observability dashboard)
   - `id` (UUID PK), `organization_id` (FK), `incident_id` (UUID nullable FK)
   - `operation` (`triage` | `embedding` | `ask`), `provider` (`gemini` | `mock`), `model_name`
   - `prompt_tokens` (INT), `completion_tokens` (INT), `total_tokens` (INT), `latency_ms` (INT)
   - `status` (`success` | `rate_limited` | `error`), `error_code` (VARCHAR(64) nullable), `created_at`

### 2.5 Collaboration, Audit & Alerting
10. **`incident_comments`**
    - `id` (UUID PK), `organization_id` (FK), `incident_id` (FK), `author_id` (FK → `users`), `body` (TEXT), `created_at`
11. **`audit_logs`**
    - `id` (UUID PK), `organization_id` (FK), `actor_id` (UUID nullable FK → `users`), `action` (e.g. `incident.resolved`, `api_key.revoked`, `member.role_updated`), `resource_type`, `resource_id`, `metadata` (JSONB), `created_at`
12. **`alert_rules`** & **`alert_deliveries`**
    - `alert_rules`: `id`, `organization_id`, `project_id`, `name`, `condition_type` (`error_spike` | `new_critical`), `threshold_count`, `window_minutes`, `webhook_url`, `webhook_secret_encrypted`, `is_active`, `cooldown_minutes`, `last_triggered_at`
    - `alert_deliveries`: `id`, `organization_id`, `alert_rule_id`, `incident_id`, `status` (`sent` | `failed`), `http_status`, `error_message`, `delivered_at`

---

## 3. Authentication & Authorization Model

| Mechanism | Used By | Details |
| --- | --- | --- |
| **JWT Access + Refresh Cookie** | Web UI (`/api/v1/*`) | Short-lived Access Token (15 min) in `Authorization: Bearer` header; Refresh Token (7 days) in `HttpOnly; SameSite=Lax` cookie with token rotation. |
| **Project API Key** | SDK / Ingestion (`/api/v1/ingest/*`) | Header `X-API-Key: op_live_<random>`. Backend hashes with SHA-256 and looks up active `api_keys` row to resolve `organization_id` and `project_id`. |

### RBAC Permissions Matrix

| Action | Owner | Admin | Member |
| --- | :---: | :---: | :---: |
| View dashboard, incidents, logs, metrics | Yes | Yes | Yes |
| Triage, comment, assign, resolve incidents | Yes | Yes | Yes |
| Trigger on-demand AI re-analysis | Yes | Yes | Yes |
| Create/update projects, alert rules, API keys | Yes | Yes | No |
| Invite/remove members, change roles | Yes | Yes | No |
| Delete organization / transfer ownership | Yes | No | No |

---

## 4. Versioned REST & SSE API Contract (`/api/v1`)

All error responses follow RFC 7807-style JSON:
```json
{
  "error": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Project ingestion rate limit exceeded. Retry after 12s.",
    "request_id": "req_01J..."
  }
}
```

### Health & Observability
- `GET /health` — Process liveness (`200 OK`)
- `GET /ready` — Dependency readiness (PostgreSQL + Redis + Worker check)
- `GET /metrics` — Prometheus metrics endpoint

### Auth & Organizations
- `POST /api/v1/auth/register` — Create user + default personal organization
- `POST /api/v1/auth/login` — Authenticate and issue tokens
- `POST /api/v1/auth/refresh` — Rotate refresh cookie and issue new access token
- `POST /api/v1/auth/logout` — Clear refresh cookie
- `GET /api/v1/auth/me` — Current user + organizations & roles
- `POST /api/v1/orgs` — Create organization
- `GET /api/v1/orgs/{org_id}/members` — List members
- `POST /api/v1/orgs/{org_id}/members` — Add/invite member (`owner`/`admin`)
- `PATCH /api/v1/orgs/{org_id}/members/{member_id}` — Update role (`owner`/`admin`)

### Projects & API Keys
- `GET /api/v1/orgs/{org_id}/projects` — List projects
- `POST /api/v1/orgs/{org_id}/projects` — Create project (`owner`/`admin`)
- `GET /api/v1/orgs/{org_id}/projects/{project_id}/keys` — List API keys (prefix only)
- `POST /api/v1/orgs/{org_id}/projects/{project_id}/keys` — Mint API key (returns plaintext **once**)
- `DELETE /api/v1/orgs/{org_id}/projects/{project_id}/keys/{key_id}` — Revoke key

### Error Ingestion (Public API Key or Authenticated Manual Paste)
- `POST /api/v1/ingest/errors` (`X-API-Key` header, optional `Idempotency-Key` header)
  - Request body:
    ```json
    {
      "error_type": "OperationalError",
      "message": "QueuePool limit of size 5 overflow 10 reached, connection timed out",
      "stack_trace": "Traceback (most recent call last):\n...",
      "service_name": "payment-service",
      "environment": "production",
      "release": "v1.4.2",
      "request_context": { "method": "POST", "path": "/api/payments", "duration_ms": 10032 },
      "tags": { "region": "us-east-1" },
      "occurred_at": "2026-12-31T13:30:00Z"
    }
    ```
  - Response (`202 Accepted`):
    ```json
    {
      "event_id": "uuid",
      "incident_id": "uuid",
      "is_new_incident": true,
      "triage_status": "pending",
      "redactions_applied": 2
    }
    ```
- `POST /api/v1/orgs/{org_id}/projects/{project_id}/analyze-raw` (JWT auth — powers the UI manual log/stack-trace paste form; uses the exact same ingestion & triage pipeline).

### Incidents, AI Triage & Hybrid Search
- `GET /api/v1/orgs/{org_id}/incidents` — Cursor/offset paginated list with filters (`project_id`, `status`, `severity`, `environment`, `service_name`, `q` hybrid search, `date_from`, `date_to`)
- `GET /api/v1/orgs/{org_id}/incidents/{incident_id}` — Incident detail + latest `ai_analysis` + top-3 similar historical incidents + recent `error_events`
- `PATCH /api/v1/orgs/{org_id}/incidents/{incident_id}` — Update `status`, `severity`, `assignee_id`, `resolution_note` (writes `audit_log`; re-embeds on resolve)
- `POST /api/v1/orgs/{org_id}/incidents/{incident_id}/analyze` — Queue on-demand Gemini re-analysis (`202 Accepted`, rate-limited)
- `GET /api/v1/orgs/{org_id}/incidents/{incident_id}/events` — Paginated raw error occurrences
- `GET /api/v1/orgs/{org_id}/incidents/{incident_id}/comments` & `POST ...` — Discussion thread
- `GET /api/v1/orgs/{org_id}/audit-logs` — Organization audit trail

### Alerts, Metrics & Real-Time SSE
- `GET/POST/PATCH/DELETE /api/v1/orgs/{org_id}/alert-rules` — Manage threshold webhook rules
- `GET /api/v1/orgs/{org_id}/metrics/overview?range=24h|7d|30d` — Error volume time-series, open incidents by severity, MTTR
- `GET /api/v1/orgs/{org_id}/metrics/ai?range=24h|7d|30d` — AI p50/p95 latency, daily token consumption vs. budget, rate-limit/error counts
- `GET /api/v1/orgs/{org_id}/events/stream` — **SSE stream** pushing `incident.created`, `incident.updated`, `triage.started`, `triage.completed`, `triage.failed`
