from datetime import UTC, datetime, timedelta
from uuid import UUID

from httpx import AsyncClient
from sqlalchemy import update

from app.models.incident import Incident
from tests.conftest import auth_headers, register_user


async def _create_project_and_key(
    client: AsyncClient, org_id: str, headers: dict[str, str], name: str
) -> tuple[str, str]:
    proj = (
        await client.post(
            f"/api/v1/orgs/{org_id}/projects",
            json={"name": name, "platform": "python"},
            headers=headers,
        )
    ).json()
    key = (
        await client.post(
            f"/api/v1/orgs/{org_id}/projects/{proj['id']}/keys",
            json={"name": f"{name} Key"},
            headers=headers,
        )
    ).json()
    return proj["id"], key["raw_key"]


async def test_overview_metrics_ranges_filters_mttr_and_isolation(
    client: AsyncClient, db_session
) -> None:
    org_a = await register_user(
        client, email="metrics-a@acme.io", full_name="Metrics A", organization_name="Metrics A"
    )
    org_b = await register_user(
        client, email="metrics-b@acme.io", full_name="Metrics B", organization_name="Metrics B"
    )
    hdrs_a = auth_headers(org_a["access_token"])
    hdrs_b = auth_headers(org_b["access_token"])
    org_a_id = org_a["organizations"][0]["id"]
    org_b_id = org_b["organizations"][0]["id"]

    # Empty org overview returns zero-filled buckets and null MTTR
    empty_24h = await client.get(f"/api/v1/orgs/{org_a_id}/metrics/overview", headers=hdrs_a)
    assert empty_24h.status_code == 200
    empty_data = empty_24h.json()
    assert empty_data["range"] == "24h"
    assert empty_data["total_events"] == 0
    assert empty_data["mttr_minutes"] is None
    assert empty_data["by_severity"] == {"critical": 0, "high": 0, "medium": 0, "low": 0}
    assert len(empty_data["error_volume"]) == 24
    assert all(p["count"] == 0 for p in empty_data["error_volume"])

    proj1_id, key1 = await _create_project_and_key(client, org_a_id, hdrs_a, "Payments")
    proj2_id, key2 = await _create_project_and_key(client, org_a_id, hdrs_a, "Auth")
    _, key_b = await _create_project_and_key(client, org_b_id, hdrs_b, "Org B Svc")

    now = datetime.now(UTC)

    # Ingest events across buckets, services, and environments for Org A
    # 1. Recent production critical incident (2 events in last 2 hours)
    inc1_resp = await client.post(
        "/api/v1/ingest/errors",
        json={
            "error_type": "PaymentTimeout",
            "message": "Gateway timeout",
            "service_name": "payment-service",
            "environment": "production",
            "occurred_at": (now - timedelta(hours=1)).isoformat(),
        },
        headers={"X-API-Key": key1},
    )
    assert inc1_resp.status_code == 202
    inc1_id = inc1_resp.json()["incident_id"]

    await client.post(
        "/api/v1/ingest/errors",
        json={
            "error_type": "PaymentTimeout",
            "message": "Gateway timeout",
            "service_name": "payment-service",
            "environment": "production",
            "occurred_at": now.isoformat(),
        },
        headers={"X-API-Key": key1},
    )
    await client.patch(
        f"/api/v1/orgs/{org_a_id}/incidents/{inc1_id}",
        json={"severity": "critical", "status": "investigating"},
        headers=hdrs_a,
    )

    # 2. Staging open high incident (1 event 3 days ago -> outside 24h, inside 7d/30d)
    inc2_resp = await client.post(
        "/api/v1/ingest/errors",
        json={
            "error_type": "TokenVerifyError",
            "message": "Bad signature",
            "service_name": "auth-service",
            "environment": "staging",
            "occurred_at": (now - timedelta(days=3)).isoformat(),
        },
        headers={"X-API-Key": key2},
    )
    inc2_id = inc2_resp.json()["incident_id"]
    await client.patch(
        f"/api/v1/orgs/{org_a_id}/incidents/{inc2_id}",
        json={"severity": "high"},
        headers=hdrs_a,
    )

    # 3. Resolved incident (1 event 10 days ago -> only inside 30d; excluded from by_severity)
    first_seen_resolved = now - timedelta(days=10)
    inc3_resp = await client.post(
        "/api/v1/ingest/errors",
        json={
            "error_type": "CacheMissSpike",
            "message": "Redis evictions",
            "service_name": "payment-service",
            "environment": "production",
            "occurred_at": first_seen_resolved.isoformat(),
        },
        headers={"X-API-Key": key1},
    )
    inc3_id = inc3_resp.json()["incident_id"]
    await client.patch(
        f"/api/v1/orgs/{org_a_id}/incidents/{inc3_id}",
        json={"severity": "low", "status": "resolved", "resolution_note": "Increased maxmemory"},
        headers=hdrs_a,
    )
    # Pin deterministic 45.5-minute resolution duration for exact MTTR verification
    await db_session.execute(
        update(Incident)
        .where(Incident.id == UUID(inc3_id))
        .values(
            first_seen_at=first_seen_resolved,
            resolved_at=first_seen_resolved + timedelta(minutes=45, seconds=30),
        )
    )
    await db_session.commit()

    # Ingest noise into Org B to confirm strict tenant isolation
    await client.post(
        "/api/v1/ingest/errors",
        json={
            "error_type": "OrgBError",
            "message": "Must never appear in Org A",
            "service_name": "org-b-service",
            "environment": "production",
            "occurred_at": now.isoformat(),
        },
        headers={"X-API-Key": key_b},
    )

    # 24h overview: 2 events, 1 open + 1 investigating + 1 resolved, MTTR=45.5, by_severity active
    ov_24h = (
        await client.get(
            f"/api/v1/orgs/{org_a_id}/metrics/overview",
            params={"range": "24h"},
            headers=hdrs_a,
        )
    ).json()
    assert ov_24h["range"] == "24h"
    assert ov_24h["total_events"] == 2
    assert len(ov_24h["error_volume"]) == 24
    assert sum(p["count"] for p in ov_24h["error_volume"]) == 2
    assert ov_24h["open_incidents"] == 1
    assert ov_24h["investigating_incidents"] == 1
    assert ov_24h["resolved_incidents"] == 1
    assert ov_24h["mttr_minutes"] == 45.5
    assert ov_24h["by_severity"] == {"critical": 1, "high": 1, "medium": 0, "low": 0}
    assert ov_24h["available_services"] == ["auth-service", "payment-service"]
    assert ov_24h["available_environments"] == ["production", "staging"]

    # 7d overview: 7 daily buckets, includes 2 recent + 1 from 3d ago = 3 events
    ov_7d = (
        await client.get(
            f"/api/v1/orgs/{org_a_id}/metrics/overview",
            params={"range": "7d"},
            headers=hdrs_a,
        )
    ).json()
    assert ov_7d["range"] == "7d"
    assert len(ov_7d["error_volume"]) == 7
    assert ov_7d["total_events"] == 3

    # 30d overview: 30 daily buckets, includes all 4 events
    ov_30d = (
        await client.get(
            f"/api/v1/orgs/{org_a_id}/metrics/overview",
            params={"range": "30d"},
            headers=hdrs_a,
        )
    ).json()
    assert ov_30d["range"] == "30d"
    assert len(ov_30d["error_volume"]) == 30
    assert ov_30d["total_events"] == 4

    # Filter by project_id + environment + service_name
    filtered = (
        await client.get(
            f"/api/v1/orgs/{org_a_id}/metrics/overview",
            params={
                "range": "30d",
                "project_id": proj2_id,
                "environment": "staging",
                "service_name": "auth-service",
            },
            headers=hdrs_a,
        )
    ).json()
    assert filtered["total_events"] == 1
    assert filtered["open_incidents"] == 1
    assert filtered["investigating_incidents"] == 0
    assert filtered["resolved_incidents"] == 0
    assert filtered["mttr_minutes"] is None
    assert filtered["by_severity"] == {"critical": 0, "high": 1, "medium": 0, "low": 0}
    # Available dropdown facets stay populated for the whole org
    assert filtered["available_services"] == ["auth-service", "payment-service"]
    assert filtered["available_environments"] == ["production", "staging"]

    # Org A cannot read Org B's metrics -> 403
    forbidden = await client.get(f"/api/v1/orgs/{org_b_id}/metrics/overview", headers=hdrs_a)
    assert forbidden.status_code == 403
    assert proj1_id != proj2_id
