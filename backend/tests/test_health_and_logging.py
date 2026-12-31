from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

from app.core.logging import redact_sensitive_fields
from app.core.redis import get_redis
from app.db.session import get_db
from app.main import create_app


async def test_health_and_request_id(client: AsyncClient) -> None:
    resp = await client.get("/health")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ok"}
    assert resp.headers["X-Request-ID"].startswith("req_")

    echoed = await client.get("/health", headers={"X-Request-ID": "req_custom_123"})
    assert echoed.status_code == 200
    assert echoed.headers["X-Request-ID"] == "req_custom_123"


async def test_ready_healthy(client: AsyncClient, db_session) -> None:
    resp = await client.get("/ready")
    assert resp.status_code == 200
    assert resp.json() == {"status": "ready", "checks": {"postgres": "ok", "redis": "ok"}}

    ext_result = await db_session.execute(
        text("SELECT extname FROM pg_extension WHERE extname IN ('pgcrypto', 'vector')")
    )
    extensions = {row[0] for row in ext_result.all()}
    assert {"pgcrypto", "vector"}.issubset(extensions)


async def test_ready_returns_503_when_dependency_fails() -> None:
    app = create_app()

    class BrokenDB:
        async def execute(self, _stmt):
            raise RuntimeError("db down")

    class BrokenRedis:
        async def ping(self):
            raise RuntimeError("redis down")

    async def broken_db():
        yield BrokenDB()

    async def broken_redis():
        return BrokenRedis()

    app.dependency_overrides[get_db] = broken_db
    app.dependency_overrides[get_redis] = broken_redis

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as ac:
        resp = await ac.get("/ready")

    assert resp.status_code == 503
    assert resp.json() == {
        "status": "not_ready",
        "checks": {"postgres": "error", "redis": "error"},
    }


async def test_uniform_error_envelope(client: AsyncClient) -> None:
    not_found = await client.get("/api/v1/does-not-exist", headers={"X-Request-ID": "req_err_404"})
    assert not_found.status_code == 404
    body = not_found.json()
    assert body["error"]["code"] == "NOT_FOUND"
    assert body["error"]["request_id"] == "req_err_404"

    validation = await client.post(
        "/api/v1/auth/register",
        json={"email": "not-an-email", "password": "short", "full_name": ""},
    )
    assert validation.status_code == 422
    v_body = validation.json()
    assert v_body["error"]["code"] == "VALIDATION_ERROR"
    assert v_body["error"]["request_id"] == validation.headers["X-Request-ID"]


def test_log_redaction_scrubs_sensitive_fields() -> None:
    event = {
        "event": "auth_attempt",
        "authorization": "Bearer secret-jwt",
        "x-api-key": "op_live_secret",
        "password": "my-password",
        "token": "abc123",
        "token_type": "bearer",
        "nested": {"refresh_token": "r_secret", "safe": "visible"},
    }
    redacted = redact_sensitive_fields(None, "info", event)
    assert redacted["authorization"] == "[REDACTED]"
    assert redacted["x-api-key"] == "[REDACTED]"
    assert redacted["password"] == "[REDACTED]"
    assert redacted["token"] == "[REDACTED]"
    assert redacted["token_type"] == "bearer"
    assert redacted["nested"]["refresh_token"] == "[REDACTED]"
    assert redacted["nested"]["safe"] == "visible"
