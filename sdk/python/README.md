# OpsPilot Python SDK

Lightweight Python client and ASGI/FastAPI middleware for sending errors and log events to OpsPilot (`POST /api/v1/ingest/errors`).

## Install

```bash
pip install -e ./sdk/python
```

With development/test dependencies:

```bash
uv sync --extra dev
```

## Quick Start

```python
from opspilot import OpsPilot

with OpsPilot(
    api_key="op_live_your_key",
    base_url="http://localhost:8000",
    service_name="payment-service",
    environment="production",
    release="v1.4.2",
) as client:
    try:
        1 / 0
    except ZeroDivisionError as exc:
        client.capture_exception(
            exc,
            request_context={"method": "POST", "path": "/api/payments"},
            tags={"region": "us-east-1"},
        )

    client.capture_message(
        "Payment gateway timed out after 3 retries",
        error_type="GatewayTimeout",
        raw_log="2026-12-31T13:30:00Z ERROR upstream timeout",
        tags={"provider": "stripe"},
    )
```

`OpsPilotClient` is provided as an alias for `OpsPilot`. By default, transport and HTTP errors are logged as warnings and return `None` so telemetry never crashes your app; pass `raise_on_error=True` to propagate errors.

## FastAPI / ASGI Middleware

```python
from fastapi import FastAPI
from opspilot import OpsPilot, OpsPilotASGIMiddleware

app = FastAPI()
opspilot = OpsPilot(
    api_key="op_live_your_key",
    base_url="http://localhost:8000",
    service_name="billing-api",
    environment="production",
)
app.add_middleware(OpsPilotASGIMiddleware, client=opspilot)
```

`OpsPilotASGIMiddleware` captures unhandled HTTP exceptions with `method`, `path`, and `duration_ms` (never attaching raw headers such as `Authorization`, `Cookie`, or `X-API-Key`) and re-raises the original exception untouched.
