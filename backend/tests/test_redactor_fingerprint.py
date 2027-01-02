from uuid import uuid4

from app.services.fingerprint import FingerprintService
from app.services.redactor import RedactionService


def test_redactor_scrubs_all_secret_and_pii_categories() -> None:
    jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c"  # noqa: E501
    aws_key = "AKIAIOSFODNN7EXAMPLE"
    openai_key = "sk-proj-abc1234567890XYZdef"
    google_key = "AIzaSyD-1234567890abcdefGHIJKL"
    opspilot_key = "op_live_abcdef1234567890"
    gh_pat = "ghp_1234567890abcdefGHIJKL"
    gh_oauth = "gho_1234567890abcdefGHIJKL"
    slack_tok = "xoxb-123456789012-abcdefghij"
    pg_url = "postgresql://admin:s3cr3tPass@db.internal:5432/prod"
    mysql_url = "mysql://root:myPass123@10.0.0.5:3306/app"
    redis_url = "redis://:redisSecret@cache.internal:6379/0"
    mongo_url = "mongodb+srv://mongoUser:mongoPass@cluster0.mongodb.net/db"

    message = (
        f"Auth failed Bearer {jwt} for alice@example.com with {aws_key} "
        f"and {openai_key} and {google_key}"
    )
    stack_trace = (
        f"Connecting to {pg_url} and {redis_url} and {mongo_url} and {mysql_url}\n"
        f"Keys: {opspilot_key} {gh_pat} {gh_oauth} {slack_tok}\n"
        f"Raw JWT: {jwt}"
    )
    raw_log = (
        "password=SuperSecret123 passwd='OtherSecret' "
        'secret="TopSecretVal" api_key=my_custom_key token=rawtok999'
    )
    request_context = {
        "method": "POST",
        "path": "/api/payments",
        "headers": {
            "Authorization": f"Bearer {jwt}",
            "Cookie": "session_id=xyz",
            "Set-Cookie": "sid=abc",
            "X-API-Key": opspilot_key,
            "X-User-Email": "bob@company.org",
        },
    }
    tags = {
        "password": "hidden",
        "token": "tok_123",
        "secret": "shh",
        "owner": "carol@company.org",
        "region": "us-east-1",
    }

    result = RedactionService.redact_payload(
        message=message,
        stack_trace=stack_trace,
        raw_log=raw_log,
        request_context=request_context,
        tags=tags,
    )

    serialized = str(
        (result.message, result.stack_trace, result.raw_log, result.request_context, result.tags)
    )
    for forbidden in (
        jwt,
        aws_key,
        openai_key,
        google_key,
        opspilot_key,
        gh_pat,
        gh_oauth,
        slack_tok,
        "s3cr3tPass",
        "myPass123",
        "redisSecret",
        "mongoPass",
        "SuperSecret123",
        "OtherSecret",
        "TopSecretVal",
        "my_custom_key",
        "rawtok999",
        "alice@example.com",
        "bob@company.org",
        "carol@company.org",
        "session_id=xyz",
        "sid=abc",
        "hidden",
        "tok_123",
        "shh",
    ):
        assert forbidden not in serialized, f"Secret leaked: {forbidden}"

    assert "[REDACTED_TOKEN]" in result.message
    assert "[REDACTED_EMAIL]" in result.message
    assert "[REDACTED_API_KEY]" in result.message
    assert "[REDACTED_CONN_STRING]" in (result.stack_trace or "")
    assert "[REDACTED_SECRET]" in (result.raw_log or "")
    assert result.request_context["headers"]["Authorization"] == "[REDACTED_TOKEN]"
    assert result.request_context["headers"]["Cookie"] == "[REDACTED_SECRET]"
    assert result.request_context["headers"]["Set-Cookie"] == "[REDACTED_SECRET]"
    assert result.request_context["headers"]["X-API-Key"] == "[REDACTED_API_KEY]"
    assert result.request_context["headers"]["X-User-Email"] == "[REDACTED_EMAIL]"
    assert result.tags["region"] == "us-east-1"
    assert result.redaction_count >= 24


def test_fingerprint_normalizes_dynamic_values_and_groups_stack_frames() -> None:
    project_id = uuid4()

    msg1 = (
        "Order 550e8400-e29b-41d4-a716-446655440000 failed at 2027-01-02T10:15:30Z "
        "from 10.24.5.12 ptr 0x7fff5fbff710 retry 3"
    )
    msg2 = (
        "Order 11111111-2222-3333-4444-555555555555 failed at 2027-01-02T11:45:00.123Z "
        "from 192.168.1.99 ptr 0x0000deadbeef retry 99"
    )
    fp1 = FingerprintService.compute_fingerprint(
        project_id=project_id,
        service_name="billing",
        error_type="TimeoutError",
        message=msg1,
    )
    fp2 = FingerprintService.compute_fingerprint(
        project_id=project_id,
        service_name="billing",
        error_type="TimeoutError",
        message=msg2,
    )
    assert fp1 == fp2

    # Different error type yields different fingerprint
    fp3 = FingerprintService.compute_fingerprint(
        project_id=project_id,
        service_name="billing",
        error_type="ValueError",
        message=msg1,
    )
    assert fp3 != fp1

    # Stack trace ignores site-packages frames and line number drift
    tb1 = """Traceback (most recent call last):
  File "/usr/local/lib/python3.12/site-packages/starlette/routing.py", line 70, in app
    await route.handle(scope, receive, send)
  File "/app/src/api/payments.py", line 42, in charge
    return service.execute(order_id)
  File "/app/src/services/stripe_client.py", line 108, in execute
    raise OperationalError("pool exhausted")
OperationalError: pool exhausted"""

    tb2 = """Traceback (most recent call last):
  File "/usr/local/lib/python3.12/site-packages/starlette/routing.py", line 79, in app
    await route.handle(scope, receive, send)
  File "/app/src/api/payments.py", line 55, in charge
    return service.execute(order_id)
  File "/app/src/services/stripe_client.py", line 121, in execute
    raise OperationalError("pool exhausted for order 999")
OperationalError: pool exhausted for order 999"""

    frames = FingerprintService.extract_frames(tb1)
    assert frames == ["src/api/payments.py:charge", "src/services/stripe_client.py:execute"]

    stack_fp1 = FingerprintService.compute_fingerprint(
        project_id=project_id,
        service_name="payments",
        error_type="OperationalError",
        message="pool exhausted",
        stack_trace=tb1,
    )
    stack_fp2 = FingerprintService.compute_fingerprint(
        project_id=project_id,
        service_name="payments",
        error_type="OperationalError",
        message="different detail",
        stack_trace=tb2,
    )
    assert stack_fp1 == stack_fp2
