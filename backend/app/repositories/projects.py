from datetime import UTC, datetime
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.project import ApiKey, Project


class ProjectRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def list_by_org(self, organization_id: UUID) -> list[Project]:
        stmt = (
            select(Project)
            .where(Project.organization_id == organization_id)
            .order_by(Project.created_at.desc())
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def get_by_id(self, organization_id: UUID, project_id: UUID) -> Project | None:
        stmt = select(Project).where(
            Project.organization_id == organization_id,
            Project.id == project_id,
        )
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def slug_exists(self, organization_id: UUID, slug: str) -> bool:
        stmt = select(Project.id).where(
            Project.organization_id == organization_id,
            Project.slug == slug,
        )
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none() is not None

    async def create(
        self, *, organization_id: UUID, name: str, slug: str, platform: str
    ) -> Project:
        project = Project(
            organization_id=organization_id,
            name=name,
            slug=slug,
            platform=platform,
        )
        self.db.add(project)
        await self.db.flush()
        return project


class ApiKeyRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def list_by_project(self, organization_id: UUID, project_id: UUID) -> list[ApiKey]:
        stmt = (
            select(ApiKey)
            .where(
                ApiKey.organization_id == organization_id,
                ApiKey.project_id == project_id,
            )
            .order_by(ApiKey.created_at.desc())
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def get_by_id(
        self, organization_id: UUID, project_id: UUID, key_id: UUID
    ) -> ApiKey | None:
        stmt = select(ApiKey).where(
            ApiKey.organization_id == organization_id,
            ApiKey.project_id == project_id,
            ApiKey.id == key_id,
        )
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def get_active_by_hash(self, key_hash: str) -> ApiKey | None:
        stmt = select(ApiKey).where(
            ApiKey.key_hash == key_hash,
            ApiKey.is_active.is_(True),
            ApiKey.revoked_at.is_(None),
        )
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def touch_last_used(self, organization_id: UUID, key_id: UUID) -> None:
        api_key = (
            await self.db.execute(
                select(ApiKey).where(
                    ApiKey.organization_id == organization_id,
                    ApiKey.id == key_id,
                )
            )
        ).scalar_one_or_none()
        if api_key is not None:
            api_key.last_used_at = datetime.now(UTC)
            await self.db.flush()

    async def create(
        self,
        *,
        organization_id: UUID,
        project_id: UUID,
        name: str,
        key_prefix: str,
        key_hash: str,
        rate_limit_per_min: int,
        created_by: UUID,
    ) -> ApiKey:
        api_key = ApiKey(
            organization_id=organization_id,
            project_id=project_id,
            name=name,
            key_prefix=key_prefix,
            key_hash=key_hash,
            rate_limit_per_min=rate_limit_per_min,
            created_by=created_by,
        )
        self.db.add(api_key)
        await self.db.flush()
        return api_key

    async def revoke(
        self, organization_id: UUID, project_id: UUID, key_id: UUID
    ) -> ApiKey | None:
        api_key = await self.get_by_id(organization_id, project_id, key_id)
        if api_key is None:
            return None
        if api_key.is_active:
            api_key.is_active = False
            api_key.revoked_at = datetime.now(UTC)
            await self.db.flush()
        return api_key
