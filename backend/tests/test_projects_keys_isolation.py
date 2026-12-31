from uuid import UUID

from httpx import AsyncClient
from sqlalchemy import select

from app.core.security import hash_api_key
from app.models.project import ApiKey
from tests.conftest import auth_headers, register_user


async def test_projects_and_api_keys_lifecycle(client: AsyncClient, db_session) -> None:
    owner = await register_user(
        client,
        email="dev@alpha.io",
        full_name="Alpha Owner",
        organization_name="Alpha Inc",
    )
    member = await register_user(client, email="viewer@alpha.io", full_name="Alpha Viewer")
    owner_hdrs = auth_headers(owner["access_token"])
    member_hdrs = auth_headers(member["access_token"])
    org_id = owner["organizations"][0]["id"]

    await client.post(
        f"/api/v1/orgs/{org_id}/members",
        json={"email": "viewer@alpha.io", "role": "member"},
        headers=owner_hdrs,
    )

    # Create project
    proj_resp = await client.post(
        f"/api/v1/orgs/{org_id}/projects",
        json={"name": "Payments API", "platform": "python"},
        headers=owner_hdrs,
    )
    assert proj_resp.status_code == 201
    project = proj_resp.json()
    assert project["slug"] == "payments-api"
    assert project["platform"] == "python"
    project_id = project["id"]

    # Invalid platform rejected
    bad_proj = await client.post(
        f"/api/v1/orgs/{org_id}/projects",
        json={"name": "Rust Service", "platform": "rust"},
        headers=owner_hdrs,
    )
    assert bad_proj.status_code == 422

    # Mint API key returns raw_key once
    key_resp = await client.post(
        f"/api/v1/orgs/{org_id}/projects/{project_id}/keys",
        json={"name": "Prod Ingest", "rate_limit_per_min": 240},
        headers=owner_hdrs,
    )
    assert key_resp.status_code == 201
    created_key = key_resp.json()
    raw_key = created_key["raw_key"]
    assert raw_key.startswith("op_live_")
    assert created_key["key_prefix"] == raw_key[:16]
    assert created_key["is_active"] is True
    assert created_key["rate_limit_per_min"] == 240
    assert "key_hash" not in created_key

    # Verify DB stores SHA-256 hash, never raw key
    db_key = (
        await db_session.execute(select(ApiKey).where(ApiKey.id == UUID(created_key["id"])))
    ).scalar_one()
    assert db_key.key_hash == hash_api_key(raw_key)
    assert db_key.key_hash != raw_key

    # GET keys never leaks raw_key or key_hash
    list_keys = await client.get(
        f"/api/v1/orgs/{org_id}/projects/{project_id}/keys",
        headers=member_hdrs,
    )
    assert list_keys.status_code == 200
    keys_payload = list_keys.json()
    assert len(keys_payload) == 1
    assert "raw_key" not in keys_payload[0]
    assert "key_hash" not in keys_payload[0]
    assert keys_payload[0]["key_prefix"] == raw_key[:16]

    # Member cannot mint or revoke keys
    member_mint = await client.post(
        f"/api/v1/orgs/{org_id}/projects/{project_id}/keys",
        json={"name": "Unauthorized"},
        headers=member_hdrs,
    )
    assert member_mint.status_code == 403

    member_revoke = await client.delete(
        f"/api/v1/orgs/{org_id}/projects/{project_id}/keys/{created_key['id']}",
        headers=member_hdrs,
    )
    assert member_revoke.status_code == 403

    # Owner revokes key (soft revoke)
    revoke_resp = await client.delete(
        f"/api/v1/orgs/{org_id}/projects/{project_id}/keys/{created_key['id']}",
        headers=owner_hdrs,
    )
    assert revoke_resp.status_code == 204

    keys_after = (
        await client.get(
            f"/api/v1/orgs/{org_id}/projects/{project_id}/keys",
            headers=owner_hdrs,
        )
    ).json()
    assert keys_after[0]["is_active"] is False
    assert keys_after[0]["revoked_at"] is not None


async def test_strict_multi_tenant_isolation(client: AsyncClient) -> None:
    org_a_user = await register_user(
        client,
        email="owner@orga.io",
        full_name="Org A Owner",
        organization_name="Org A",
    )
    org_b_user = await register_user(
        client,
        email="owner@orgb.io",
        full_name="Org B Owner",
        organization_name="Org B",
    )

    hdrs_a = auth_headers(org_a_user["access_token"])
    hdrs_b = auth_headers(org_b_user["access_token"])
    org_a_id = org_a_user["organizations"][0]["id"]
    org_b_id = org_b_user["organizations"][0]["id"]

    # Create project & key in Org A
    proj_a = (
        await client.post(
            f"/api/v1/orgs/{org_a_id}/projects",
            json={"name": "Org A Service", "platform": "python"},
            headers=hdrs_a,
        )
    ).json()

    # Create project, key, and member in Org B
    proj_b = (
        await client.post(
            f"/api/v1/orgs/{org_b_id}/projects",
            json={"name": "Org B Secret Service", "platform": "node"},
            headers=hdrs_b,
        )
    ).json()
    key_b = (
        await client.post(
            f"/api/v1/orgs/{org_b_id}/projects/{proj_b['id']}/keys",
            json={"name": "Org B Key"},
            headers=hdrs_b,
        )
    ).json()
    members_b = (await client.get(f"/api/v1/orgs/{org_b_id}/members", headers=hdrs_b)).json()
    org_b_member_id = members_b[0]["id"]

    # 1. Direct cross-org path access is blocked with 403
    for method, path, body in [
        ("GET", f"/api/v1/orgs/{org_b_id}/projects", None),
        ("POST", f"/api/v1/orgs/{org_b_id}/projects", {"name": "Inject", "platform": "go"}),
        ("GET", f"/api/v1/orgs/{org_b_id}/projects/{proj_b['id']}/keys", None),
        ("POST", f"/api/v1/orgs/{org_b_id}/projects/{proj_b['id']}/keys", {"name": "Steal"}),
        ("DELETE", f"/api/v1/orgs/{org_b_id}/projects/{proj_b['id']}/keys/{key_b['id']}", None),
        ("GET", f"/api/v1/orgs/{org_b_id}/members", None),
        ("POST", f"/api/v1/orgs/{org_b_id}/members", {"email": "owner@orga.io", "role": "owner"}),
        ("PATCH", f"/api/v1/orgs/{org_b_id}/members/{org_b_member_id}", {"role": "member"}),
        ("DELETE", f"/api/v1/orgs/{org_b_id}/members/{org_b_member_id}", None),
    ]:
        resp = await client.request(method, path, json=body, headers=hdrs_a)
        assert resp.status_code == 403, f"Expected 403 for {method} {path}, got {resp.status_code}"

    # 2. IDOR attempt: Org A uses its own org_id in URL with Org B's resource UUIDs -> 404
    for method, path, body in [
        ("GET", f"/api/v1/orgs/{org_a_id}/projects/{proj_b['id']}/keys", None),
        ("POST", f"/api/v1/orgs/{org_a_id}/projects/{proj_b['id']}/keys", {"name": "IDOR Key"}),
        ("DELETE", f"/api/v1/orgs/{org_a_id}/projects/{proj_b['id']}/keys/{key_b['id']}", None),
        ("DELETE", f"/api/v1/orgs/{org_a_id}/projects/{proj_a['id']}/keys/{key_b['id']}", None),
        ("PATCH", f"/api/v1/orgs/{org_a_id}/members/{org_b_member_id}", {"role": "member"}),
        ("DELETE", f"/api/v1/orgs/{org_a_id}/members/{org_b_member_id}", None),
    ]:
        resp = await client.request(method, path, json=body, headers=hdrs_a)
        assert resp.status_code == 404, f"Expected 404 for {method} {path}, got {resp.status_code}"

    # 3. Verify Org B's project, key, and member remain completely intact
    b_keys = (
        await client.get(f"/api/v1/orgs/{org_b_id}/projects/{proj_b['id']}/keys", headers=hdrs_b)
    ).json()
    assert len(b_keys) == 1
    assert b_keys[0]["id"] == key_b["id"]
    assert b_keys[0]["is_active"] is True

    b_members = (await client.get(f"/api/v1/orgs/{org_b_id}/members", headers=hdrs_b)).json()
    assert len(b_members) == 1
    assert b_members[0]["role"] == "owner"
