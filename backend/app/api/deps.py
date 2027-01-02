from uuid import UUID

import structlog
from fastapi import Depends, Header
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError
from app.core.security import decode_token, hash_api_key
from app.db.session import get_db
from app.models.identity import Membership, User
from app.models.project import ApiKey
from app.repositories.orgs import OrgRepository
from app.repositories.projects import ApiKeyRepository
from app.repositories.users import UserRepository

_bearer_scheme = HTTPBearer(auto_error=False)


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise AppError(401, "UNAUTHORIZED", "Missing authentication credentials.")

    payload = decode_token(credentials.credentials, expected_type="access")
    try:
        user_id = UUID(str(payload["sub"]))
    except ValueError as exc:
        raise AppError(401, "INVALID_TOKEN", "Invalid authentication token subject.") from exc

    user = await UserRepository(db).get_by_id(user_id)
    if user is None or not user.is_active:
        raise AppError(401, "UNAUTHORIZED", "User account is unavailable.")

    structlog.contextvars.bind_contextvars(user_id=str(user.id))
    return user


async def require_org_member(
    org_id: UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> Membership:
    membership = await OrgRepository(db).get_membership(org_id, current_user.id)
    if membership is None:
        raise AppError(403, "FORBIDDEN", "You do not have access to this organization.")
    structlog.contextvars.bind_contextvars(organization_id=str(org_id))
    return membership


async def require_org_admin(
    membership: Membership = Depends(require_org_member),
) -> Membership:
    if membership.role not in ("owner", "admin"):
        raise AppError(
            403,
            "INSUFFICIENT_PERMISSIONS",
            "This action requires owner or admin privileges.",
        )
    return membership


async def require_api_key(
    x_api_key: str | None = Header(default=None, alias="X-API-Key"),
    db: AsyncSession = Depends(get_db),
) -> ApiKey:
    if not x_api_key or not x_api_key.strip():
        raise AppError(401, "INVALID_API_KEY", "Missing API key.")

    api_key = await ApiKeyRepository(db).get_active_by_hash(hash_api_key(x_api_key.strip()))
    if api_key is None:
        raise AppError(401, "INVALID_API_KEY", "Invalid or revoked API key.")

    structlog.contextvars.bind_contextvars(organization_id=str(api_key.organization_id))
    return api_key
