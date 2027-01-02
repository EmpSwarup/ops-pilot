from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_org_member
from app.db.session import get_db
from app.models.identity import Membership, User
from app.schemas.incidents import (
    CreateCommentRequest,
    IncidentCommentResponse,
    IncidentDetailResponse,
    IncidentStatusType,
    PaginatedEventsResponse,
    PaginatedIncidentsResponse,
    SeverityType,
    UpdateIncidentRequest,
)
from app.services.incidents import IncidentService

router = APIRouter(prefix="/orgs/{org_id}/incidents", tags=["incidents"])


@router.get("", response_model=PaginatedIncidentsResponse, status_code=status.HTTP_200_OK)
async def list_incidents(
    org_id: UUID,
    project_id: UUID | None = Query(default=None),
    status_filter: IncidentStatusType | None = Query(default=None, alias="status"),
    severity: SeverityType | None = Query(default=None),
    environment: str | None = Query(default=None),
    service_name: str | None = Query(default=None),
    q: str | None = Query(default=None),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    _membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> PaginatedIncidentsResponse:
    return await IncidentService(db).list_incidents(
        org_id,
        project_id=project_id,
        status=status_filter,
        severity=severity,
        environment=environment,
        service_name=service_name,
        q=q,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/{incident_id}",
    response_model=IncidentDetailResponse,
    status_code=status.HTTP_200_OK,
)
async def get_incident(
    org_id: UUID,
    incident_id: UUID,
    _membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> IncidentDetailResponse:
    return await IncidentService(db).get_incident(org_id, incident_id)


@router.patch(
    "/{incident_id}",
    response_model=IncidentDetailResponse,
    status_code=status.HTTP_200_OK,
)
async def update_incident(
    org_id: UUID,
    incident_id: UUID,
    payload: UpdateIncidentRequest,
    membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> IncidentDetailResponse:
    return await IncidentService(db).update_incident(
        organization_id=org_id,
        incident_id=incident_id,
        actor_id=membership.user_id,
        payload=payload,
    )


@router.get(
    "/{incident_id}/events",
    response_model=PaginatedEventsResponse,
    status_code=status.HTTP_200_OK,
)
async def list_incident_events(
    org_id: UUID,
    incident_id: UUID,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    _membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> PaginatedEventsResponse:
    return await IncidentService(db).list_events(
        org_id, incident_id, limit=limit, offset=offset
    )


@router.get(
    "/{incident_id}/comments",
    response_model=list[IncidentCommentResponse],
    status_code=status.HTTP_200_OK,
)
async def list_incident_comments(
    org_id: UUID,
    incident_id: UUID,
    _membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> list[IncidentCommentResponse]:
    return await IncidentService(db).list_comments(org_id, incident_id)


@router.post(
    "/{incident_id}/comments",
    response_model=IncidentCommentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_incident_comment(
    org_id: UUID,
    incident_id: UUID,
    payload: CreateCommentRequest,
    _membership: Membership = Depends(require_org_member),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> IncidentCommentResponse:
    return await IncidentService(db).add_comment(
        organization_id=org_id,
        incident_id=incident_id,
        author=current_user,
        body=payload.body,
    )
