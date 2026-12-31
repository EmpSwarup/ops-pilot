# OpsPilot — Phased Build Roadmap, Testing & Deployment Plan

## 1. Build Philosophy

Build vertically in **6 focused phases** (~6 weeks part-time). Every phase ends with a runnable, tested vertical slice—never spending weeks building unintegrated boilerplate.

---

## 2. Six-Phase Implementation Roadmap

### Phase 1 — Foundation, Auth & Multi-Tenancy (Week 1)
- **Deliverables:**
  - Monorepo scaffold (`backend/`, `frontend/`, `infra/`, `docker-compose.yml`, `.env.example`).
  - PostgreSQL 16 (`pgvector/pgvector:pg16`) + Redis 7 in Docker Compose.
  - FastAPI app skeleton with `pydantic-settings`, `structlog` JSON logging + `X-Request-ID` middleware, `/health`, `/ready`.
  - Alembic initial migration for `users`, `organizations`, `memberships`, `projects`, `api_keys`.
  - Auth endpoints (`register`, `login`, `refresh`, `logout`, `me`) + RBAC guards + Organization/Project/API Key CRUD.
  - Next.js App Router scaffold (Tailwind, shadcn/ui, TanStack Query, Zod env validation) with Auth pages + Workspace shell.
- **Exit Criteria:**
  - `docker compose up` boots all services cleanly.
  - Integration tests prove Organization A cannot read or mutate Organization B's projects or API keys.

### Phase 2 — Error Ingestion, Redaction & Incident Engine (Week 2)
- **Deliverables:**
  - Alembic migration for `incidents`, `error_events`, `incident_comments`, `audit_logs`.
  - `RedactionService` (secrets/PII scrubbing) + `FingerprintService` (deterministic error grouping).
  - Public `POST /api/v1/ingest/errors` with `X-API-Key` validation, Redis sliding-window rate limiter, `Idempotency-Key` support, and atomic `ON CONFLICT` incident upsert.
  - Manual paste endpoint (`POST .../analyze-raw`) + Incident CRUD (list, filter, detail, status transitions, assign, comments, resolution notes, audit logs).
  - Lightweight Python SDK (`sdk/python`) with `OpsPilotClient.capture_exception()` + FastAPI middleware helper.
- **Exit Criteria:**
  - 10 concurrent identical errors create exactly **1 incident** with `occurrence_count == 10`.
  - Redaction unit tests verify 100% scrubbing of JWTs, API keys, DB URLs, and emails.

### Phase 3 — Frontend Dashboard & Incident Workflows (Week 3)
- **Deliverables:**
  - Main Dashboard: error volume chart (Recharts), open incidents by severity, service/environment filters, recent incident feed.
  - Incident Detail page: formatted stack trace viewer, occurrence timeline, status/assignee controls, comments, resolution modal, audit history.
  - **Quick Analyze** page (paste raw stack trace/log for instant triage).
  - Projects & API Keys management UI (create/revoke keys, copy SDK snippet) + Team Members/RBAC UI.
  - Clean loading skeletons, empty states, and error boundaries throughout.
- **Exit Criteria:**
  - Complete interactive workflow in browser from login → create project → paste/ingest error → investigate → resolve.

### Phase 4 — Async AI Triage, Hybrid Search & SSE Live Updates (Week 4)
- **Deliverables:**
  - Alembic migration for `ai_analyses`, `ai_usage_logs`, `incidents.embedding` (`vector(768)` + HNSW index), and `incidents.search_vector`.
  - `AIProvider` abstraction (`GeminiProvider` via `google-genai` + `MockAIProvider`), versioned `triage_v1` prompt, Pydantic structured output validation.
  - Celery worker tasks: `analyze_incident`, `embed_incident`, with Redis token-bucket rate limiter and exponential backoff on `429`.
  - Hybrid search service (PostgreSQL FTS + `pgvector` cosine similarity fused with RRF) surfacing top-3 similar historical incidents.
  - SSE stream (`GET /api/v1/orgs/{org_id}/events/stream`) backed by Redis Pub/Sub + live Next.js updates (real-time incident feed + triage progress indicator).
  - Built-in `/metrics` AI observability dashboard (p50/p95 latency, daily token usage vs. free budget, rate-limit hits).
- **Exit Criteria:**
  - Ingested error triggers async triage, streams live status to browser, persists structured analysis, and shows similar past incidents.
  - Simulated Gemini `429` error does not fail ingestion and renders clean retry fallback in UI.

### Phase 5 — Alerting, Evals & Full Observability Stack (Week 5)
- **Deliverables:**
  - Alembic migration for `alert_rules` & `alert_deliveries` + Celery webhook dispatcher (HMAC-signed JSON payloads compatible with Slack/Discord/custom webhooks) with cooldown windows.
  - Evaluation harness (`evals/dataset.jsonl` with 25 labelled cases + `evals/run_eval.py` scoring schema validity, redaction rate, severity accuracy, and latency).
  - OpenTelemetry instrumentation (FastAPI, SQLAlchemy, Redis, HTTPX) + Prometheus `/metrics` exporter.
  - Optional `monitoring` Docker Compose profile (Prometheus + pre-provisioned Grafana dashboard JSON) + Sentry SDK wiring.
  - Realistic idempotent `seed.py` script for instant portfolio demos.
- **Exit Criteria:**
  - Eval script runs end-to-end and outputs reproducible benchmark metrics.
  - `docker compose --profile monitoring up` displays live request latency, error rate, and worker metrics in Grafana.

### Phase 6 — Testing Hardening, CI/CD & $0 Cloud Deployment (Week 6)
- **Deliverables:**
  - Backend test suite target: **75–85% meaningful coverage** (unit, API integration, tenant isolation, concurrency, mocked AI fallback).
  - Frontend tests: Vitest + RTL for critical components/forms + **Playwright E2E** (register → create project → ingest error → view AI triage → resolve incident).
  - k6 load test script (`infra/loadtest/ingest.js`) benchmarking ingestion throughput and p95 latency.
  - GitHub Actions CI workflow (Ruff, ESLint, TypeScript check, Pytest with Postgres+Redis services, Vitest, Playwright, Docker build check).
  - Live $0/month deployment (Vercel + Neon/Supabase + Upstash + Render/Free VPS) + README polish (screenshots, measured numbers, 60-second demo GIF).
- **Exit Criteria:**
  - Green CI pipeline on PRs, live deployed demo URL working with seeded data, and real measured metrics recorded in `README.md`.

---

## 3. Testing Strategy

Focus on **high-signal tests** around invariants that actually break in production:

| Layer | Tools | Must-Have Test Scenarios |
| --- | --- | --- |
| **Unit** | Pytest | Error fingerprinting normalization, secret/PII redaction (100% pass), RRF hybrid ranking, severity/alert threshold logic |
| **API & DB Integration** | Pytest + HTTPX (`AsyncClient`) | Auth & refresh rotation, RBAC enforcement, **Org A ≠ Org B isolation**, invalid/revoked API key rejection, concurrent duplicate ingestion (`ON CONFLICT`), idempotency keys |
| **AI Pipeline** | Pytest + `MockAIProvider` | Prompt construction, Pydantic schema validation, `429` retry + graceful fallback, token-bucket enforcement, zero raw secrets sent to provider |
| **AI Quality Eval** | `evals/run_eval.py` | 25 labelled incidents scored against real Gemini Flash (run manually / pre-release, not on every commit) |
| **Frontend Unit** | Vitest + RTL | Login/project forms (Zod validation), incident filters, AI triage card (loading/completed/degraded fallback states) |
| **E2E** | Playwright | Full happy path: register → create project & API key → ingest error → SSE updates UI → resolve with note |
| **Load** | k6 | Sustained ingestion traffic verifying `202 Accepted` latency, rate-limit enforcement, and zero duplicate incidents |

---

## 4. CI/CD Pipeline (GitHub Actions — Free)

```mermaid
flowchart LR
    PR["Push / Pull Request"] --> Lint["Lint & Typecheck (Ruff · ESLint · tsc)"]
    Lint --> BE["Backend Pytest (Postgres+pgvector · Redis · AI_PROVIDER=mock)"]
    Lint --> FE["Frontend Vitest + Build"]
    BE --> E2E["Playwright E2E + Docker Build Check"]
    FE --> E2E
    E2E -->|"main branch only"| Deploy["Deploy (Vercel + Backend Hook) + /ready Check"]
```

---

## 5. CV-Ready Outcomes (Fill Only Measured Numbers)

Once built and measured, OpsPilot directly supports high-signal mid-level full-stack CV bullets:
- *Architected **OpsPilot**, a multi-tenant AI error monitoring & incident management platform (**Next.js, TypeScript, FastAPI, PostgreSQL/pgvector, Redis, Celery**) with RBAC, SSE live streaming, and a Python ingestion SDK.*
- *Engineered a free-tier **Google Gemini** triage pipeline with regex/entropy PII redaction, strict Pydantic structured outputs, Redis token-bucket rate limiting, and hybrid FTS + `pgvector` similarity search achieving **X% accuracy** on a 25-case labelled eval suite.*
- *Implemented full-stack observability (**structlog, OpenTelemetry, Prometheus/Grafana, Sentry**), a built-in AI latency/token dashboard, and **GitHub Actions CI** (**Pytest, Vitest, Playwright, k6**) sustaining **X events/sec** at **Xms p95**.*
