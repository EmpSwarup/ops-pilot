from typing import Literal

from pydantic import BaseModel

MetricsRange = Literal["24h", "7d", "30d"]


class SeverityBreakdown(BaseModel):
    critical: int = 0
    high: int = 0
    medium: int = 0
    low: int = 0


class ErrorVolumePoint(BaseModel):
    bucket: str
    count: int


class OverviewMetricsResponse(BaseModel):
    range: MetricsRange
    total_events: int
    open_incidents: int
    investigating_incidents: int
    resolved_incidents: int
    mttr_minutes: float | None
    by_severity: SeverityBreakdown
    error_volume: list[ErrorVolumePoint]
    available_services: list[str]
    available_environments: list[str]
