from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.incident import ErrorEvent, Incident


class MetricsRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    def _incident_filters(
        self,
        organization_id: UUID,
        *,
        project_id: UUID | None = None,
        environment: str | None = None,
        service_name: str | None = None,
    ) -> list:
        filters = [Incident.organization_id == organization_id]
        if project_id:
            filters.append(Incident.project_id == project_id)
        if environment:
            filters.append(Incident.environment == environment)
        if service_name:
            filters.append(Incident.service_name == service_name)
        return filters

    async def get_event_volume_buckets(
        self,
        organization_id: UUID,
        *,
        granularity: Literal["hour", "day"],
        start_time: datetime,
        end_time: datetime,
        project_id: UUID | None = None,
        environment: str | None = None,
        service_name: str | None = None,
    ) -> dict[datetime, int]:
        bucket_expr = func.date_trunc(
            granularity, func.timezone("UTC", ErrorEvent.occurred_at)
        )
        filters = [
            ErrorEvent.organization_id == organization_id,
            ErrorEvent.occurred_at >= start_time,
            ErrorEvent.occurred_at < end_time,
        ]
        if project_id:
            filters.append(ErrorEvent.project_id == project_id)
        if environment:
            filters.append(ErrorEvent.environment == environment)
        if service_name:
            filters.append(ErrorEvent.service_name == service_name)

        stmt = (
            select(bucket_expr.label("bucket"), func.count(ErrorEvent.id).label("cnt"))
            .where(*filters)
            .group_by(bucket_expr)
        )
        rows = (await self.db.execute(stmt)).all()
        result: dict[datetime, int] = {}
        for bucket_dt, cnt in rows:
            utc_dt = (
                bucket_dt.replace(tzinfo=UTC)
                if bucket_dt.tzinfo is None
                else bucket_dt.astimezone(UTC)
            )
            result[utc_dt] = int(cnt)
        return result

    async def get_incident_status_counts(
        self,
        organization_id: UUID,
        *,
        project_id: UUID | None = None,
        environment: str | None = None,
        service_name: str | None = None,
    ) -> dict[str, int]:
        filters = self._incident_filters(
            organization_id,
            project_id=project_id,
            environment=environment,
            service_name=service_name,
        )
        stmt = (
            select(Incident.status, func.count(Incident.id))
            .where(*filters)
            .group_by(Incident.status)
        )
        return {str(status): int(cnt) for status, cnt in (await self.db.execute(stmt)).all()}

    async def get_active_severity_counts(
        self,
        organization_id: UUID,
        *,
        project_id: UUID | None = None,
        environment: str | None = None,
        service_name: str | None = None,
    ) -> dict[str, int]:
        filters = [
            *self._incident_filters(
                organization_id,
                project_id=project_id,
                environment=environment,
                service_name=service_name,
            ),
            Incident.status != "resolved",
        ]
        stmt = (
            select(Incident.severity, func.count(Incident.id))
            .where(*filters)
            .group_by(Incident.severity)
        )
        return {str(sev): int(cnt) for sev, cnt in (await self.db.execute(stmt)).all()}

    async def get_mttr_minutes(
        self,
        organization_id: UUID,
        *,
        project_id: UUID | None = None,
        environment: str | None = None,
        service_name: str | None = None,
    ) -> float | None:
        filters = [
            *self._incident_filters(
                organization_id,
                project_id=project_id,
                environment=environment,
                service_name=service_name,
            ),
            Incident.status == "resolved",
            Incident.resolved_at.is_not(None),
        ]
        duration_mins = func.extract("epoch", Incident.resolved_at - Incident.first_seen_at) / 60.0
        stmt = select(func.avg(duration_mins)).where(*filters)
        avg_val = (await self.db.execute(stmt)).scalar_one_or_none()
        return round(float(avg_val), 1) if avg_val is not None else None

    async def get_available_facets(self, organization_id: UUID) -> tuple[list[str], list[str]]:
        svc_stmt = (
            select(Incident.service_name)
            .where(Incident.organization_id == organization_id)
            .distinct()
            .order_by(Incident.service_name.asc())
        )
        env_stmt = (
            select(Incident.environment)
            .where(Incident.organization_id == organization_id)
            .distinct()
            .order_by(Incident.environment.asc())
        )
        services = [str(row[0]) for row in (await self.db.execute(svc_stmt)).all()]
        environments = [str(row[0]) for row in (await self.db.execute(env_stmt)).all()]
        return services, environments
