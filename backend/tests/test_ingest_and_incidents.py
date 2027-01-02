import asyncio
from datetime import UTC, datetime, timedelta
from uuid import UUID

from httpx import AsyncClient
from sqlalchemy import select

from app.models.incident import ErrorEvent
from app.models.project import ApiKey
from tests.conftest import auth_headers, register_user


async def _setup_org_project_key(
    client: AsyncClient,
    *,
    email: str,
    org_name: str,
    project_name: str = "Payments Service",
    rate_limit_per_min: int = 120,
) -> dict:
    reg = await register_user(
        client, email=email, full_name=f"{org_name} Owner", organization_name=org_name
    )
    hdrs = auth_headers(reg["access_token"])
    org_id = reg["organizations"][0]["id"]
    proj = (
        await client.post(
            f"/api/v1/orgs/{org_id}/projects",
            json={"name": project_name, "platform": "python"},
            headers=hdrs,
        )
    ).json()
    key = (
        await client.post(
            f"/api/v1/orgs/{org_id}/projects/{proj['id']}/keys",
            json={"name": "Ingest Key", "rate_limit_per_min": rate_limit_per_min},
            headers=hdrs,
        )
    ).json()
    return {
        "user": reg["user"],
        "headers": hdrs,
        "org_id": org_id,
        "project": proj,
        "key": key,
        "raw_key": key["raw_key"],
    }


async def test_api_key_validation_rate_limit_and_idempotency(
    client: AsyncClient, db_session
) -> None:
    setup = await _setup_org_project_key(
        client,
        email="ingest@acme.io",
        org_name="Acme Ingest",
        rate_limit_per_min=3,
    )
    raw_key = setup["raw_key"]

    payload = {
        "error_type": "OperationalError",
        "message": (
            "DB failed postgres://user:topsecret@db:5432/prod for alice@acme.io "
            "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.sig12345678"
        ),
        "service_name": "payment-service",
        "environment": "production",
        "release": "v1.4.2",
        "request_context": {"method": "POST", "path": "/pay", "authorization": "Bearer secret"},
        "tags": {"region": "us-east-1", "api_key": "op_live_1234567890"},
    }

    # Missing & invalid keys -> 401
    assert (await client.post("/api/v1/ingest/errors", json=payload)).status_code == 401
    bad_key = await client.post(
        "/api/v1/ingest/errors",
        json=payload,
        headers={"X-API-Key": "op_live_invalid_key"},
    )
    assert bad_key.status_code == 401
    assert bad_key.json()["error"]["code"] == "INVALID_API_KEY"

    # First valid ingest with Idempotency-Key -> 202 + secrets redacted + last_used_at updated
    first = await client.post(
        "/api/v1/ingest/errors",
        json=payload,
        headers={"X-API-Key": raw_key, "Idempotency-Key": "idem-001"},
    )
    assert first.status_code == 202, first.text
    first_data = first.json()
    assert first_data["is_new_incident"] is True
    assert first_data["triage_status"] == "pending"
    assert first_data["redactions_applied"] >= 5

    stored_event = (
        await db_session.execute(
            select(ErrorEvent).where(ErrorEvent.id == UUID(first_data["event_id"]))
        )
    ).scalar_one()
    assert "topsecret" not in stored_event.message
    assert "alice@acme.io" not in stored_event.message
    assert stored_event.request_context["authorization"] == "[REDACTED_TOKEN]"

    stored_key = (
        await db_session.execute(select(ApiKey).where(ApiKey.id == UUID(setup["key"]["id"])))
    ).scalar_one()
    assert stored_key.last_used_at is not None

    # Replay with same Idempotency-Key -> returns same event/incident, does not double count
    replay = await client.post(
        "/api/v1/ingest/errors",
        json=payload,
        headers={"X-API-Key": raw_key, "Idempotency-Key": "idem-001"},
    )
    assert replay.status_code == 202
    replay_data = replay.json()
    assert replay_data["event_id"] == first_data["event_id"]
    assert replay_data["incident_id"] == first_data["incident_id"]
    assert replay_data["is_new_incident"] is False

    inc_detail = (
        await client.get(
            f"/api/v1/orgs/{setup['org_id']}/incidents/{first_data['incident_id']}",
            headers=setup["headers"],
        )
    ).json()
    assert inc_detail["occurrence_count"] == 1

    # 3rd request allowed, 4th exceeds rate_limit_per_min=3 -> 429 + Retry-After
    third = await client.post(
        "/api/v1/ingest/errors",
        json=payload,
        headers={"X-API-Key": raw_key},
    )
    assert third.status_code == 202

    limited = await client.post(
        "/api/v1/ingest/errors",
        json=payload,
        headers={"X-API-Key": raw_key},
    )
    assert limited.status_code == 429
    assert limited.json()["error"]["code"] == "RATE_LIMIT_EXCEEDED"
    assert int(limited.headers["Retry-After"]) >= 1

    # Revoked API key -> 401
    rev = await client.delete(
        f"/api/v1/orgs/{setup['org_id']}/projects/{setup['project']['id']}/keys/{setup['key']['id']}",
        headers=setup["headers"],
    )
    assert rev.status_code == 204
    revoked_resp = await client.post(
        "/api/v1/ingest/errors",
        json=payload,
        headers={"X-API-Key": raw_key},
    )
    assert revoked_resp.status_code == 401


async def test_concurrent_duplicate_ingestion_creates_single_incident(
    client: AsyncClient,
) -> None:
    setup = await _setup_org_project_key(
        client,
        email="concurrency@acme.io",
        org_name="Concurrency Co",
        rate_limit_per_min=100,
    )
    payload = {
        "error_type": "QueuePoolTimeout",
        "message": "QueuePool limit of size 5 overflow 10 reached",
        "stack_trace": (
            'Traceback (most recent call last):\n'
            '  File "/app/payments/db.py", line 27, in checkout\n'
            '    return pool.connect()\n'
            'QueuePoolTimeout: pool exhausted'
        ),
        "service_name": "payment-service",
        "environment": "production",
    }

    responses = await asyncio.gather(
        *[
            client.post(
                "/api/v1/ingest/errors",
                json=payload,
                headers={"X-API-Key": setup["raw_key"]},
            )
            for _ in range(10)
        ]
    )

    assert all(r.status_code == 202 for r in responses)
    bodies = [r.json() for r in responses]
    incident_ids = {b["incident_id"] for b in bodies}
    event_ids = {b["event_id"] for b in bodies}
    assert len(incident_ids) == 1
    assert len(event_ids) == 10
    assert sum(1 for b in bodies if b["is_new_incident"]) == 1

    incident_id = next(iter(incident_ids))
    detail = (
        await client.get(
            f"/api/v1/orgs/{setup['org_id']}/incidents/{incident_id}",
            headers=setup["headers"],
        )
    ).json()
    assert detail["occurrence_count"] == 10
    assert len(detail["recent_events"]) == 10

    events_page = (
        await client.get(
            f"/api/v1/orgs/{setup['org_id']}/incidents/{incident_id}/events?limit=5&offset=0",
            headers=setup["headers"],
        )
    ).json()
    assert events_page["total"] == 10
    assert len(events_page["items"]) == 5


async def test_incident_workflow_reopen_analyze_raw_and_audit_logs(client: AsyncClient) -> None:
    setup = await _setup_org_project_key(
        client, email="ops@workflow.io", org_name="Workflow Ops"
    )
    member = await register_user(client, email="eng@workflow.io", full_name="Engineer One")
    outsider = await register_user(client, email="outsider@other.io", full_name="Outsider")
    org_id = setup["org_id"]
    project_id = setup["project"]["id"]

    await client.post(
        f"/api/v1/orgs/{org_id}/members",
        json={"email": "eng@workflow.io", "role": "member"},
        headers=setup["headers"],
    )
    member_hdrs = auth_headers(member["access_token"])

    # Manual analyze-raw paste (by a regular member)
    raw_trace = (
        "Traceback (most recent call last):\n"
        '  File "/app/worker/jobs.py", line 88, in run_job\n'
        "    raise ValueError('bad payload for user@workflow.io')\n"
        "ValueError: bad payload for user@workflow.io"
    )
    raw_resp = await client.post(
        f"/api/v1/orgs/{org_id}/projects/{project_id}/analyze-raw",
        json={"raw_log": raw_trace, "environment": "staging"},
        headers=member_hdrs,
    )
    assert raw_resp.status_code == 202, raw_resp.text
    raw_data = raw_resp.json()
    assert raw_data["is_new_incident"] is True
    assert raw_data["redactions_applied"] >= 1
    incident_id = raw_data["incident_id"]

    # Empty analyze-raw payload -> 422
    empty_raw = await client.post(
        f"/api/v1/orgs/{org_id}/projects/{project_id}/analyze-raw",
        json={"environment": "staging"},
        headers=member_hdrs,
    )
    assert empty_raw.status_code == 422

    # List & filter incidents
    now = datetime.now(UTC)
    filtered = await client.get(
        f"/api/v1/orgs/{org_id}/incidents",
        params={
            "project_id": project_id,
            "status": "open",
            "environment": "staging",
            "q": "ValueError",
            "date_from": (now - timedelta(hours=1)).isoformat(),
            "date_to": (now + timedelta(hours=1)).isoformat(),
        },
        headers=member_hdrs,
    )
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1
    assert filtered.json()["items"][0]["id"] == incident_id

    # Assigning non-member rejected -> 400
    bad_assign = await client.patch(
        f"/api/v1/orgs/{org_id}/incidents/{incident_id}",
        json={"assignee_id": outsider["user"]["id"]},
        headers=member_hdrs,
    )
    assert bad_assign.status_code == 400
    assert bad_assign.json()["error"]["code"] == "INVALID_ASSIGNEE"

    # Resolve incident with assignee + resolution_note
    resolved = await client.patch(
        f"/api/v1/orgs/{org_id}/incidents/{incident_id}",
        json={
            "status": "resolved",
            "severity": "high",
            "assignee_id": member["user"]["id"],
            "resolution_note": "Added schema guard before job execution.",
        },
        headers=member_hdrs,
    )
    assert resolved.status_code == 200
    r_data = resolved.json()
    assert r_data["status"] == "resolved"
    assert r_data["severity"] == "high"
    assert r_data["resolved_at"] is not None
    assert r_data["assignee"]["email"] == "eng@workflow.io"

    # Comments CRUD
    c_resp = await client.post(
        f"/api/v1/orgs/{org_id}/incidents/{incident_id}/comments",
        json={"body": "Verified fix in staging."},
        headers=member_hdrs,
    )
    assert c_resp.status_code == 201
    assert c_resp.json()["author"]["email"] == "eng@workflow.io"

    c_list = await client.get(
        f"/api/v1/orgs/{org_id}/incidents/{incident_id}/comments",
        headers=member_hdrs,
    )
    assert c_list.status_code == 200
    assert len(c_list.json()) == 1

    # Re-ingesting the same error auto-reopens the resolved incident and writes audit log
    reoccur = await client.post(
        f"/api/v1/orgs/{org_id}/projects/{project_id}/analyze-raw",
        json={"raw_log": raw_trace, "environment": "staging"},
        headers=member_hdrs,
    )
    assert reoccur.status_code == 202
    assert reoccur.json()["incident_id"] == incident_id
    assert reoccur.json()["is_new_incident"] is False

    reopened_detail = (
        await client.get(
            f"/api/v1/orgs/{org_id}/incidents/{incident_id}",
            headers=member_hdrs,
        )
    ).json()
    assert reopened_detail["status"] == "open"
    assert reopened_detail["resolved_at"] is None
    assert reopened_detail["occurrence_count"] == 2

    # Audit logs capture incident, member, and api_key actions
    inc_audit = (
        await client.get(
            f"/api/v1/orgs/{org_id}/audit-logs",
            params={"resource_type": "incident", "resource_id": incident_id},
            headers=setup["headers"],
        )
    ).json()
    actions = {item["action"] for item in inc_audit["items"]}
    assert {"incident.resolved", "incident.commented", "incident.reopened"}.issubset(actions)

    all_audit = (
        await client.get(f"/api/v1/orgs/{org_id}/audit-logs", headers=setup["headers"])
    ).json()
    all_actions = {item["action"] for item in all_audit["items"]}
    assert {"api_key.created", "member.added"}.issubset(all_actions)


async def test_phase2_multi_tenant_isolation(client: AsyncClient) -> None:
    org_a = await _setup_org_project_key(client, email="a@tenant.io", org_name="Tenant A")
    org_b = await _setup_org_project_key(client, email="b@tenant.io", org_name="Tenant B")

    # Ingest an error into Org B
    ingest_b = await client.post(
        "/api/v1/ingest/errors",
        json={
            "error_type": "KeyError",
            "message": "missing key tenant_b_secret",
            "service_name": "secret-svc",
        },
        headers={"X-API-Key": org_b["raw_key"]},
    )
    assert ingest_b.status_code == 202
    inc_b_id = ingest_b.json()["incident_id"]

    # 1. Org A calling Org B's org routes -> 403
    for method, path, body in [
        ("GET", f"/api/v1/orgs/{org_b['org_id']}/incidents", None),
        ("GET", f"/api/v1/orgs/{org_b['org_id']}/incidents/{inc_b_id}", None),
        ("PATCH", f"/api/v1/orgs/{org_b['org_id']}/incidents/{inc_b_id}", {"status": "resolved"}),
        ("GET", f"/api/v1/orgs/{org_b['org_id']}/incidents/{inc_b_id}/events", None),
        ("GET", f"/api/v1/orgs/{org_b['org_id']}/incidents/{inc_b_id}/comments", None),
        (
            "POST",
            f"/api/v1/orgs/{org_b['org_id']}/incidents/{inc_b_id}/comments",
            {"body": "hijack"},
        ),
        (
            "POST",
            f"/api/v1/orgs/{org_b['org_id']}/projects/{org_b['project']['id']}/analyze-raw",
            {"message": "inject"},
        ),
        ("GET", f"/api/v1/orgs/{org_b['org_id']}/audit-logs", None),
    ]:
        resp = await client.request(method, path, json=body, headers=org_a["headers"])
        assert resp.status_code == 403, f"Expected 403 for {method} {path}, got {resp.status_code}"

    # 2. Org A IDOR: using Org A's org_id with Org B's incident/project IDs -> 404
    for method, path, body in [
        ("GET", f"/api/v1/orgs/{org_a['org_id']}/incidents/{inc_b_id}", None),
        ("PATCH", f"/api/v1/orgs/{org_a['org_id']}/incidents/{inc_b_id}", {"status": "resolved"}),
        ("GET", f"/api/v1/orgs/{org_a['org_id']}/incidents/{inc_b_id}/events", None),
        ("GET", f"/api/v1/orgs/{org_a['org_id']}/incidents/{inc_b_id}/comments", None),
        (
            "POST",
            f"/api/v1/orgs/{org_a['org_id']}/incidents/{inc_b_id}/comments",
            {"body": "idor"},
        ),
        (
            "POST",
            f"/api/v1/orgs/{org_a['org_id']}/projects/{org_b['project']['id']}/analyze-raw",
            {"message": "idor"},
        ),
    ]:
        resp = await client.request(method, path, json=body, headers=org_a["headers"])
        assert resp.status_code == 404, f"Expected 404 for {method} {path}, got {resp.status_code}"

    # 3. Org A's incident & audit log lists do not leak Org B's records
    a_incidents = (
        await client.get(f"/api/v1/orgs/{org_a['org_id']}/incidents", headers=org_a["headers"])
    ).json()
    assert a_incidents["total"] == 0

    b_incident = (
        await client.get(
            f"/api/v1/orgs/{org_b['org_id']}/incidents/{inc_b_id}", headers=org_b["headers"]
        )
    ).json()
    assert b_incident["status"] == "open"
    assert b_incident["occurrence_count"] == 1
