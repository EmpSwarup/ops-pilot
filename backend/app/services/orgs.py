import re
import secrets
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.models.identity import Membership, User
from app.repositories.incidents import AuditLogRepository
from app.repositories.orgs import OrgRepository
from app.repositories.users import UserRepository
from app.schemas.auth import OrganizationSummary, RoleType
from app.schemas.orgs import MemberResponse

_NON_ALNUM = re.compile(r"[^a-z0-9]+")


def make_slug(name: str, max_len: int = 80) -> str:
    slug = _NON_ALNUM.sub("-", name.strip().lower()).strip("-")
    return (slug[:max_len].strip("-")) or "workspace"


def _to_member_response(membership: Membership) -> MemberResponse:
    return MemberResponse(
        id=membership.id,
        user_id=membership.user_id,
        email=membership.user.email,
        full_name=membership.user.full_name,
        role=membership.role,  # type: ignore[arg-type]
        created_at=membership.created_at,
    )


class OrgService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.orgs = OrgRepository(db)
        self.users = UserRepository(db)
        self.audit = AuditLogRepository(db)

    async def _unique_org_slug(self, name: str) -> str:
        base = make_slug(name)
        candidate = base
        for _ in range(8):
            if not await self.orgs.slug_exists(candidate):
                return candidate
            candidate = f"{base[:71]}-{secrets.token_hex(4)}"
        return f"{base[:63]}-{secrets.token_hex(8)}"

    async def create_org(self, user: User, name: str) -> OrganizationSummary:
        slug = await self._unique_org_slug(name)
        org = await self.orgs.create_org(name=name, slug=slug)
        await self.orgs.add_membership(organization_id=org.id, user_id=user.id, role="owner")
        await self.db.commit()
        return OrganizationSummary(id=org.id, name=org.name, slug=org.slug, role="owner")

    async def list_members(self, organization_id: UUID) -> list[MemberResponse]:
        memberships = await self.orgs.list_members(organization_id)
        return [_to_member_response(m) for m in memberships]

    async def add_member(
        self,
        *,
        organization_id: UUID,
        actor_id: UUID,
        actor_role: str,
        email: str,
        role: RoleType,
    ) -> MemberResponse:
        if actor_role != "owner" and role == "owner":
            raise AppError(
                403, "FORBIDDEN", "Only an organization owner can assign the owner role."
            )

        user = await self.users.get_by_email(email)
        if user is None:
            raise AppError(404, "USER_NOT_FOUND", "No user found with that email address.")

        existing = await self.orgs.get_membership(organization_id, user.id)
        if existing is not None:
            raise AppError(409, "ALREADY_MEMBER", "User is already a member of this organization.")

        membership = await self.orgs.add_membership(
            organization_id=organization_id,
            user_id=user.id,
            role=role,
        )
        await self.audit.create(
            organization_id=organization_id,
            actor_id=actor_id,
            action="member.added",
            resource_type="membership",
            resource_id=membership.id,
            metadata={"user_id": str(user.id), "email": user.email, "role": role},
        )
        await self.db.commit()
        membership.user = user
        return _to_member_response(membership)

    async def update_member_role(
        self,
        *,
        organization_id: UUID,
        actor_id: UUID,
        actor_role: str,
        member_id: UUID,
        role: RoleType,
    ) -> MemberResponse:
        target = await self.orgs.get_membership_by_id(organization_id, member_id)
        if target is None:
            raise AppError(404, "MEMBER_NOT_FOUND", "Organization member not found.")

        if actor_role != "owner" and (target.role == "owner" or role == "owner"):
            raise AppError(
                403, "FORBIDDEN", "Only an organization owner can modify or assign the owner role."
            )

        old_role = target.role
        if target.role == "owner" and role != "owner":
            owners = await self.orgs.lock_owners(organization_id)
            if len(owners) <= 1:
                raise AppError(
                    400,
                    "LAST_OWNER_PROTECTED",
                    "Cannot demote the last owner of the organization.",
                )

        updated = await self.orgs.update_role(organization_id, member_id, role)
        assert updated is not None
        await self.audit.create(
            organization_id=organization_id,
            actor_id=actor_id,
            action="member.role_updated",
            resource_type="membership",
            resource_id=member_id,
            metadata={"user_id": str(target.user_id), "from": old_role, "to": role},
        )
        await self.db.commit()
        return _to_member_response(updated)

    async def remove_member(
        self,
        *,
        organization_id: UUID,
        actor_id: UUID,
        actor_role: str,
        member_id: UUID,
    ) -> None:
        target = await self.orgs.get_membership_by_id(organization_id, member_id)
        if target is None:
            raise AppError(404, "MEMBER_NOT_FOUND", "Organization member not found.")

        if actor_role != "owner" and target.role == "owner":
            raise AppError(403, "FORBIDDEN", "Only an organization owner can remove an owner.")

        if target.role == "owner":
            owners = await self.orgs.lock_owners(organization_id)
            if len(owners) <= 1:
                raise AppError(
                    400,
                    "LAST_OWNER_PROTECTED",
                    "Cannot remove the last owner of the organization.",
                )

        removed_user_id = str(target.user_id)
        removed_role = target.role
        await self.orgs.delete_membership(organization_id, member_id)
        await self.audit.create(
            organization_id=organization_id,
            actor_id=actor_id,
            action="member.removed",
            resource_type="membership",
            resource_id=member_id,
            metadata={"user_id": removed_user_id, "role": removed_role},
        )
        await self.db.commit()
