from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, or_, select, text, update
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.models.incident import AuditLog, ErrorEvent, Incident, IncidentComment


def _escape_like(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


class AuditLogRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def create(
        self,
        *,
        organization_id: UUID,
        actor_id: UUID | None,
        action: str,
        resource_type: str,
        resource_id: UUID,
        metadata: dict[str, Any] | None = None,
    ) -> AuditLog:
        entry = AuditLog(
            organization_id=organization_id,
            actor_id=actor_id,
            action=action,
            resource_type=resource_type,
            resource_id=resource_id,
            meta=metadata or {},
        )
        self.db.add(entry)
        await self.db.flush()
        return entry

    async def list_by_org(
        self,
        organization_id: UUID,
        *,
        resource_type: str | None = None,
        resource_id: UUID | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> tuple[list[AuditLog], int]:
        filters = [AuditLog.organization_id == organization_id]
        if resource_type:
            filters.append(AuditLog.resource_type == resource_type)
        if resource_id:
            filters.append(AuditLog.resource_id == resource_id)

        total_stmt = select(func.count(AuditLog.id)).where(*filters)
        total = int((await self.db.execute(total_stmt)).scalar_one())

        items_stmt = (
            select(AuditLog)
            .options(joinedload(AuditLog.actor))
            .where(*filters)
            .order_by(AuditLog.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
        items = list((await self.db.execute(items_stmt)).scalars().all())
        return items, total


class IncidentRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def upsert_atomic(
        self,
        *,
        organization_id: UUID,
        project_id: UUID,
        fingerprint: str,
        title: str,
        service_name: str,
        environment: str,
        occurred_at: datetime,
    ) -> tuple[UUID, str, str, bool]:
        now = datetime.now(UTC)
        stmt = (
            pg_insert(Incident)
            .values(
                organization_id=organization_id,
                project_id=project_id,
                fingerprint=fingerprint,
                title=title,
                service_name=service_name,
                environment=environment,
                severity="medium",
                status="open",
                triage_status="pending",
                occurrence_count=1,
                first_seen_at=occurred_at,
                last_seen_at=occurred_at,
                created_at=now,
                updated_at=now,
            )
            .on_conflict_do_update(
                constraint="uq_incidents_project_env_fp",
                set_={
                    "occurrence_count": Incident.occurrence_count + 1,
                    "last_seen_at": func.greatest(Incident.last_seen_at, occurred_at),
                    "updated_at": now,
                },
            )
            .returning(
                Incident.id,
                Incident.status,
                Incident.triage_status,
                text("(xmax = 0) AS is_new"),
            )
        )
        row = (await self.db.execute(stmt)).one()
        return row[0], str(row[1]), str(row[2]), bool(row[3])

    async def reopen_if_resolved(self, organization_id: UUID, incident_id: UUID) -> bool:
        stmt = (
            update(Incident)
            .where(
                Incident.organization_id == organization_id,
                Incident.id == incident_id,
                Incident.status == "resolved",
            )
            .values(status="open", resolved_at=None, updated_at=datetime.now(UTC))
            .returning(Incident.id)
        )
        return (await self.db.execute(stmt)).scalar_one_or_none() is not None

    async def list_by_org(
        self,
        organization_id: UUID,
        *,
        project_id: UUID | None = None,
        status: str | None = None,
        severity: str | None = None,
        environment: str | None = None,
        service_name: str | None = None,
        q: str | None = None,
        date_from: datetime | None = None,
        date_to: datetime | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[Incident], int]:
        filters = [Incident.organization_id == organization_id]
        if project_id:
            filters.append(Incident.project_id == project_id)
        if status:
            filters.append(Incident.status == status)
        if severity:
            filters.append(Incident.severity == severity)
        if environment:
            filters.append(Incident.environment == environment)
        if service_name:
            filters.append(Incident.service_name == service_name)
        if q and q.strip():
            pattern = f"%{_escape_like(q.strip())}%"
            filters.append(
                or_(
                    Incident.title.ilike(pattern, escape="\\"),
                    Incident.service_name.ilike(pattern, escape="\\"),
                )
            )
        if date_from:
            filters.append(Incident.last_seen_at >= date_from)
        if date_to:
            filters.append(Incident.last_seen_at <= date_to)

        total_stmt = select(func.count(Incident.id)).where(*filters)
        total = int((await self.db.execute(total_stmt)).scalar_one())

        items_stmt = (
            select(Incident)
            .where(*filters)
            .order_by(Incident.last_seen_at.desc(), Incident.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
        items = list((await self.db.execute(items_stmt)).scalars().all())
        return items, total

    async def get_by_id(
        self,
        organization_id: UUID,
        incident_id: UUID,
        *,
        with_assignee: bool = False,
    ) -> Incident | None:
        stmt = select(Incident).where(
            Incident.organization_id == organization_id,
            Incident.id == incident_id,
        )
        if with_assignee:
            stmt = stmt.options(joinedload(Incident.assignee)).execution_options(
                populate_existing=True
            )
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def list_comments(
        self, organization_id: UUID, incident_id: UUID
    ) -> list[IncidentComment]:
        stmt = (
            select(IncidentComment)
            .options(joinedload(IncidentComment.author))
            .where(
                IncidentComment.organization_id == organization_id,
                IncidentComment.incident_id == incident_id,
            )
            .order_by(IncidentComment.created_at.asc())
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def add_comment(
        self,
        *,
        organization_id: UUID,
        incident_id: UUID,
        author_id: UUID,
        body: str,
    ) -> IncidentComment:
        comment = IncidentComment(
            organization_id=organization_id,
            incident_id=incident_id,
            author_id=author_id,
            body=body,
        )
        self.db.add(comment)
        await self.db.flush()
        return comment


class ErrorEventRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get_by_idempotency_key(
        self,
        organization_id: UUID,
        project_id: UUID,
        idempotency_key: str,
    ) -> tuple[ErrorEvent, Incident] | None:
        stmt = (
            select(ErrorEvent, Incident)
            .join(Incident, Incident.id == ErrorEvent.incident_id)
            .where(
                ErrorEvent.organization_id == organization_id,
                ErrorEvent.project_id == project_id,
                ErrorEvent.idempotency_key == idempotency_key,
            )
        )
        row = (await self.db.execute(stmt)).one_or_none()
        if row is None:
            return None
        return row[0], row[1]

    async def create(
        self,
        *,
        organization_id: UUID,
        project_id: UUID,
        incident_id: UUID,
        error_type: str,
        message: str,
        stack_trace: str | None,
        raw_log: str | None,
        service_name: str,
        environment: str,
        release: str | None,
        request_context: dict[str, Any],
        tags: dict[str, Any],
        redaction_count: int,
        idempotency_key: str | None,
        occurred_at: datetime,
    ) -> ErrorEvent:
        event = ErrorEvent(
            organization_id=organization_id,
            project_id=project_id,
            incident_id=incident_id,
            error_type=error_type,
            message=message,
            stack_trace=stack_trace,
            raw_log=raw_log,
            service_name=service_name,
            environment=environment,
            release=release,
            request_context=request_context,
            tags=tags,
            redaction_count=redaction_count,
            idempotency_key=idempotency_key,
            occurred_at=occurred_at,
        )
        self.db.add(event)
        await self.db.flush()
        return event

    async def list_by_incident(
        self,
        organization_id: UUID,
        incident_id: UUID,
        *,
        limit: int = 20,
        offset: int = 0,
    ) -> tuple[list[ErrorEvent], int]:
        filters = [
            ErrorEvent.organization_id == organization_id,
            ErrorEvent.incident_id == incident_id,
        ]
        total_stmt = select(func.count(ErrorEvent.id)).where(*filters)
        total = int((await self.db.execute(total_stmt)).scalar_one())

        items_stmt = (
            select(ErrorEvent)
            .where(*filters)
            .order_by(ErrorEvent.occurred_at.desc(), ErrorEvent.created_at.desc())
            .limit(limit)
            .offset(offset)
        )
        items = list((await self.db.execute(items_stmt)).scalars().all())
        return items, total

    async def list_recent(
        self,
        organization_id: UUID,
        incident_id: UUID,
        *,
        limit: int = 10,
    ) -> list[ErrorEvent]:
        items, _ = await self.list_by_incident(
            organization_id, incident_id, limit=limit, offset=0
        )
        return items
