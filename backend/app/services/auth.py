from datetime import UTC, datetime
from uuid import UUID

from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.security import (
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from app.models.identity import User
from app.repositories.orgs import OrgRepository
from app.repositories.users import UserRepository
from app.schemas.auth import (
    AuthResponse,
    LoginRequest,
    MeResponse,
    OrganizationSummary,
    RegisterRequest,
    UserSummary,
)
from app.services.orgs import OrgService

_REVOKED_PREFIX = "revoked_refresh:"


class AuthService:
    def __init__(self, db: AsyncSession, redis: Redis) -> None:
        self.db = db
        self.redis = redis
        self.users = UserRepository(db)
        self.orgs = OrgRepository(db)

    async def _user_orgs(self, user_id: UUID) -> list[OrganizationSummary]:
        rows = await self.orgs.list_user_orgs(user_id)
        return [
            OrganizationSummary(id=org.id, name=org.name, slug=org.slug, role=role)  # type: ignore[arg-type]
            for org, role in rows
        ]

    async def register(self, payload: RegisterRequest) -> tuple[AuthResponse, str]:
        normalized_email = payload.email.strip().lower()
        if await self.users.get_by_email(normalized_email) is not None:
            raise AppError(
                409, "EMAIL_ALREADY_EXISTS", "An account with this email already exists."
            )

        user = await self.users.create(
            email=normalized_email,
            password_hash=hash_password(payload.password),
            full_name=payload.full_name,
        )

        org_name = (
            payload.organization_name.strip()
            if payload.organization_name and payload.organization_name.strip()
            else f"{payload.full_name}'s Workspace"
        )
        slug = await OrgService(self.db)._unique_org_slug(org_name)
        org = await self.orgs.create_org(name=org_name, slug=slug)
        await self.orgs.add_membership(organization_id=org.id, user_id=user.id, role="owner")
        await self.db.commit()

        access_token = create_access_token(user.id, user.email)
        refresh_token = create_refresh_token(user.id)
        response = AuthResponse(
            access_token=access_token,
            user=UserSummary.model_validate(user),
            organizations=[
                OrganizationSummary(id=org.id, name=org.name, slug=org.slug, role="owner")
            ],
        )
        return response, refresh_token

    async def login(self, payload: LoginRequest) -> tuple[AuthResponse, str]:
        user = await self.users.get_by_email(payload.email)
        if (
            user is None
            or not user.is_active
            or not verify_password(payload.password, user.password_hash)
        ):
            raise AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.")

        organizations = await self._user_orgs(user.id)
        access_token = create_access_token(user.id, user.email)
        refresh_token = create_refresh_token(user.id)
        response = AuthResponse(
            access_token=access_token,
            user=UserSummary.model_validate(user),
            organizations=organizations,
        )
        return response, refresh_token

    async def _revoke_jti(self, jti: str, exp: int | float | None) -> None:
        now_ts = int(datetime.now(UTC).timestamp())
        ttl = max(1, int(exp) - now_ts) if exp is not None else 7 * 86400
        await self.redis.setex(f"{_REVOKED_PREFIX}{jti}", ttl, "1")

    async def refresh(self, refresh_token: str | None) -> tuple[str, str]:
        if not refresh_token:
            raise AppError(401, "INVALID_REFRESH_TOKEN", "Missing refresh token.")

        payload = decode_token(refresh_token, expected_type="refresh")
        jti = payload.get("jti")
        if jti and await self.redis.exists(f"{_REVOKED_PREFIX}{jti}"):
            raise AppError(401, "INVALID_REFRESH_TOKEN", "Refresh token has been revoked.")

        try:
            user_id = UUID(str(payload["sub"]))
        except ValueError as exc:
            raise AppError(401, "INVALID_REFRESH_TOKEN", "Invalid refresh token subject.") from exc

        user = await self.users.get_by_id(user_id)
        if user is None or not user.is_active:
            raise AppError(401, "INVALID_REFRESH_TOKEN", "User account is unavailable.")

        if jti:
            await self._revoke_jti(str(jti), payload.get("exp"))

        return create_access_token(user.id, user.email), create_refresh_token(user.id)

    async def logout(self, refresh_token: str | None) -> None:
        if not refresh_token:
            return
        try:
            payload = decode_token(refresh_token, expected_type="refresh")
        except AppError:
            return
        jti = payload.get("jti")
        if jti:
            await self._revoke_jti(str(jti), payload.get("exp"))

    async def get_me(self, user: User) -> MeResponse:
        organizations = await self._user_orgs(user.id)
        return MeResponse(user=UserSummary.model_validate(user), organizations=organizations)
