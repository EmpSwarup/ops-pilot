# OpsPilot

**AI-Powered Error Monitoring & Incident Triage Platform**

OpsPilot is a production-style, multi-tenant full-stack observability and incident management platform—combining the core workflows of **Sentry**, **PagerDuty**, and an **AI SRE triage assistant**—engineered to run end-to-end on **$0/month free-tier infrastructure** (including the free Google Gemini API tier).

> **Status:** Planning & specification complete. Ready for Phase 1 implementation.

---

## Why OpsPilot?

Instead of another generic AI chat wrapper, OpsPilot embeds LLM reasoning directly into a real engineering workflow:

1. **Ingest & Deduplicate:** Applications send exceptions via a lightweight Python SDK, REST API, or manual stack-trace paste. OpsPilot validates project API keys, scrubs secrets/PII, fingerprints errors, and groups duplicates into a single incident.
2. **Async AI Root-Cause Triage:** A background worker gathers the stack trace, error frequency, and semantically similar past incidents (`pgvector` hybrid search), then calls Google Gemini with strict Pydantic structured outputs—**once per error group** (or on demand) to stay well within free-tier quotas.
3. **Real-Time Incident Workflow:** Teams receive live Server-Sent Events (SSE) updates, assign owners, transition status (`open → investigating → resolved`), collaborate via comments, and get webhook alerts on error spikes.
4. **Built-In Observability & Evals:** Ships with structured JSON logging + correlation IDs, OpenTelemetry instrumentation, optional Prometheus/Grafana stack, a built-in AI latency/token quota dashboard, and a labelled evaluation suite to measure triage accuracy.

---

## Architecture Overview

```mermaid
flowchart LR
    SDK["App / Python SDK / Manual Upload"] -->|"POST /api/v1/ingest/errors (API Key)"| API["FastAPI Backend"]
    Web["Next.js Frontend"] <-->|"REST + SSE"| API

    API --> PG[("PostgreSQL 16 + pgvector")]
    API --> Redis[("Redis (Broker, Cache, Rate Limit, Pub/Sub)")]

    Redis --> Worker["Celery Async Worker"]
    Worker --> PG
    Worker -->|"Redacted Context + Strict JSON Schema"| Gemini["Google Gemini API (Free Tier)"]
    Worker -->|"Threshold Spikes"| Webhook["Alert Webhooks (Slack/Discord/Email)"]
    Worker -->|"Live Status Event"| Redis

    API -.-> Obs["Observability: structlog · OpenTelemetry · Sentry · Prometheus/Grafana"]
    Worker -.-> Obs
```

---

## Tech Stack (100% Free-Tier Friendly)

| Layer | Technology |
| --- | --- |
| **Frontend** | Next.js (App Router), TypeScript, Tailwind CSS, shadcn/ui, TanStack Query, Recharts, React Hook Form + Zod |
| **Backend** | FastAPI, Python 3.12+, Pydantic v2, SQLAlchemy 2.0 (async), Alembic, Celery |
| **Database & Cache** | PostgreSQL 16 + `pgvector` (hybrid full-text + vector similarity), Redis |
| **AI (Free Tier)** | Google Gemini (`google-genai` SDK: `gemini-2.5-flash` + `gemini-embedding-001`), mock provider for CI/tests |
| **Real-Time** | Server-Sent Events (SSE) backed by Redis Pub/Sub |
| **Observability** | `structlog` (JSON + `X-Request-ID`), OpenTelemetry, Sentry (free tier), Prometheus + Grafana (optional Docker profile) |
| **Testing & Quality** | Pytest + HTTPX, Vitest + React Testing Library, Playwright (E2E), k6 (load), Ruff, ESLint |
| **Infra & CI/CD** | Docker, Docker Compose, GitHub Actions |

---

## Documentation

All design documents and implementation specifications live in [`docs/`](docs/):

| Document | Contents |
| --- | --- |
| [PRODUCT_SPEC.md](docs/PRODUCT_SPEC.md) | Product vision, user personas, MVP vs Phase 2 scope, core user flows, non-functional requirements |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Modular monolith design, repository layout, data flows, ADRs, observability & $0 deployment blueprint |
| [DATABASE_AND_API.md](docs/DATABASE_AND_API.md) | Multi-tenant PostgreSQL + `pgvector` ER diagram, schema design, REST & SSE API contracts, auth & RBAC |
| [AI_PIPELINE.md](docs/AI_PIPELINE.md) | Free-tier Gemini strategy, PII/secret redaction, Pydantic schemas, hybrid search (RRF), rate limiting, eval harness |
| [ROADMAP_AND_TESTING.md](docs/ROADMAP_AND_TESTING.md) | 6-phase build plan with acceptance criteria, test pyramid, CI/CD workflow, CV-ready metrics checklist |

---

## Target Repository Structure

```text
OpsPilot/
├── docs/                  # Product, architecture, schema/API, AI pipeline, and roadmap specs
├── frontend/              # Next.js App Router web application
├── backend/               # FastAPI modular monolith + Celery workers
├── sdk/python/            # Lightweight installable Python ingestion SDK
├── evals/                 # Labelled incident test cases + AI triage evaluation runner
├── infra/                 # Dockerfiles, Nginx, Prometheus & Grafana configs
├── .github/workflows/     # GitHub Actions CI/CD pipelines
├── docker-compose.yml     # Single-command local dev stack
└── README.md
```

---

## Quick Start (Planned)

Once Phase 1 scaffolding is complete, the full local stack will start with a single command:

```bash
cp .env.example .env
# Add your free GEMINI_API_KEY (or set AI_PROVIDER=mock for offline dev)
docker compose up --build

# Optional: include local Prometheus + Grafana monitoring stack
docker compose --profile monitoring up --build
```
