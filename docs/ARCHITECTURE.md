# OpsPilot — System Architecture & ADRs

## 1. Architectural Style: Modular Monolith + Async Worker

OpsPilot uses a **modular monolith** for the FastAPI backend paired with a single **Celery worker process** (using the same codebase and domain services). Microservices would add deployment, networking, and debugging overhead with zero benefit at this scale; clean internal module boundaries preserve clarity and testability.

```mermaid
flowchart TB
    subgraph Client["Client Layer"]
        Next["Next.js App Router (TypeScript)"]
        SDK["OpsPilot Python SDK"]
    end

    subgraph App["FastAPI Modular Monolith"]
        Router["API Routers (/api/v1/* + SSE)"]
        MW["Middleware (Request ID, CORS, Rate Limit, OTel)"]
        Services["Domain Services (Auth, Org, Ingest, Incident, Search, Alert)"]
        AI["AI Service Abstraction (GeminiProvider / MockAIProvider)"]
        Repos["Async Repositories (SQLAlchemy 2.0)"]
    end

    subgraph Async["Background Processing"]
        Celery["Celery Worker (AI Triage, Embeddings, Webhooks)"]
    end

    subgraph Data["Data & Messaging"]
        PG[("PostgreSQL 16 + pgvector")]
        Redis[("Redis 7 (Broker · Rate Limit · Pub/Sub)")]
    end

    subgraph External["External Free-Tier Services"]
        Gemini["Google Gemini API"]
        Sentry["Sentry (Free Tier)"]
        Hooks["Slack / Discord / Custom Webhooks"]
    end

    Next --> MW
    SDK --> MW
    MW --> Router --> Services --> Repos --> PG
    Services --> Redis
    Redis --> Celery
    Celery --> AI --> Gemini
    Celery --> Repos
    Celery --> Hooks
    Celery -->|"SSE Pub/Sub"| Redis
    App -.-> Sentry
    Celery -.-> Sentry
```

---

## 2. Repository & Module Layout

```text
OpsPilot/
├── docs/                          # Product, Architecture, DB/API, AI, and Roadmap specs
├── backend/
│   ├── app/
│   │   ├── main.py                # FastAPI app factory, lifespan, middleware, health checks
│   │   ├── core/                  # Settings (pydantic-settings), logging (structlog), security, OTel, Redis
│   │   ├── db/                    # Async SQLAlchemy engine, session factory, Base, Alembic migrations
│   │   ├── models/                # SQLAlchemy ORM models (12 tables)
│   │   ├── schemas/               # Pydantic v2 request/response DTOs
│   │   ├── repositories/          # Tenant-scoped DB access layer
│   │   ├── services/              # Business logic (auth, ingest, fingerprint, redactor, incident, search, alerts)
│   │   ├── ai/                    # AIProvider interface, GeminiProvider, MockAIProvider, versioned prompts, schemas
│   │   ├── api/
│   │   │   ├── deps.py            # Current user, org RBAC guards, API key auth, DB session
│   │   │   └── v1/                # Versioned route modules (auth, orgs, projects, ingest, incidents, metrics, sse)
│   │   └── workers/               # Celery app & task definitions (triage, embed, alert_dispatch)
│   ├── scripts/
│   │   └── seed.py                # Idempotent demo data seeder
│   ├── tests/                     # Unit, API integration, tenant isolation, AI mock & redaction tests
│   ├── pyproject.toml
│   └── Dockerfile
├── frontend/
│   ├── src/
│   │   ├── app/                   # Next.js App Router pages (auth, dashboard, incidents, projects, metrics, settings)
│   │   ├── components/            # UI primitives (shadcn/ui) + domain components
│   │   ├── lib/                   # Typed API client, SSE hook, auth helpers, Zod schemas
│   │   └── hooks/                 # TanStack Query hooks
│   ├── tests/                     # Vitest + RTL unit/component tests, Playwright E2E
│   └── Dockerfile
├── sdk/
│   └── python/                    # Lightweight `opspilot` package (httpx + FastAPI/WSGI middleware helper)
├── evals/
│   ├── dataset.jsonl              # 25+ labelled error/log test cases with expected root causes & severities
│   └── run_eval.py                # Automated Gemini triage schema & accuracy evaluator
├── infra/
│   ├── monitoring/                # Prometheus config + Grafana provisioned dashboard JSON
│   └── nginx/                     # Reverse proxy config for optional single-VPS deployment
├── .github/workflows/
│   └── ci.yml                     # Lint, typecheck, pytest, vitest, playwright, docker build
├── docker-compose.yml
└── .env.example
```

---

## 3. End-to-End Request & Event Lifecycle

```mermaid
sequenceDiagram
    participant App as Instrumented App / SDK
    participant API as FastAPI (/v1/ingest/errors)
    participant Redis as Redis
    participant DB as Postgres + pgvector
    participant Worker as Celery Worker
    participant Gemini as Gemini API
    participant UI as Next.js (SSE Stream)

    App->>API: POST error payload + X-API-Key + Idempotency-Key
    API->>Redis: Check per-key rate limit & idempotency cache
    API->>API: Scrub secrets/PII & compute fingerprint
    API->>DB: Upsert Incident + Insert ErrorEvent
    alt New Incident (or re-opened)
        API->>Redis: Enqueue analyze_incident(incident_id)
    end
    API-->>App: 202 Accepted {event_id, incident_id}

    Worker->>Redis: Consume analyze_incident
    Worker->>Redis: Publish SSE "triage.started"
    Redis-->>UI: SSE event (status: analyzing)
    Worker->>DB: Fetch events + Hybrid Search top-3 similar resolved incidents
    Worker->>Redis: Acquire Gemini free-tier rate-limit token
    Worker->>Gemini: Structured JSON triage request
    Gemini-->>Worker: Validated JSON root-cause analysis + usage metadata
    Worker->>DB: Save AIAnalysis + AIUsageLog + Incident embedding
    Worker->>Redis: Publish SSE "triage.completed"
    Redis-->>UI: SSE event (AI triage card updates live)
```

---

## 4. Architecture Decision Records (ADRs)

### ADR-01: FastAPI over Django
- **Decision:** Use FastAPI with async SQLAlchemy 2.0 and Pydantic v2.
- **Why:** Native async I/O for SSE streaming and concurrent Gemini/DB calls, automatic OpenAPI 3.1 docs (key for a developer platform), and shared Pydantic models between API validation and Gemini structured JSON outputs.

### ADR-02: Server-Sent Events (SSE) over WebSockets
- **Decision:** Use SSE (`GET /api/v1/orgs/{org_id}/events/stream`) backed by Redis Pub/Sub for live incident updates and AI triage progress.
- **Why:** OpsPilot's real-time updates are server-to-client push notifications. SSE runs over plain HTTP/1.1 & HTTP/2, auto-reconnects natively via `EventSource`, works cleanly behind free-tier proxies (Vercel/Render/Nginx), and eliminates stateful WebSocket connection management complexity.

### ADR-03: PostgreSQL + `pgvector` over a Separate Vector Database
- **Decision:** Store incident embeddings (`vector(768)`) directly in PostgreSQL via `pgvector` alongside relational tables and `tsvector` full-text indexes.
- **Why:** One database to run, migrate, back up, and deploy for free (Neon/Supabase support `pgvector` out of the box). Enables strict tenant-scoped hybrid search (`WHERE organization_id = :org_id`) in a single transactional SQL query—no sync drift between Postgres and an external vector store.

### ADR-04: Celery + Redis for Background Jobs
- **Decision:** Use Celery backed by Redis for AI triage, embedding generation, and webhook alert delivery.
- **Why:** Battle-tested retry/backoff primitives, dead-letter handling, worker health inspection, and high industry recognition. Tasks are written idempotently so retries never create duplicate analyses or duplicate alerts.

### ADR-05: Strict Tenant Scoping by Construction
- **Decision:** Every tenant-owned table includes `organization_id` (indexed). Repository methods require `organization_id: UUID` explicitly rather than fetching solely by primary key.
- **Why:** Prevents IDOR vulnerabilities where a user in Organization A swaps an `incident_id` to read Organization B's data.

---

## 5. Observability & Reliability Design

OpsPilot practices the same observability discipline it provides to users:

1. **Structured JSON Logging (`structlog`)**
   - Every HTTP request gets an `X-Request-ID` (propagated from Next.js → FastAPI → Celery task headers → log lines).
   - Logs emit machine-readable JSON with `request_id`, `organization_id`, `user_id`, `route`, `status_code`, and `duration_ms`.
   - Built-in log processor redacts `authorization`, `x-api-key`, `password`, and token fields.
2. **Distributed Tracing & Metrics (OpenTelemetry + Prometheus + Grafana)**
   - FastAPI, SQLAlchemy, Redis, and HTTPX instrumented via OpenTelemetry SDK.
   - FastAPI exposes `/metrics` in Prometheus exposition format (request count, latency histograms, ingestion rate, Celery task latency, Gemini call errors).
   - `docker-compose.yml` defines an optional `monitoring` profile (`docker compose --profile monitoring up`) that boots Prometheus + pre-provisioned Grafana dashboards without bloating day-to-day local dev.
3. **Exception Tracking (Sentry Free Tier)**
   - Optional `SENTRY_DSN` enables real exception tracking in both Next.js and FastAPI when deployed.
4. **Operational Health Endpoints**
   - `GET /health` — lightweight liveness probe (process up).
   - `GET /ready` — readiness probe verifying PostgreSQL connectivity, Redis ping, and Celery worker heartbeat.

---

## 6. $0/Month Deployment Blueprint

OpsPilot supports **two zero-cost deployment paths**:

| Component | Path A: Managed Free Tiers ($0/mo) | Path B: Single Free VPS (e.g., Oracle Always Free) |
| --- | --- | --- |
| **Frontend (Next.js)** | Vercel Hobby (Free) | Docker Compose + Nginx/Caddy |
| **Backend (FastAPI)** | Render Free Web Service | Docker Compose |
| **Worker (Celery)** | Render Free (or FastAPI in-process fallback flag for single-container free tier) | Docker Compose |
| **PostgreSQL + pgvector** | Neon or Supabase (Free Tier) | Docker (`pgvector/pgvector:pg16`) |
| **Redis** | Upstash Redis (Free Tier) | Docker (`redis:7-alpine`) |
| **AI Inference** | Google AI Studio Free Tier (`gemini-2.5-flash`) | Google AI Studio Free Tier |
| **Monitoring & CI** | Sentry Free + GitHub Actions (Public Repo) | Sentry Free + Self-hosted Prometheus/Grafana + GitHub Actions |

> **Free-Tier Deployment Note:** Because some free PaaS hosts restrict separate background worker containers, backend configuration will include `TASK_EXECUTION_MODE=celery|inline_async` (defaulting to `celery` in Docker/VPS and allowing `inline_async` fallback for single-container free cloud demos).
