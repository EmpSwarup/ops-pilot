from uuid import UUID

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_org_member
from app.db.session import get_db
from app.models.identity import Membership
from app.schemas.metrics import MetricsRange, OverviewMetricsResponse
from app.services.metrics import MetricsService

router = APIRouter(prefix="/orgs/{org_id}/metrics", tags=["metrics"])


@router.get("/overview", response_model=OverviewMetricsResponse, status_code=status.HTTP_200_OK)
async def get_overview_metrics(
    org_id: UUID,
    range_value: MetricsRange = Query(default="24h", alias="range"),
    project_id: UUID | None = Query(default=None),
    environment: str | None = Query(default=None),
    service_name: str | None = Query(default=None),
    _membership: Membership = Depends(require_org_member),
    db: AsyncSession = Depends(get_db),
) -> OverviewMetricsResponse:
    return await MetricsService(db).get_overview(
        org_id,
        range_value=range_value,
        project_id=project_id,
        environment=environment,
        service_name=service_name,
    )
