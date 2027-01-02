import re
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.repositories.incidents import (
    AuditLogRepository,
    ErrorEventRepository,
    IncidentRepository,
)
from app.repositories.projects import ApiKeyRepository, ProjectRepository
from app.schemas.incidents import AnalyzeRawRequest, IngestErrorRequest, IngestErrorResponse
from app.services.fingerprint import FingerprintService
from app.services.redactor import RedactionService

_EXCEPTION_LINE_RE = re.compile(
    r"^\s*([A-Za-z_][\w.]*(?:Error|Exception|Interrupt|Exit|Warning|Failure))(?::\s*(.*))?$"
)


def parse_raw_error(
    *,
    raw_log: str | None,
    stack_trace: str | None,
    message: str | None,
    error_type: str | None,
) -> tuple[str, str]:
    source = stack_trace or raw_log or ""
    lines = [line.strip() for line in source.splitlines() if line.strip()]

    extracted_type = error_type.strip() if error_type and error_type.strip() else None
    extracted_msg = message.strip() if message and message.strip() else None

    if not extracted_type or not extracted_msg:
        # Check last line first (Python tracebacks) then first line (JS/Node errors)
        candidates = ([lines[-1], lines[0]] if len(lines) > 1 else lines)
        for line in candidates:
            match = _EXCEPTION_LINE_RE.match(line)
            if match:
                extracted_type = extracted_type or match.group(1)
                if not extracted_msg:
                    extracted_msg = (match.group(2) or "").strip() or line
                break

    final_type = (extracted_type or "RawLogError")[:255]
    fallback_msg = lines[0][:500] if lines else final_type
    final_msg = (extracted_msg or fallback_msg)[:10000]
    return final_type, final_msg


def _ensure_utc(dt: datetime | None) -> datetime:
    if dt is None:
        return datetime.now(UTC)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


class IngestionService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.incidents = IncidentRepository(db)
        self.events = ErrorEventRepository(db)
        self.audit = AuditLogRepository(db)
        self.projects = ProjectRepository(db)
        self.keys = ApiKeyRepository(db)

    async def ingest_error(
        self,
        *,
        organization_id: UUID,
        project_id: UUID,
        payload: IngestErrorRequest,
        idempotency_key: str | None = None,
        api_key_id: UUID | None = None,
        actor_id: UUID | None = None,
    ) -> IngestErrorResponse:
        clean_idem = (
            idempotency_key.strip() if idempotency_key and idempotency_key.strip() else None
        )
        if clean_idem and len(clean_idem) > 128:
            raise AppError(422, "VALIDATION_ERROR", "Idempotency-Key must be <= 128 characters.")

        if clean_idem:
            existing = await self.events.get_by_idempotency_key(
                organization_id, project_id, clean_idem
            )
            if existing is not None:
                ev, inc = existing
                return IngestErrorResponse(
                    event_id=ev.id,
                    incident_id=inc.id,
                    is_new_incident=False,
                    triage_status=inc.triage_status,  # type: ignore[arg-type]
                    redactions_applied=ev.redaction_count,
                )

        redacted = RedactionService.redact_payload(
            message=payload.message,
            stack_trace=payload.stack_trace,
            raw_log=payload.raw_log,
            request_context=payload.request_context,
            tags=payload.tags,
        )

        occurred_at = _ensure_utc(payload.occurred_at)
        fingerprint = FingerprintService.compute_fingerprint(
            project_id=project_id,
            service_name=payload.service_name,
            error_type=payload.error_type,
            message=redacted.message,
            stack_trace=redacted.stack_trace,
        )
        first_line = (redacted.message.splitlines() or [payload.error_type])[0].strip()
        title = f"{payload.error_type}: {first_line}"[:200]

        try:
            incident_id, current_status, triage_status, is_new = await self.incidents.upsert_atomic(
                organization_id=organization_id,
                project_id=project_id,
                fingerprint=fingerprint,
                title=title,
                service_name=payload.service_name,
                environment=payload.environment,
                occurred_at=occurred_at,
            )

            if not is_new and current_status == "resolved":
                reopened = await self.incidents.reopen_if_resolved(organization_id, incident_id)
                if reopened:
                    await self.audit.create(
                        organization_id=organization_id,
                        actor_id=actor_id,
                        action="incident.reopened",
                        resource_type="incident",
                        resource_id=incident_id,
                        metadata={"reason": "new_error_occurrence"},
                    )

            event = await self.events.create(
                organization_id=organization_id,
                project_id=project_id,
                incident_id=incident_id,
                error_type=payload.error_type,
                message=redacted.message,
                stack_trace=redacted.stack_trace,
                raw_log=redacted.raw_log,
                service_name=payload.service_name,
                environment=payload.environment,
                release=payload.release,
                request_context=redacted.request_context,
                tags=redacted.tags,
                redaction_count=redacted.redaction_count,
                idempotency_key=clean_idem,
                occurred_at=occurred_at,
            )

            if api_key_id is not None:
                await self.keys.touch_last_used(organization_id, api_key_id)

            await self.db.commit()
        except IntegrityError as exc:
            await self.db.rollback()
            if clean_idem:
                existing = await self.events.get_by_idempotency_key(
                    organization_id, project_id, clean_idem
                )
                if existing is not None:
                    ev, inc = existing
                    return IngestErrorResponse(
                        event_id=ev.id,
                        incident_id=inc.id,
                        is_new_incident=False,
                        triage_status=inc.triage_status,  # type: ignore[arg-type]
                        redactions_applied=ev.redaction_count,
                    )
            raise exc

        return IngestErrorResponse(
            event_id=event.id,
            incident_id=incident_id,
            is_new_incident=is_new,
            triage_status=triage_status,  # type: ignore[arg-type]
            redactions_applied=redacted.redaction_count,
        )

    async def ingest_raw(
        self,
        *,
        organization_id: UUID,
        project_id: UUID,
        actor_id: UUID,
        payload: AnalyzeRawRequest,
        idempotency_key: str | None = None,
    ) -> IngestErrorResponse:
        project = await self.projects.get_by_id(organization_id, project_id)
        if project is None:
            raise AppError(404, "PROJECT_NOT_FOUND", "Project not found in this organization.")

        error_type, message = parse_raw_error(
            raw_log=payload.raw_log,
            stack_trace=payload.stack_trace,
            message=payload.message,
            error_type=payload.error_type,
        )
        stack_trace = payload.stack_trace or payload.raw_log
        tags: dict[str, Any] = {**payload.tags, "source": "manual_paste"}

        ingest_req = IngestErrorRequest(
            error_type=error_type,
            message=message,
            stack_trace=stack_trace,
            raw_log=payload.raw_log,
            service_name=(payload.service_name or project.slug).strip() or project.slug,
            environment=payload.environment,
            release=payload.release,
            request_context=payload.request_context,
            tags=tags,
        )
        return await self.ingest_error(
            organization_id=organization_id,
            project_id=project_id,
            payload=ingest_req,
            idempotency_key=idempotency_key,
            actor_id=actor_id,
        )
