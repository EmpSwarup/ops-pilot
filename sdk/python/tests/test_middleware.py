from __future__ import annotations

import json

import httpx
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from opspilot import OpsPilot, OpsPilotASGIMiddleware


def _make_app(captured: list[httpx.Request]) -> tuple[FastAPI, OpsPilot]:
    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        return httpx.Response(202, json={"event_id": "evt-mw", "incident_id": "inc-mw"})

    client = OpsPilot(
        "op_live_mw_key",
        service_name="billing-api",
        environment="production",
        release="v2.0.0",
        transport=httpx.MockTransport(handler),
    )
    app = FastAPI()
    app.add_middleware(OpsPilotASGIMiddleware, client=client)

    @app.get("/ok")
    async def ok() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/not-found")
    async def not_found() -> None:
        raise HTTPException(status_code=404, detail="missing")

    @app.post("/boom")
    async def boom() -> None:
        raise ZeroDivisionError("cannot divide by zero")

    return app, client


def test_middleware_captures_unhandled_exception_and_reraises() -> None:
    captured: list[httpx.Request] = []
    app, sdk_client = _make_app(captured)

    try:
        with (
            TestClient(app, raise_server_exceptions=True) as test_client,
            pytest.raises(ZeroDivisionError, match="cannot divide by zero"),
        ):
            test_client.post(
                "/boom",
                headers={
                    "Authorization": "Bearer super-secret-jwt",
                    "Cookie": "session=top-secret-cookie",
                    "X-API-Key": "op_live_caller_secret",
                },
            )
    finally:
        sdk_client.close()

    assert len(captured) == 1
    req = captured[0]
    assert req.headers["X-API-Key"] == "op_live_mw_key"
    assert req.headers["Idempotency-Key"]

    body = json.loads(req.content)
    assert body["error_type"] == "ZeroDivisionError"
    assert body["message"] == "cannot divide by zero"
    assert "ZeroDivisionError: cannot divide by zero" in body["stack_trace"]
    assert body["service_name"] == "billing-api"

    ctx = body["request_context"]
    assert set(ctx.keys()) == {"method", "path", "duration_ms"}
    assert ctx["method"] == "POST"
    assert ctx["path"] == "/boom"
    assert isinstance(ctx["duration_ms"], (int, float))
    assert ctx["duration_ms"] >= 0

    serialized = json.dumps(body)
    assert "super-secret-jwt" not in serialized
    assert "top-secret-cookie" not in serialized
    assert "op_live_caller_secret" not in serialized


def test_middleware_captures_even_when_server_returns_500() -> None:
    captured: list[httpx.Request] = []
    app, sdk_client = _make_app(captured)

    try:
        with TestClient(app, raise_server_exceptions=False) as test_client:
            response = test_client.post("/boom")
    finally:
        sdk_client.close()

    assert response.status_code == 500
    assert len(captured) == 1
    body = json.loads(captured[0].content)
    assert body["error_type"] == "ZeroDivisionError"
    assert body["request_context"]["path"] == "/boom"


def test_middleware_ignores_normal_and_http_exception_responses() -> None:
    captured: list[httpx.Request] = []
    app, sdk_client = _make_app(captured)

    try:
        with TestClient(app) as test_client:
            assert test_client.get("/ok").status_code == 200
            assert test_client.get("/not-found").status_code == 404
    finally:
        sdk_client.close()

    assert captured == []


def test_middleware_passes_through_non_http_scopes() -> None:
    called_scopes: list[str] = []

    async def dummy_app(scope: dict[str, object], receive: object, send: object) -> None:
        called_scopes.append(str(scope["type"]))

    sdk_client = OpsPilot(
        "op_live_lifespan",
        transport=httpx.MockTransport(lambda req: httpx.Response(202, json={})),
    )
    middleware = OpsPilotASGIMiddleware(dummy_app, sdk_client)

    import asyncio

    async def noop(*args: object) -> None:
        return None

    try:
        asyncio.run(middleware({"type": "lifespan"}, noop, noop))  # type: ignore[arg-type]
    finally:
        sdk_client.close()

    assert called_scopes == ["lifespan"]
