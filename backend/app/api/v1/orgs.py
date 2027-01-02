from uuid import UUID

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, require_org_admin, require_org_member
from app.db.session import get_db
from app.models.identity import Membership, User
from app.schemas.auth import OrganizationSummary
from app.schemas.incidents import PaginatedAuditLogsResponse
from app.schemas.orgs import (
    AddMemberRequest,
    CreateOrgRequest,
    MemberResponse,
    UpdateMemberRoleRequest,
)
from app.services.incidents import AuditLogService
from app.services.orgs import OrgService

router = APIRouter(prefix="/orgs", tags=["organizations"])


@router.post("", response_model=OrganizationSummary, status_code=status.HTTP_201_CREATED)
async def create_org(
    payload: CreateOrgRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> OrganizationSummary:
    return await OrgService(db).create_org(current_user, payload.name)


@router.get(
    "/{org_id}/members",
    response_model=list[MemberResponse],
    status_code=status.HTTP_200_OK,
)
async def list_members(
    org_id: UUID,
    _membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> list[MemberResponse]:
    return await OrgService(db).list_members(org_id)


@router.post(
    "/{org_id}/members",
    response_model=MemberResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_member(
    org_id: UUID,
    payload: AddMemberRequest,
    membership: Membership = Depends(require_org_admin),
    db: AsyncSession = Depends(get_db),
) -> MemberResponse:
    return await OrgService(db).add_member(
        organization_id=org_id,
        actor_id=membership.user_id,
        actor_role=membership.role,
        email=payload.email,
        role=payload.role,
    )


@router.patch(
    "/{org_id}/members/{member_id}",
    response_model=MemberResponse,
    status_code=status.HTTP_200_OK,
)
async def update_member_role(
    org_id: UUID,
    member_id: UUID,
    payload: UpdateMemberRoleRequest,
    membership: Membership = Depends(require_org_admin),
    db: AsyncSession = Depends(get_db),
) -> MemberResponse:
    return await OrgService(db).update_member_role(
        organization_id=org_id,
        actor_id=membership.user_id,
        actor_role=membership.role,
        member_id=member_id,
        role=payload.role,
    )


@router.delete(
    "/{org_id}/members/{member_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def remove_member(
    org_id: UUID,
    member_id: UUID,
    membership: Membership = Depends(require_org_admin),
    db: AsyncSession = Depends(get_db),
) -> Response:
    await OrgService(db).remove_member(
        organization_id=org_id,
        actor_id=membership.user_id,
        actor_role=membership.role,
        member_id=member_id,
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/{org_id}/audit-logs",
    response_model=PaginatedAuditLogsResponse,
    status_code=status.HTTP_200_OK,
)
async def list_audit_logs(
    org_id: UUID,
    resource_type: str | None = Query(default=None),
    resource_id: UUID | None = Query(default=None),
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    _membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> PaginatedAuditLogsResponse:
    return await AuditLogService(db).list_logs(
        org_id,
        resource_type=resource_type,
        resource_id=resource_id,
        limit=limit,
        offset=offset,
    )
