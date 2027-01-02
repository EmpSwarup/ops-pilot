import os
from collections.abc import AsyncGenerator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from httpx import ASGITransport, AsyncClient
from redis.asyncio import Redis
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import get_settings
from app.core.redis import get_redis
from app.db.session import get_db
from app.main import create_app

BACKEND_ROOT = Path(__file__).resolve().parents[1]


def _test_database_url() -> str:
    return (
        os.getenv("TEST_DATABASE_URL")
        or os.getenv("DATABASE_URL")
        or get_settings().database_url
    )


def _test_redis_url() -> str:
    return os.getenv("TEST_REDIS_URL") or os.getenv("REDIS_URL") or get_settings().redis_url


@pytest.fixture(scope="session", autouse=True)
def apply_migrations() -> None:
    os.environ["DATABASE_URL"] = _test_database_url()
    os.environ["REDIS_URL"] = _test_redis_url()
    get_settings.cache_clear()

    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "alembic"))
    command.upgrade(cfg, "head")


@pytest.fixture
async def db_engine():
    engine = create_async_engine(_test_database_url(), poolclass=NullPool)
    yield engine
    await engine.dispose()


@pytest.fixture
async def db_session(db_engine) -> AsyncGenerator[AsyncSession, None]:
    session_factory = async_sessionmaker(db_engine, class_=AsyncSession, expire_on_commit=False)
    async with session_factory() as session:
        await session.execute(
            text(
                "TRUNCATE TABLE audit_logs, incident_comments, error_events, incidents, "
                "api_keys, projects, memberships, organizations, users "
                "RESTART IDENTITY CASCADE"
            )
        )
        await session.commit()
        yield session
        await session.rollback()


@pytest.fixture
async def redis_client() -> AsyncGenerator[Redis, None]:
    client = Redis.from_url(_test_redis_url(), decode_responses=True)
    for pattern in ("revoked_refresh:*", "rl:apikey:*"):
        keys = await client.keys(pattern)
        if keys:
            await client.delete(*keys)
    yield client
    for pattern in ("revoked_refresh:*", "rl:apikey:*"):
        keys = await client.keys(pattern)
        if keys:
            await client.delete(*keys)
    await client.aclose()


@pytest.fixture
async def client(db_engine, db_session, redis_client) -> AsyncGenerator[AsyncClient, None]:
    session_factory = async_sessionmaker(db_engine, class_=AsyncSession, expire_on_commit=False)
    app = create_app()

    async def override_get_db() -> AsyncGenerator[AsyncSession, None]:
        async with session_factory() as session:
            yield session

    async def override_get_redis() -> Redis:
        return redis_client

    app.dependency_overrides[get_db] = override_get_db
    app.dependency_overrides[get_redis] = override_get_redis

    async with AsyncClient(
        transport=ASGITransport(app=app),
        base_url="http://testserver",
    ) as ac:
        yield ac


async def register_user(
    client: AsyncClient,
    *,
    email: str,
    password: str = "StrongPass123!",
    full_name: str = "Test User",
    organization_name: str | None = None,
) -> dict:
    payload: dict = {"email": email, "password": password, "full_name": full_name}
    if organization_name is not None:
        payload["organization_name"] = organization_name
    resp = await client.post("/api/v1/auth/register", json=payload)
    assert resp.status_code == 201, resp.text
    return resp.json()


def auth_headers(access_token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {access_token}"}
