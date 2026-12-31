# OpsPilot — AI Triage Pipeline & Evaluation Specification

## 1. Design Goals (Free-Tier Production Engineering)

Running on the **Google Gemini API Free Tier** requires deliberate engineering so the app stays reliable, safe, and within quota:

1. **Never call AI synchronously on ingestion:** Error ingestion always returns `202 Accepted`; AI runs asynchronously in Celery.
2. **Quota discipline:** Trigger AI automatically **only once per newly fingerprinted incident** (not on every duplicate event), with an explicit rate-limited "Re-analyze" button for updates.
3. **Zero secret leakage:** Free-tier Gemini prompts may be used by Google to improve products. Every payload passes through a deterministic secret/PII redactor **before** storage or LLM transmission.
4. **Provider abstraction + deterministic mock mode:** All AI calls go through an `AIProvider` interface (`GeminiProvider` in production, `MockAIProvider` in tests/CI/offline dev).
5. **Measured quality:** A 25+ case labelled evaluation harness (`evals/`) validates JSON schema compliance and root-cause accuracy before prompt changes ship.

---

## 2. Secret & PII Redaction Pipeline

Before an error event is saved or sent to Gemini, `RedactionService` scans `message`, `stack_trace`, `raw_log`, `request_context`, and `tags` and replaces matches with typed placeholders while incrementing `redaction_count`:

| Pattern Category | Placeholder | Examples Caught |
| --- | --- | --- |
| Authorization / Bearer / JWT | `[REDACTED_TOKEN]` | `Bearer eyJ...`, `eyJhbGci...` |
| Cloud & API Keys | `[REDACTED_API_KEY]` | `AKIA...`, `sk-...`, `AIza...`, `op_live_...`, `ghp_...` |
| Database / Connection URLs | `[REDACTED_CONN_STRING]` | `postgres://user:pass@host/db`, `redis://:pass@host` |
| Key-value secrets | `[REDACTED_SECRET]` | `password=...`, `secret=...`, `api_key=...`, `token=...` |
| Email addresses | `[REDACTED_EMAIL]` | `alice@example.com` |
| Credit card / IPv4 (optional) | `[REDACTED_PII]` | Sensitive headers (`Cookie`, `Set-Cookie`, `X-Api-Key`) stripped entirely |

---

## 3. Fingerprinting & Deduplication

Before calling AI, `FingerprintService` groups duplicate errors deterministically:

1. Normalize dynamic values out of the error message (UUIDs, numeric IDs, hex addresses, timestamps, IP addresses).
2. Extract the top 3 **in-app** stack frames (file path + function name, ignoring line numbers that drift slightly if needed, or keeping file + function).
3. Compute `SHA-256(f"{project_id}:{service_name}:{error_type}:{normalized_frames_or_message}")`.
4. Upsert into `incidents` using PostgreSQL `INSERT ... ON CONFLICT (project_id, environment, fingerprint) DO UPDATE` to guarantee atomic deduplication even under concurrent spikes.

---

## 4. Provider Abstraction & Free Gemini Models

```python
class AIProvider(Protocol):
    async def analyze_incident(self, context: TriageContext) -> TriageResult: ...
    async def embed_text(self, text: str) -> EmbeddingResult: ...
```

- **Default Models (env-configurable):**
  - `GEMINI_TRIAGE_MODEL=gemini-2.5-flash` (fallback option: `gemini-2.5-flash-lite` if higher RPM is needed on the user's AI Studio quota)
  - `GEMINI_EMBEDDING_MODEL=gemini-embedding-001` with `output_dimensionality=768` (compact, fast HNSW index in `pgvector`)
- **SDK:** Official `google-genai` Python SDK (`from google import genai`).
- **Mock Provider (`AI_PROVIDER=mock`):** Returns deterministic, realistic Pydantic-valid `TriageResult` objects and deterministic unit-norm 768-dim vectors so CI, Playwright E2E, and local development run with **0 quota usage**.

---

## 5. Structured Output Contract & Versioned Prompts

Prompts live as versioned files under `backend/app/ai/prompts/` (e.g., `triage_v1.py`) and every `ai_analyses` row records `prompt_version` and `model_name`.

### Strict Pydantic Output Schema

```python
class TriageOutput(BaseModel):
    title: str = Field(max_length=120)
    suggested_severity: Literal["critical", "high", "medium", "low"]
    probable_root_cause: str = Field(max_length=500)
    confidence: float = Field(ge=0.0, le=1.0)
    evidence: list[str] = Field(min_length=1, max_length=6)
    recommended_actions: list[str] = Field(min_length=1, max_length=6)
    summary: str = Field(max_length=600)
```

Gemini is invoked with `response_mime_type="application/json"` and `response_schema=TriageOutput`, then re-validated with Pydantic on receipt. Any malformed response triggers a single repair retry before falling back gracefully.

### Context Assembled for Triage
To keep token usage tight (~800–1,500 input tokens per triage):
- Incident metadata (`service_name`, `environment`, `occurrence_count`, `first_seen_at`, `last_seen_at`).
- Representative error (`error_type`, `message`, truncated top 40 lines of redacted `stack_trace`, redacted `request_context`).
- Up to **3 similar resolved historical incidents** (title + resolution note + similarity score) retrieved via hybrid search.

---

## 6. Hybrid Similarity Search (`pgvector` + Full-Text RRF)

OpsPilot combines **keyword precision** (exact error codes like `ECONNREFUSED`, `SQLSTATE 53300`) with **semantic recall** (*"payments timing out under load"*):

1. **Vector Search:** Cosine distance (`<=>`) against `incidents.embedding` filtered strictly by `organization_id = :org_id`.
2. **Full-Text Search:** PostgreSQL `ts_rank_cd(search_vector, websearch_to_tsquery('english', :query))` filtered by `organization_id = :org_id`.
3. **Reciprocal Rank Fusion (RRF):**
   $$\text{score}(d) = \frac{1}{k + \text{rank}_{\text{vec}}(d)} + \frac{1}{k + \text{rank}_{\text{fts}}(d)} \quad (k = 60)$$
4. When an incident is marked `resolved` with a `resolution_note`, a background task regenerates its embedding (`title + error_type + root_cause + resolution_note`) so future incidents inherit the verified fix.

---

## 7. Rate Limiting, Retries & Graceful Degradation

Because Gemini free-tier limits (RPM / RPD / TPM) vary by account and model:

1. **Global & Per-Org Redis Token Bucket:** Configurable via env vars (`AI_MAX_RPM=10`, `AI_MAX_RPD=200`).
2. **Celery Retry with Exponential Backoff + Jitter:** On `429 RESOURCE_EXHAUSTED` or transient `5xx`, retry up to 3 times (`15s → 45s → 120s`) without blocking ingestion.
3. **Graceful UI Fallback:** If retries exhaust or quota is reached:
   - `incident.triage_status` becomes `failed`.
   - `ai_usage_logs` logs `status='rate_limited'` or `'error'`.
   - UI still displays full stack trace, occurrence timeline, and similar incidents via keyword search, plus a clean banner: *"AI triage paused due to rate limit — Retry manually."*

---

## 8. Evaluation Harness (`evals/`)

To verify AI quality objectively (and produce a concrete, verifiable CV metric):

- **`evals/dataset.jsonl`:** 25 labelled synthetic production incidents spanning common failure modes (DB connection pool exhaustion, N+1/timeout, Redis OOM, null dereference, expired JWT/TLS cert, upstream 429, bad JSON serialization, disk/memory pressure, DNS failure, deadlock).
- Each test case includes:
  - Input error payload + stack trace
  - Expected severity band (e.g., `["critical", "high"]`)
  - Required root-cause concept keywords / rubric
  - Secret strings intentionally injected to verify **100% redaction rate**
- **`evals/run_eval.py`:** Runs the dataset against the configured prompt version and outputs:
  - JSON schema validity rate (target: 100%)
  - Secret redaction pass rate (target: 100%)
  - Severity accuracy & root-cause match accuracy
  - Mean / p95 latency and average tokens per incident
  - Results saved as a versioned markdown/JSON report so prompt iterations (`v1` → `v2`) can be compared objectively.
