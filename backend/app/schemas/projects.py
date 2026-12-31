from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.auth import NonEmptyName

PlatformType = Literal["python", "node", "go", "other"]


class CreateProjectRequest(BaseModel):
    name: NonEmptyName
    platform: PlatformType = "python"


class ProjectResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    name: str
    slug: str
    platform: PlatformType
    created_at: datetime


class CreateApiKeyRequest(BaseModel):
    name: NonEmptyName
    rate_limit_per_min: int = Field(default=120, ge=1, le=10000)


class ApiKeyResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    organization_id: UUID
    project_id: UUID
    name: str
    key_prefix: str
    is_active: bool
    rate_limit_per_min: int
    last_used_at: datetime | None
    revoked_at: datetime | None
    created_by: UUID | None
    created_at: datetime


class ApiKeyCreatedResponse(ApiKeyResponse):
    raw_key: str
