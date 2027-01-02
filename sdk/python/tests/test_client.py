from __future__ import annotations

import json
import logging
import uuid
from datetime import datetime

import httpx
import pytest

from opspilot import OpsPilot, OpsPilotClient


def test_client_alias_and_context_manager() -> None:
    assert OpsPilotClient is OpsPilot

    transport = httpx.MockTransport(lambda req: httpx.Response(202, json={"ok": True}))
    with OpsPilot("op_live_test", transport=transport) as client:
        assert client.capture_message("hello") == {"ok": True}

    assert client._client.is_closed


def test_empty_api_key_rejected() -> None:
    with pytest.raises(ValueError, match="api_key"):
        OpsPilot("   ")


def test_capture_exception_payload_and_headers() -> None:
    captured: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        return httpx.Response(
            202,
            json={
                "event_id": "evt-1",
                "incident_id": "inc-1",
                "is_new_incident": True,
                "triage_status": "pending",
                "redactions_applied": 0,
            },
        )

    with OpsPilot(
        "op_live_secret123",
        base_url="https://ops.example.com/",
        service_name="payment-service",
        environment="staging",
        release="v1.4.2",
        transport=httpx.MockTransport(handler),
    ) as client:
        try:
            raise RuntimeError("pool exhausted")
        except RuntimeError as exc:
            result = client.capture_exception(
                exc,
                request_context={"method": "POST", "path": "/api/payments", "duration_ms": 42},
                tags={"region": "us-east-1"},
            )

    assert result is not None
    assert result["event_id"] == "evt-1"
    assert len(captured) == 1

    req = captured[0]
    assert req.method == "POST"
    assert str(req.url) == "https://ops.example.com/api/v1/ingest/errors"
    assert req.headers["X-API-Key"] == "op_live_secret123"
    # Auto-generated Idempotency-Key must be a valid UUID4
    parsed_key = uuid.UUID(req.headers["Idempotency-Key"])
    assert parsed_key.version == 4

    body = json.loads(req.content)
    assert body["error_type"] == "RuntimeError"
    assert body["message"] == "pool exhausted"
    assert "Traceback (most recent call last):" in body["stack_trace"]
    assert "RuntimeError: pool exhausted" in body["stack_trace"]
    assert body["service_name"] == "payment-service"
    assert body["environment"] == "staging"
    assert body["release"] == "v1.4.2"
    assert body["request_context"] == {"method": "POST", "path": "/api/payments", "duration_ms": 42}
    assert body["tags"] == {"region": "us-east-1"}
    assert body["occurred_at"].endswith("Z")
    datetime.fromisoformat(body["occurred_at"].replace("Z", "+00:00"))


def test_capture_exception_empty_message_and_explicit_idempotency_key() -> None:
    captured: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        return httpx.Response(202, json={"event_id": "evt-2"})

    with OpsPilot("op_live_key", transport=httpx.MockTransport(handler)) as client:
        client.capture_exception(ValueError(), idempotency_key="idem-fixed-123")

    req = captured[0]
    assert req.headers["Idempotency-Key"] == "idem-fixed-123"
    body = json.loads(req.content)
    assert body["error_type"] == "ValueError"
    assert body["message"] == "ValueError"
    assert body["request_context"] == {}
    assert body["tags"] == {}
    assert body["release"] is None


def test_capture_message_payload_and_headers() -> None:
    captured: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(request)
        return httpx.Response(202, json={"event_id": "evt-msg"})

    with OpsPilot(
        "op_live_msg",
        service_name="worker",
        environment="production",
        release="2027.01",
        transport=httpx.MockTransport(handler),
    ) as client:
        res = client.capture_message(
            "Upstream timed out",
            error_type="GatewayTimeout",
            raw_log="ERROR gateway timeout after 3000ms",
            request_context={"path": "/sync"},
            tags={"queue": "default"},
            idempotency_key="msg-idem-1",
        )

    assert res == {"event_id": "evt-msg"}
    req = captured[0]
    assert req.headers["X-API-Key"] == "op_live_msg"
    assert req.headers["Idempotency-Key"] == "msg-idem-1"

    body = json.loads(req.content)
    assert body["error_type"] == "GatewayTimeout"
    assert body["message"] == "Upstream timed out"
    assert body["raw_log"] == "ERROR gateway timeout after 3000ms"
    assert body["service_name"] == "worker"
    assert body["environment"] == "production"
    assert body["release"] == "2027.01"
    assert body["request_context"] == {"path": "/sync"}
    assert body["tags"] == {"queue": "default"}
    assert body["occurred_at"].endswith("Z")


def test_swallows_http_and_network_errors_by_default(caplog: pytest.LogCaptureFixture) -> None:
    def failing_http(request: httpx.Request) -> httpx.Response:
        return httpx.Response(503, json={"error": {"code": "UNAVAILABLE"}})

    def failing_network(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    with caplog.at_level(logging.WARNING, logger="opspilot"):
        with OpsPilot("op_live_key", transport=httpx.MockTransport(failing_http)) as client:
            assert client.capture_message("still safe") is None

        with OpsPilot("op_live_key", transport=httpx.MockTransport(failing_network)) as client:
            assert client.capture_exception(RuntimeError("boom")) is None

    assert len(caplog.records) == 2


def test_raise_on_error_propagates_http_and_network_failures() -> None:
    def failing_http(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"code": "UNAUTHORIZED"}})

    def failing_network(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    with (
        OpsPilot(
            "op_live_bad",
            raise_on_error=True,
            transport=httpx.MockTransport(failing_http),
        ) as client,
        pytest.raises(httpx.HTTPStatusError),
    ):
        client.capture_message("should raise")

    with (
        OpsPilot(
            "op_live_bad",
            raise_on_error=True,
            transport=httpx.MockTransport(failing_network),
        ) as client,
        pytest.raises(httpx.ReadTimeout),
    ):
        client.capture_exception(RuntimeError("should raise"))
