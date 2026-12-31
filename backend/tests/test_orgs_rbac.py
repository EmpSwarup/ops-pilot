from httpx import AsyncClient

from tests.conftest import auth_headers, register_user


async def test_orgs_rbac_and_last_owner_protection(client: AsyncClient) -> None:
    owner = await register_user(
        client,
        email="owner@acme.io",
        full_name="Owner One",
        organization_name="Acme",
    )
    admin = await register_user(client, email="admin@acme.io", full_name="Admin User")
    member = await register_user(client, email="member@acme.io", full_name="Member User")

    owner_hdrs = auth_headers(owner["access_token"])
    admin_hdrs = auth_headers(admin["access_token"])
    member_hdrs = auth_headers(member["access_token"])
    org_id = owner["organizations"][0]["id"]

    # Create a second organization
    new_org = await client.post("/api/v1/orgs", json={"name": "Second Org"}, headers=owner_hdrs)
    assert new_org.status_code == 201
    assert new_org.json()["role"] == "owner"

    # Owner adds member and admin
    add_member = await client.post(
        f"/api/v1/orgs/{org_id}/members",
        json={"email": "member@acme.io", "role": "member"},
        headers=owner_hdrs,
    )
    assert add_member.status_code == 201
    member_membership_id = add_member.json()["id"]

    add_admin = await client.post(
        f"/api/v1/orgs/{org_id}/members",
        json={"email": "admin@acme.io", "role": "admin"},
        headers=owner_hdrs,
    )
    assert add_admin.status_code == 201
    admin_membership_id = add_admin.json()["id"]

    # Member can list members
    list_resp = await client.get(f"/api/v1/orgs/{org_id}/members", headers=member_hdrs)
    assert list_resp.status_code == 200
    members = list_resp.json()
    assert len(members) == 3
    owner_membership_id = next(m["id"] for m in members if m["email"] == "owner@acme.io")

    # Member is blocked from admin actions
    for method, url, body in [
        ("POST", f"/api/v1/orgs/{org_id}/members", {"email": "nobody@acme.io", "role": "member"}),
        ("PATCH", f"/api/v1/orgs/{org_id}/members/{admin_membership_id}", {"role": "member"}),
        ("DELETE", f"/api/v1/orgs/{org_id}/members/{admin_membership_id}", None),
        ("POST", f"/api/v1/orgs/{org_id}/projects", {"name": "Blocked", "platform": "python"}),
    ]:
        resp = await client.request(method, url, json=body, headers=member_hdrs)
        assert resp.status_code == 403
        assert resp.json()["error"]["code"] == "INSUFFICIENT_PERMISSIONS"

    # Admin cannot modify owner or promote to owner
    promote_owner = await client.patch(
        f"/api/v1/orgs/{org_id}/members/{member_membership_id}",
        json={"role": "owner"},
        headers=admin_hdrs,
    )
    assert promote_owner.status_code == 403

    demote_owner_by_admin = await client.patch(
        f"/api/v1/orgs/{org_id}/members/{owner_membership_id}",
        json={"role": "admin"},
        headers=admin_hdrs,
    )
    assert demote_owner_by_admin.status_code == 403

    # Last owner cannot be demoted or removed
    demote_last = await client.patch(
        f"/api/v1/orgs/{org_id}/members/{owner_membership_id}",
        json={"role": "admin"},
        headers=owner_hdrs,
    )
    assert demote_last.status_code == 400
    assert demote_last.json()["error"]["code"] == "LAST_OWNER_PROTECTED"

    remove_last = await client.delete(
        f"/api/v1/orgs/{org_id}/members/{owner_membership_id}",
        headers=owner_hdrs,
    )
    assert remove_last.status_code == 400
    assert remove_last.json()["error"]["code"] == "LAST_OWNER_PROTECTED"

    # Once a second owner exists, original owner can be demoted
    make_second_owner = await client.patch(
        f"/api/v1/orgs/{org_id}/members/{admin_membership_id}",
        json={"role": "owner"},
        headers=owner_hdrs,
    )
    assert make_second_owner.status_code == 200
    assert make_second_owner.json()["role"] == "owner"

    demote_original = await client.patch(
        f"/api/v1/orgs/{org_id}/members/{owner_membership_id}",
        json={"role": "admin"},
        headers=owner_hdrs,
    )
    assert demote_original.status_code == 200
    assert demote_original.json()["role"] == "admin"

    # Admin can remove regular member
    del_member = await client.delete(
        f"/api/v1/orgs/{org_id}/members/{member_membership_id}",
        headers=owner_hdrs,
    )
    assert del_member.status_code == 204
