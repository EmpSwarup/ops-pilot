from uuid import UUID

from fastapi import APIRouter, Depends, Header, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_org_admin, require_org_member
from app.db.session import get_db
from app.models.identity import Membership
from app.schemas.incidents import AnalyzeRawRequest, IngestErrorResponse
from app.schemas.projects import (
    ApiKeyCreatedResponse,
    ApiKeyResponse,
    CreateApiKeyRequest,
    CreateProjectRequest,
    ProjectResponse,
)
from app.services.ingest import IngestionService
from app.services.projects import ProjectService

router = APIRouter(prefix="/orgs/{org_id}/projects", tags=["projects"])


@router.get("", response_model=list[ProjectResponse], status_code=status.HTTP_200_OK)
async def list_projects(
    org_id: UUID,
    _membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> list[ProjectResponse]:
    return await ProjectService(db).list_projects(org_id)


@router.post("", response_model=ProjectResponse, status_code=status.HTTP_201_CREATED)
async def create_project(
    org_id: UUID,
    payload: CreateProjectRequest,
    _membership: Membership = Depends(require_org_admin),
    db: AsyncSession = Depends(get_db),
) -> ProjectResponse:
    return await ProjectService(db).create_project(
        organization_id=org_id,
        name=payload.name,
        platform=payload.platform,
    )


@router.get(
    "/{project_id}/keys",
    response_model=list[ApiKeyResponse],
    status_code=status.HTTP_200_OK,
)
async def list_project_keys(
    org_id: UUID,
    project_id: UUID,
    _membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> list[ApiKeyResponse]:
    return await ProjectService(db).list_keys(org_id, project_id)


@router.post(
    "/{project_id}/keys",
    response_model=ApiKeyCreatedResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_project_key(
    org_id: UUID,
    project_id: UUID,
    payload: CreateApiKeyRequest,
    membership: Membership = Depends(require_org_admin),
    db: AsyncSession = Depends(get_db),
) -> ApiKeyCreatedResponse:
    return await ProjectService(db).create_key(
        organization_id=org_id,
        project_id=project_id,
        created_by=membership.user_id,
        name=payload.name,
        rate_limit_per_min=payload.rate_limit_per_min,
    )


@router.delete(
    "/{project_id}/keys/{key_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
async def revoke_project_key(
    org_id: UUID,
    project_id: UUID,
    key_id: UUID,
    membership: Membership = Depends(require_org_admin),
    db: AsyncSession = Depends(get_db),
) -> Response:
    await ProjectService(db).revoke_key(
        org_id, project_id, key_id, actor_id=membership.user_id
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{project_id}/analyze-raw",
    response_model=IngestErrorResponse,
    status_code=status.HTTP_202_ACCEPTED,
)
async def analyze_raw_error(
    org_id: UUID,
    project_id: UUID,
    payload: AnalyzeRawRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> IngestErrorResponse:
    return await IngestionService(db).ingest_raw(
        organization_id=org_id,
        project_id=project_id,
        actor_id=membership.user_id,
        payload=payload,
        idempotency_key=idempotency_key,
    )
