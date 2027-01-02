from datetime import UTC, datetime, timedelta
from typing import Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.repositories.metrics import MetricsRepository
from app.schemas.metrics import (
    ErrorVolumePoint,
    MetricsRange,
    OverviewMetricsResponse,
    SeverityBreakdown,
)


def _build_buckets(
    range_value: MetricsRange, now: datetime
) -> tuple[Literal["hour", "day"], list[datetime], datetime]:
    if range_value == "24h":
        end_bucket = now.replace(minute=0, second=0, microsecond=0)
        buckets = [end_bucket - timedelta(hours=23 - i) for i in range(24)]
        return "hour", buckets, end_bucket + timedelta(hours=1)

    days = 7 if range_value == "7d" else 30
    end_bucket = now.replace(hour=0, minute=0, second=0, microsecond=0)
    buckets = [end_bucket - timedelta(days=days - 1 - i) for i in range(days)]
    return "day", buckets, end_bucket + timedelta(days=1)


class MetricsService:
    def __init__(self, db: AsyncSession) -> None:
        self.repo = MetricsRepository(db)

    async def get_overview(
        self,
        organization_id: UUID,
        *,
        range_value: MetricsRange = "24h",
        project_id: UUID | None = None,
        environment: str | None = None,
        service_name: str | None = None,
    ) -> OverviewMetricsResponse:
        now = datetime.now(UTC)
        granularity, buckets, end_time = _build_buckets(range_value, now)
        start_time = buckets[0]

        counts_by_bucket = await self.repo.get_event_volume_buckets(
            organization_id,
            granularity=granularity,
            start_time=start_time,
            end_time=end_time,
            project_id=project_id,
            environment=environment,
            service_name=service_name,
        )
        error_volume = [
            ErrorVolumePoint(
                bucket=b.strftime("%Y-%m-%dT%H:%M:%SZ"),
                count=counts_by_bucket.get(b, 0),
            )
            for b in buckets
        ]
        total_events = sum(point.count for point in error_volume)

        status_counts = await self.repo.get_incident_status_counts(
            organization_id,
            project_id=project_id,
            environment=environment,
            service_name=service_name,
        )
        sev_counts = await self.repo.get_active_severity_counts(
            organization_id,
            project_id=project_id,
            environment=environment,
            service_name=service_name,
        )
        mttr_minutes = await self.repo.get_mttr_minutes(
            organization_id,
            project_id=project_id,
            environment=environment,
            service_name=service_name,
        )
        available_services, available_environments = await self.repo.get_available_facets(
            organization_id
        )

        return OverviewMetricsResponse(
            range=range_value,
            total_events=total_events,
            open_incidents=status_counts.get("open", 0),
            investigating_incidents=status_counts.get("investigating", 0),
            resolved_incidents=status_counts.get("resolved", 0),
            mttr_minutes=mttr_minutes,
            by_severity=SeverityBreakdown(
                critical=sev_counts.get("critical", 0),
                high=sev_counts.get("high", 0),
                medium=sev_counts.get("medium", 0),
                low=sev_counts.get("low", 0),
            ),
            error_volume=error_volume,
            available_services=available_services,
            available_environments=available_environments,
        )
