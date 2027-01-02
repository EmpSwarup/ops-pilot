from fastapi import APIRouter, Depends, Header, status
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import require_api_key
from app.core.redis import get_redis
from app.db.session import get_db
from app.models.project import ApiKey
from app.schemas.incidents import IngestErrorRequest, IngestErrorResponse
from app.services.ingest import IngestionService
from app.services.rate_limit import RateLimitService

router = APIRouter(prefix="/ingest", tags=["ingestion"])


@router.post("/errors", response_model=IngestErrorResponse, status_code=status.HTTP_202_ACCEPTED)
async def ingest_error(
    payload: IngestErrorRequest,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    api_key: ApiKey = Depends(require_api_key),
    db: AsyncSession = Depends(get_db),
    redis: Redis = Depends(get_redis),
) -> IngestErrorResponse:
    await RateLimitService(redis).check_api_key_limit(api_key.id, api_key.rate_limit_per_min)
    return await IngestionService(db).ingest_error(
        organization_id=api_key.organization_id,
        project_id=api_key.project_id,
        payload=payload,
        idempotency_key=idempotency_key,
        api_key_id=api_key.id,
    )
