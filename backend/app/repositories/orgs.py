from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.models.identity import Membership, Organization


class OrgRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def slug_exists(self, slug: str) -> bool:
        result = await self.db.execute(select(Organization.id).where(Organization.slug == slug))
        return result.scalar_one_or_none() is not None

    async def create_org(self, *, name: str, slug: str) -> Organization:
        org = Organization(name=name, slug=slug)
        self.db.add(org)
        await self.db.flush()
        return org

    async def list_user_orgs(self, user_id: UUID) -> list[tuple[Organization, str]]:
        stmt = (
            select(Organization, Membership.role)
            .join(Membership, Membership.organization_id == Organization.id)
            .where(Membership.user_id == user_id)
            .order_by(Organization.created_at.asc())
        )
        result = await self.db.execute(stmt)
        return [(row[0], row[1]) for row in result.all()]

    async def get_membership(self, organization_id: UUID, user_id: UUID) -> Membership | None:
        stmt = select(Membership).where(
            Membership.organization_id == organization_id,
            Membership.user_id == user_id,
        )
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def get_membership_by_id(
        self, organization_id: UUID, member_id: UUID
    ) -> Membership | None:
        stmt = (
            select(Membership)
            .options(joinedload(Membership.user))
            .where(
                Membership.organization_id == organization_id,
                Membership.id == member_id,
            )
        )
        result = await self.db.execute(stmt)
        return result.scalar_one_or_none()

    async def list_members(self, organization_id: UUID) -> list[Membership]:
        stmt = (
            select(Membership)
            .options(joinedload(Membership.user))
            .where(Membership.organization_id == organization_id)
            .order_by(Membership.created_at.asc())
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def lock_owners(self, organization_id: UUID) -> list[Membership]:
        stmt = (
            select(Membership)
            .where(
                Membership.organization_id == organization_id,
                Membership.role == "owner",
            )
            .with_for_update()
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def add_membership(
        self, *, organization_id: UUID, user_id: UUID, role: str
    ) -> Membership:
        membership = Membership(organization_id=organization_id, user_id=user_id, role=role)
        self.db.add(membership)
        await self.db.flush()
        return membership

    async def update_role(
        self, organization_id: UUID, member_id: UUID, role: str
    ) -> Membership | None:
        membership = await self.get_membership_by_id(organization_id, member_id)
        if membership is None:
            return None
        membership.role = role
        await self.db.flush()
        return membership

    async def delete_membership(self, organization_id: UUID, member_id: UUID) -> bool:
        membership = await self.get_membership_by_id(organization_id, member_id)
        if membership is None:
            return False
        await self.db.delete(membership)
        await self.db.flush()
        return True
