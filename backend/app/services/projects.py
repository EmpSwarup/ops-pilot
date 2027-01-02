import secrets
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.security import generate_api_key
from app.repositories.incidents import AuditLogRepository
from app.repositories.projects import ApiKeyRepository, ProjectRepository
from app.schemas.projects import (
    ApiKeyCreatedResponse,
    ApiKeyResponse,
    PlatformType,
    ProjectResponse,
)
from app.services.orgs import make_slug


class ProjectService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.projects = ProjectRepository(db)
        self.keys = ApiKeyRepository(db)
        self.audit = AuditLogRepository(db)

    async def _unique_project_slug(self, organization_id: UUID, name: str) -> str:
        base = make_slug(name)
        candidate = base
        for _ in range(8):
            if not await self.projects.slug_exists(organization_id, candidate):
                return candidate
            candidate = f"{base[:71]}-{secrets.token_hex(4)}"
        return f"{base[:63]}-{secrets.token_hex(8)}"

    async def list_projects(self, organization_id: UUID) -> list[ProjectResponse]:
        projects = await self.projects.list_by_org(organization_id)
        return [ProjectResponse.model_validate(p) for p in projects]

    async def create_project(
        self, *, organization_id: UUID, name: str, platform: PlatformType
    ) -> ProjectResponse:
        slug = await self._unique_project_slug(organization_id, name)
        project = await self.projects.create(
            organization_id=organization_id,
            name=name,
            slug=slug,
            platform=platform,
        )
        await self.db.commit()
        return ProjectResponse.model_validate(project)

    async def _require_project(self, organization_id: UUID, project_id: UUID) -> None:
        project = await self.projects.get_by_id(organization_id, project_id)
        if project is None:
            raise AppError(404, "PROJECT_NOT_FOUND", "Project not found in this organization.")

    async def list_keys(self, organization_id: UUID, project_id: UUID) -> list[ApiKeyResponse]:
        await self._require_project(organization_id, project_id)
        keys = await self.keys.list_by_project(organization_id, project_id)
        return [ApiKeyResponse.model_validate(k) for k in keys]

    async def create_key(
        self,
        *,
        organization_id: UUID,
        project_id: UUID,
        created_by: UUID,
        name: str,
        rate_limit_per_min: int,
    ) -> ApiKeyCreatedResponse:
        await self._require_project(organization_id, project_id)
        raw_key, key_prefix, key_hash = generate_api_key()
        api_key = await self.keys.create(
            organization_id=organization_id,
            project_id=project_id,
            name=name,
            key_prefix=key_prefix,
            key_hash=key_hash,
            rate_limit_per_min=rate_limit_per_min,
            created_by=created_by,
        )
        await self.audit.create(
            organization_id=organization_id,
            actor_id=created_by,
            action="api_key.created",
            resource_type="api_key",
            resource_id=api_key.id,
            metadata={"project_id": str(project_id), "name": name, "key_prefix": key_prefix},
        )
        await self.db.commit()
        return ApiKeyCreatedResponse(
            **ApiKeyResponse.model_validate(api_key).model_dump(),
            raw_key=raw_key,
        )

    async def revoke_key(
        self,
        organization_id: UUID,
        project_id: UUID,
        key_id: UUID,
        *,
        actor_id: UUID | None = None,
    ) -> None:
        await self._require_project(organization_id, project_id)
        revoked = await self.keys.revoke(organization_id, project_id, key_id)
        if revoked is None:
            raise AppError(404, "API_KEY_NOT_FOUND", "API key not found in this project.")
        await self.audit.create(
            organization_id=organization_id,
            actor_id=actor_id,
            action="api_key.revoked",
            resource_type="api_key",
            resource_id=key_id,
            metadata={"project_id": str(project_id), "key_prefix": revoked.key_prefix},
        )
        await self.db.commit()
