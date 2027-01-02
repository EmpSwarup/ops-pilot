from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.schemas.auth import UserSummary

SeverityType = Literal["critical", "high", "medium", "low"]
IncidentStatusType = Literal["open", "investigating", "resolved"]
TriageStatusType = Literal["pending", "analyzing", "completed", "failed"]

NonEmptyBody = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10000)
]


class IngestErrorRequest(BaseModel):
    error_type: str = Field(min_length=1, max_length=255)
    message: str = Field(min_length=1, max_length=10000)
    stack_trace: str | None = Field(default=None, max_length=50000)
    raw_log: str | None = Field(default=None, max_length=50000)
    service_name: str = Field(default="default", min_length=1, max_length=100)
    environment: str = Field(default="production", min_length=1, max_length=50)
    release: str | None = Field(default=None, max_length=100)
    request_context: dict[str, Any] = Field(default_factory=dict)
    tags: dict[str, Any] = Field(default_factory=dict)
    occurred_at: datetime | None = None


class AnalyzeRawRequest(BaseModel):
    raw_log: str | None = Field(default=None, max_length=50000)
    stack_trace: str | None = Field(default=None, max_length=50000)
    message: str | None = Field(default=None, max_length=10000)
    error_type: str | None = Field(default=None, max_length=255)
    service_name: str | None = Field(default=None, max_length=100)
    environment: str = Field(default="production", min_length=1, max_length=50)
    release: str | None = Field(default=None, max_length=100)
    request_context: dict[str, Any] = Field(default_factory=dict)
    tags: dict[str, Any] = Field(default_factory=dict)

    @model_validator(mode="after")
    def require_some_content(self) -> "AnalyzeRawRequest":
        if not any(
            v and v.strip() for v in (self.raw_log, self.stack_trace, self.message)
        ):
            raise ValueError("Provide at least one of raw_log, stack_trace, or message.")
        return self


class IngestErrorResponse(BaseModel):
    event_id: UUID
    incident_id: UUID
    is_new_incident: bool
    triage_status: TriageStatusType
    redactions_applied: int


class ErrorEventResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    project_id: UUID
    incident_id: UUID
    error_type: str
    message: str
    stack_trace: str | None
    raw_log: str | None
    service_name: str
    environment: str
    release: str | None
    request_context: dict[str, Any]
    tags: dict[str, Any]
    redaction_count: int
    idempotency_key: str | None
    occurred_at: datetime
    created_at: datetime


class IncidentSummaryResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    project_id: UUID
    fingerprint: str
    title: str
    service_name: str
    environment: str
    severity: SeverityType
    status: IncidentStatusType
    triage_status: TriageStatusType
    assignee_id: UUID | None
    occurrence_count: int
    first_seen_at: datetime
    last_seen_at: datetime
    resolved_at: datetime | None
    resolution_note: str | None
    created_at: datetime
    updated_at: datetime


class IncidentDetailResponse(IncidentSummaryResponse):
    assignee: UserSummary | None = None
    recent_events: list[ErrorEventResponse] = Field(default_factory=list)


class PaginatedIncidentsResponse(BaseModel):
    items: list[IncidentSummaryResponse]
    total: int
    limit: int
    offset: int


class PaginatedEventsResponse(BaseModel):
    items: list[ErrorEventResponse]
    total: int
    limit: int
    offset: int


class UpdateIncidentRequest(BaseModel):
    status: IncidentStatusType | None = None
    severity: SeverityType | None = None
    assignee_id: UUID | None = None
    resolution_note: str | None = Field(default=None, max_length=5000)


class CreateCommentRequest(BaseModel):
    body: NonEmptyBody


class IncidentCommentResponse(BaseModel):
    id: UUID
    organization_id: UUID
    incident_id: UUID
    author_id: UUID
    author: UserSummary
    body: str
    created_at: datetime


class AuditLogResponse(BaseModel):
    id: UUID
    organization_id: UUID
    actor_id: UUID | None
    actor: UserSummary | None = None
    action: str
    resource_type: str
    resource_id: UUID
    metadata: dict[str, Any]
    created_at: datetime


class PaginatedAuditLogsResponse(BaseModel):
    items: list[AuditLogResponse]
    total: int
    limit: int
    offset: int
