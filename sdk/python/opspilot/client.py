from __future__ import annotations

import logging
import traceback
import uuid
from datetime import UTC, datetime
from typing import Any

import httpx

logger = logging.getLogger("opspilot")

INGEST_PATH = "/api/v1/ingest/errors"


def _utc_now_iso() -> str:
    return datetime.now(UTC).isoformat().replace("+00:00", "Z")


class OpsPilot:
    """Lightweight synchronous client for OpsPilot error and log ingestion."""

    def __init__(
        self,
        api_key: str,
        *,
        base_url: str = "http://localhost:8000",
        service_name: str = "default",
        environment: str = "production",
        release: str | None = None,
        timeout: float = 3.0,
        raise_on_error: bool = False,
        transport: httpx.BaseTransport | None = None,
    ) -> None:
        if not api_key or not api_key.strip():
            raise ValueError("api_key must be a non-empty string")

        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.service_name = service_name
        self.environment = environment
        self.release = release
        self.timeout = timeout
        self.raise_on_error = raise_on_error
        self._client = httpx.Client(
            base_url=self.base_url,
            timeout=timeout,
            transport=transport,
        )

    def __enter__(self) -> OpsPilot:
        return self

    def __exit__(self, *args: object) -> None:
        self.close()

    def close(self) -> None:
        self._client.close()

    def capture_exception(
        self,
        exc: BaseException,
        *,
        request_context: dict[str, Any] | None = None,
        tags: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any] | None:
        error_type = type(exc).__name__
        stack_trace = "".join(traceback.format_exception(type(exc), exc, exc.__traceback__))
        payload: dict[str, Any] = {
            "error_type": error_type,
            "message": str(exc) or error_type,
            "stack_trace": stack_trace,
            "service_name": self.service_name,
            "environment": self.environment,
            "release": self.release,
            "request_context": dict(request_context) if request_context is not None else {},
            "tags": dict(tags) if tags is not None else {},
            "occurred_at": _utc_now_iso(),
        }
        return self._send(payload, idempotency_key=idempotency_key)

    def capture_message(
        self,
        message: str,
        *,
        error_type: str = "LogEvent",
        raw_log: str | None = None,
        request_context: dict[str, Any] | None = None,
        tags: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> dict[str, Any] | None:
        payload: dict[str, Any] = {
            "error_type": error_type,
            "message": message,
            "raw_log": raw_log,
            "service_name": self.service_name,
            "environment": self.environment,
            "release": self.release,
            "request_context": dict(request_context) if request_context is not None else {},
            "tags": dict(tags) if tags is not None else {},
            "occurred_at": _utc_now_iso(),
        }
        return self._send(payload, idempotency_key=idempotency_key)

    def _send(
        self,
        payload: dict[str, Any],
        *,
        idempotency_key: str | None = None,
    ) -> dict[str, Any] | None:
        headers = {
            "X-API-Key": self.api_key,
            "Idempotency-Key": idempotency_key or str(uuid.uuid4()),
        }
        try:
            response = self._client.post(INGEST_PATH, json=payload, headers=headers)
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError) as exc:
            if self.raise_on_error:
                raise
            logger.warning("OpsPilot failed to ingest event: %s", exc)
            return None


OpsPilotClient = OpsPilot
