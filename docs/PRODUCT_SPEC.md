# OpsPilot — Product Specification

## 1. Product Vision

**OpsPilot** is a multi-tenant error monitoring and AI incident triage platform built for software engineering teams. When an application throws exceptions or logs failures, OpsPilot ingests and deduplicates them into incidents, enriches them with similar historical resolutions, and uses Google Gemini to produce a structured root-cause analysis and concrete debugging steps.

**Design Principle:** Build a smaller, rock-solid, end-to-end deployed system with real production engineering habits (multi-tenant isolation, async pipelines, observability, evals, automated tests) rather than 30 half-finished features.

---

## 2. Target Personas

1. **Application Developer (Member)**
   - Integrates OpsPilot SDK or pastes raw stack traces/logs for quick analysis.
   - Investigates assigned incidents, reviews AI root-cause hypotheses and similar past incidents, posts comments, and marks incidents resolved with resolution notes.
2. **Engineering Lead / SRE (Admin / Owner)**
   - Creates organizations and projects, manages team memberships and RBAC roles, generates/rotates project API keys.
   - Configures error spike alert rules (webhooks) and monitors error rates, MTTR, and AI quota/latency via the observability dashboard.

---

## 3. Scope Boundaries: MVP vs. Phase 2

To ship a polished, portfolio-ready product without scope creep, features are strictly split into **MVP (Core Release)** and **Phase 2 (Post-MVP Extensions)**.

### MVP (Must-Have for v1.0)
- **Auth & Multi-Tenancy:** Email/password signup & login (JWT + HttpOnly refresh token), Organizations, Projects, RBAC (`owner`, `admin`, `member`), strict tenant isolation.
- **Project API Keys:** Create, list (prefix only), revoke, and rotate `op_live_*` ingestion keys with per-key rate limiting.
- **Error Ingestion (2 Entry Points):**
  1. Programmatic HTTP ingestion API (`POST /api/v1/ingest/errors`) + lightweight Python SDK (`sdk/python`).
  2. UI manual upload / paste ("Analyze Log / Stack Trace") for instant demos without wiring an external service.
- **Deduplication & Incident Management:**
  - Deterministic fingerprinting groups identical errors into one `Incident` with occurrence counts, `first_seen`, and `last_seen`.
  - Status workflow: `open → investigating → resolved` (auto-reopens on regression if error recurs after resolution).
  - Assignment, comments, resolution summary, and immutable audit trail.
- **Async AI Investigation Pipeline (Free Gemini Tier):**
  - Automatic PII/secret redaction prior to AI calls.
  - Strict Pydantic JSON output: title, severity, probable root cause, confidence score, evidence bullets, recommended actions, and plain-English summary.
  - Runs automatically **once per newly created incident** (and on-demand via "Re-analyze") to conserve free API quota.
  - Graceful fallback state when Gemini is rate-limited (`429`) or unavailable.
- **Similar Past Incidents (Hybrid Search):**
  - PostgreSQL full-text search + `pgvector` cosine similarity surfaces top-3 related historical incidents and how they were resolved.
- **Real-Time Updates (SSE):**
  - Live incident feed and real-time status streaming as background AI triage progresses (`queued → analyzing → completed`).
- **Monitoring & AI Observability Dashboard:**
  - Error volume over time, open incidents by severity, service/environment filters.
  - Built-in `/metrics` view: AI latency (p50/p95), daily Gemini token usage vs. free-tier budget, error/rate-limit counts.
- **Alerting:**
  - Simple threshold rules (e.g., `> N events in M minutes` or `new critical incident`) dispatching signed JSON webhooks (compatible with Slack, Discord, or custom endpoints).
- **Seeded Demo Mode:**
  - One-command realistic seed dataset (sample org, projects, 20+ incidents across environments, historical resolutions, and pre-computed AI analyses) so reviewers can explore the live app immediately without burning AI quota.

### Phase 2 (Stretch / Post-v1.0)
- **"Ask OpsPilot" Tool-Calling Q&A:** Natural-language incident assistant backed by controlled backend read tools (`get_incidents`, `get_service_metrics`, `search_similar`).
- **Deployment Tracking:** Explicit `POST /api/v1/deployments` markers overlaid on error-rate charts and passed to AI triage context.
- **GitHub PR Diff / Commit Link Enrichment:** Attach recent commit context to incidents.
- **Email Alert Delivery & Digest Summaries** (via Resend/SMTP free tier).
- **Data Retention Policies:** Scheduled Celery beat job archiving old `error_events`.

---

## 4. Core User Flows

### Flow A: Automated Error Ingestion → AI Triage
1. Client app catches an unhandled exception and calls `opspilot.capture_exception(exc)` (or hits `POST /api/v1/ingest/errors`).
2. FastAPI validates `X-API-Key`, checks per-key Redis rate limit, and returns `202 Accepted` with `{event_id, incident_id, status}` immediately (non-blocking).
3. Service scrubs secrets/PII, computes fingerprint, inserts `error_event`, and upserts `incident` (incrementing `occurrence_count`).
4. If the incident is **new** (or lacks an AI analysis), FastAPI enqueues a Celery task `analyze_incident(incident_id)`.
5. Worker retrieves top-3 similar historical incidents via `pgvector`, calls Gemini (respecting global Redis token bucket), validates JSON via Pydantic, saves `ai_analysis` + `ai_usage_log` + incident embedding, and publishes an SSE event over Redis Pub/Sub.
6. Connected Next.js dashboard updates live with the new incident and completed AI triage card.

### Flow B: Manual Stack Trace / Log Paste (Instant Demo Flow)
1. Engineer opens **Quick Analyze** in Next.js, selects a project + environment, and pastes a raw stack trace or log snippet.
2. Backend runs the exact same redaction → ingestion → async triage pipeline and streams progress (`Redacting → Finding similar incidents → Analyzing with Gemini → Done`) via SSE.
3. Engineer views structured root cause, supporting evidence, similar past incidents, and debugging checklist.

### Flow C: Incident Resolution & Institutional Memory
1. Engineer assigns an incident to themselves, moves status to `investigating`, and adds comments.
2. Once fixed, engineer marks status `resolved` and enters a short **Resolution Note** (e.g., *"Increased SQLAlchemy pool_size from 5 to 20 and fixed leaked session in webhook handler"*).
3. Backend re-embeds the incident + resolution note into `pgvector` and records an `audit_log` entry.
4. Future similar failures automatically surface this resolved incident and its fix.

---

## 5. Non-Functional Requirements

| Category | Requirement |
| --- | --- |
| **Cost** | $0/month across local dev, CI, AI inference, and cloud deployment |
| **Tenant Isolation** | Zero cross-organization data leakage; enforced at dependency/query level and verified by integration tests |
| **Ingestion Latency** | `POST /api/v1/ingest/errors` returns `202 Accepted` in < 150ms (AI work never blocks HTTP ingestion) |
| **Resilience** | Gemini outages or `429` rate limits never fail error ingestion or incident creation |
| **Privacy & Safety** | Secrets (API keys, Bearer tokens, DB URLs, passwords) and PII (emails) redacted before storage/LLM calls |
| **Testability** | Full test suite runs locally and in CI with `AI_PROVIDER=mock` (0 external API calls, deterministic results) |
| **Accessibility & UX** | Responsive layout, keyboard-accessible controls, explicit loading/empty/error/degraded-AI states |
