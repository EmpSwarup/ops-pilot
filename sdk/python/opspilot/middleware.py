from __future__ import annotations

import time
from collections.abc import Awaitable, Callable, MutableMapping
from typing import Any

from opspilot.client import OpsPilot

Scope = MutableMapping[str, Any]
Receive = Callable[[], Awaitable[MutableMapping[str, Any]]]
Send = Callable[[MutableMapping[str, Any]], Awaitable[None]]
ASGIApp = Callable[[Scope, Receive, Send], Awaitable[None]]


class OpsPilotASGIMiddleware:
    """ASGI middleware that captures unhandled HTTP exceptions without touching headers."""

    def __init__(self, app: ASGIApp, client: OpsPilot) -> None:
        self.app = app
        self.client = client

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope.get("type") != "http":
            await self.app(scope, receive, send)
            return

        start = time.perf_counter()
        try:
            await self.app(scope, receive, send)
        except Exception as exc:
            duration_ms = round((time.perf_counter() - start) * 1000, 2)
            # Only attach safe request metadata; never forward raw headers.
            self.client.capture_exception(
                exc,
                request_context={
                    "method": scope.get("method", ""),
                    "path": scope.get("path", ""),
                    "duration_ms": duration_ms,
                },
            )
            raise
