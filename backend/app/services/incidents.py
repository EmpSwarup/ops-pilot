from datetime import UTC, datetime
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.identity import User
from app.models.incident import AuditLog, Incident, IncidentComment
from app.repositories.incidents import (
    AuditLogRepository,
    ErrorEventRepository,
    IncidentRepository,
)
from app.repositories.orgs import OrgRepository
from app.schemas.auth import UserSummary
from app.schemas.incidents import (
    AuditLogResponse,
    ErrorEventResponse,
    IncidentCommentResponse,
    IncidentDetailResponse,
    IncidentSummaryResponse,
    PaginatedAuditLogsResponse,
    PaginatedEventsResponse,
    PaginatedIncidentsResponse,
    UpdateIncidentRequest,
)


def _to_comment_response(comment: IncidentComment) -> IncidentCommentResponse:
    return IncidentCommentResponse(
        id=comment.id,
        organization_id=comment.organization_id,
        incident_id=comment.incident_id,
        author_id=comment.author_id,
        author=UserSummary.model_validate(comment.author),
        body=comment.body,
        created_at=comment.created_at,
    )


def _to_audit_response(entry: AuditLog) -> AuditLogResponse:
    return AuditLogResponse(
        id=entry.id,
        organization_id=entry.organization_id,
        actor_id=entry.actor_id,
        actor=UserSummary.model_validate(entry.actor) if entry.actor else None,
        action=entry.action,
        resource_type=entry.resource_type,
        resource_id=entry.resource_id,
        metadata=entry.meta,
        created_at=entry.created_at,
    )


class IncidentService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.incidents = IncidentRepository(db)
        self.events = ErrorEventRepository(db)
        self.orgs = OrgRepository(db)
        self.audit = AuditLogRepository(db)

    async def _require_incident(
        self, organization_id: UUID, incident_id: UUID, *, with_assignee: bool = False
    ) -> Incident:
        incident = await self.incidents.get_by_id(
            organization_id, incident_id, with_assignee=with_assignee
        )
        if incident is None:
            raise AppError(404, "INCIDENT_NOT_FOUND", "Incident not found in this organization.")
        return incident

    async def _build_detail(self, incident: Incident) -> IncidentDetailResponse:
        recent = await self.events.list_recent(incident.organization_id, incident.id, limit=10)
        return IncidentDetailResponse(
            **IncidentSummaryResponse.model_validate(incident).model_dump(),
            assignee=UserSummary.model_validate(incident.assignee) if incident.assignee else None,
            recent_events=[ErrorEventResponse.model_validate(e) for e in recent],
        )

    async def list_incidents(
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
    ) -> PaginatedIncidentsResponse:
        items, total = await self.incidents.list_by_org(
            organization_id,
            project_id=project_id,
            status=status,
            severity=severity,
            environment=environment,
            service_name=service_name,
            q=q,
            date_from=date_from,
            date_to=date_to,
            limit=limit,
            offset=offset,
        )
        return PaginatedIncidentsResponse(
            items=[IncidentSummaryResponse.model_validate(i) for i in items],
            total=total,
            limit=limit,
            offset=offset,
        )

    async def get_incident(
        self, organization_id: UUID, incident_id: UUID
    ) -> IncidentDetailResponse:
        incident = await self._require_incident(organization_id, incident_id, with_assignee=True)
        return await self._build_detail(incident)

    async def update_incident(
        self,
        *,
        organization_id: UUID,
        incident_id: UUID,
        actor_id: UUID,
        payload: UpdateIncidentRequest,
    ) -> IncidentDetailResponse:
        incident = await self._require_incident(organization_id, incident_id, with_assignee=True)
        fields = payload.model_fields_set
        changes: dict[str, Any] = {}
        old_status = incident.status

        if "status" in fields and payload.status is not None and payload.status != incident.status:
            incident.status = payload.status
            if payload.status == "resolved":
                incident.resolved_at = datetime.now(UTC)
            elif old_status == "resolved":
                incident.resolved_at = None
            changes["status"] = {"from": old_status, "to": payload.status}

        if (
            "severity" in fields
            and payload.severity is not None
            and payload.severity != incident.severity
        ):
            changes["severity"] = {"from": incident.severity, "to": payload.severity}
            incident.severity = payload.severity

        if "assignee_id" in fields and payload.assignee_id != incident.assignee_id:
            if payload.assignee_id is not None:
                membership = await self.orgs.get_membership(organization_id, payload.assignee_id)
                if membership is None:
                    raise AppError(
                        400,
                        "INVALID_ASSIGNEE",
                        "Assignee must be a member of this organization.",
                    )
            changes["assignee_id"] = {
                "from": str(incident.assignee_id) if incident.assignee_id else None,
                "to": str(payload.assignee_id) if payload.assignee_id else None,
            }
            incident.assignee_id = payload.assignee_id

        if "resolution_note" in fields and payload.resolution_note != incident.resolution_note:
            incident.resolution_note = payload.resolution_note
            changes["resolution_note"] = True

        if changes:
            incident.updated_at = datetime.now(UTC)
            if "status" in changes and incident.status == "resolved":
                action = "incident.resolved"
            elif "status" in changes and old_status == "resolved":
                action = "incident.reopened"
            else:
                action = "incident.updated"

            await self.audit.create(
                organization_id=organization_id,
                actor_id=actor_id,
                action=action,
                resource_type="incident",
                resource_id=incident.id,
                metadata={"changes": changes},
            )
            await self.db.commit()

        refreshed = await self._require_incident(organization_id, incident_id, with_assignee=True)
        return await self._build_detail(refreshed)

    async def list_events(
        self,
        organization_id: UUID,
        incident_id: UUID,
        *,
        limit: int = 20,
        offset: int = 0,
    ) -> PaginatedEventsResponse:
        await self._require_incident(organization_id, incident_id)
        items, total = await self.events.list_by_incident(
            organization_id, incident_id, limit=limit, offset=offset
        )
        return PaginatedEventsResponse(
            items=[ErrorEventResponse.model_validate(e) for e in items],
            total=total,
            limit=limit,
            offset=offset,
        )

    async def list_comments(
        self, organization_id: UUID, incident_id: UUID
    ) -> list[IncidentCommentResponse]:
        await self._require_incident(organization_id, incident_id)
        comments = await self.incidents.list_comments(organization_id, incident_id)
        return [_to_comment_response(c) for c in comments]

    async def add_comment(
        self,
        *,
        organization_id: UUID,
        incident_id: UUID,
        author: User,
        body: str,
    ) -> IncidentCommentResponse:
        await self._require_incident(organization_id, incident_id)
        comment = await self.incidents.add_comment(
            organization_id=organization_id,
            incident_id=incident_id,
            author_id=author.id,
            body=body,
        )
        await self.audit.create(
            organization_id=organization_id,
            actor_id=author.id,
            action="incident.commented",
            resource_type="incident",
            resource_id=incident_id,
            metadata={"comment_id": str(comment.id)},
        )
        await self.db.commit()
        comment.author = author
        return _to_comment_response(comment)


class AuditLogService:
    def __init__(self, db: AsyncSession) -> None:
        self.audit = AuditLogRepository(db)

    async def list_logs(
        self,
        organization_id: UUID,
        *,
        resource_type: str | None = None,
        resource_id: UUID | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> PaginatedAuditLogsResponse:
        items, total = await self.audit.list_by_org(
            organization_id,
            resource_type=resource_type,
            resource_id=resource_id,
            limit=limit,
            offset=offset,
        )
        return PaginatedAuditLogsResponse(
            items=[_to_audit_response(entry) for entry in items],
            total=total,
            limit=limit,
            offset=offset,
        )
