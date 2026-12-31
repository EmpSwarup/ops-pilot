from httpx import AsyncClient

from tests.conftest import auth_headers, register_user


async def test_register_login_me_refresh_rotation_and_logout(client: AsyncClient) -> None:
    reg_resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "Alice@Example.com",
            "password": "Password123!",
            "full_name": "Alice Smith",
            "organization_name": "Acme Corp",
        },
    )
    assert reg_resp.status_code == 201
    reg_data = reg_resp.json()
    assert reg_data["token_type"] == "bearer"
    assert reg_data["user"]["email"] == "alice@example.com"
    assert reg_data["user"]["full_name"] == "Alice Smith"
    assert len(reg_data["organizations"]) == 1
    assert reg_data["organizations"][0]["name"] == "Acme Corp"
    assert reg_data["organizations"][0]["role"] == "owner"

    set_cookie = reg_resp.headers.get("set-cookie", "")
    assert "refresh_token=" in set_cookie
    assert "HttpOnly" in set_cookie
    assert "SameSite=lax" in set_cookie or "samesite=lax" in set_cookie.lower()
    assert "Path=/api/v1/auth" in set_cookie

    # Duplicate email rejected
    dup_resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "alice@example.com",
            "password": "Password123!",
            "full_name": "Alice Again",
        },
    )
    assert dup_resp.status_code == 409
    assert dup_resp.json()["error"]["code"] == "EMAIL_ALREADY_EXISTS"

    # /me with access token
    me_resp = await client.get("/api/v1/auth/me", headers=auth_headers(reg_data["access_token"]))
    assert me_resp.status_code == 200
    assert me_resp.json()["user"]["email"] == "alice@example.com"
    assert me_resp.json()["organizations"][0]["name"] == "Acme Corp"

    # /me without token -> 401
    unauth = await client.get("/api/v1/auth/me")
    assert unauth.status_code == 401
    assert unauth.json()["error"]["code"] == "UNAUTHORIZED"

    # Login wrong password -> 401
    bad_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "alice@example.com", "password": "WrongPassword!"},
    )
    assert bad_login.status_code == 401
    assert bad_login.json()["error"]["code"] == "INVALID_CREDENTIALS"

    # Login success
    login_resp = await client.post(
        "/api/v1/auth/login",
        json={"email": "ALICE@example.com", "password": "Password123!"},
    )
    assert login_resp.status_code == 200
    old_refresh_cookie = login_resp.cookies.get("refresh_token")
    assert old_refresh_cookie

    # Refresh token cannot be used as Bearer access token
    wrong_type = await client.get("/api/v1/auth/me", headers=auth_headers(old_refresh_cookie))
    assert wrong_type.status_code == 401

    # Refresh rotates cookie and issues new access token
    refresh_resp = await client.post("/api/v1/auth/refresh")
    assert refresh_resp.status_code == 200
    refresh_data = refresh_resp.json()
    assert refresh_data["token_type"] == "bearer"
    assert refresh_data["access_token"]
    new_refresh_cookie = refresh_resp.cookies.get("refresh_token")
    assert new_refresh_cookie and new_refresh_cookie != old_refresh_cookie

    # Replaying old rotated refresh token is rejected
    client.cookies.set("refresh_token", old_refresh_cookie, path="/api/v1/auth")
    replay_resp = await client.post("/api/v1/auth/refresh")
    assert replay_resp.status_code == 401
    assert replay_resp.json()["error"]["code"] == "INVALID_REFRESH_TOKEN"

    # Logout clears cookie and revokes current refresh token
    client.cookies.set("refresh_token", new_refresh_cookie, path="/api/v1/auth")
    logout_resp = await client.post("/api/v1/auth/logout")
    assert logout_resp.status_code == 204

    client.cookies.set("refresh_token", new_refresh_cookie, path="/api/v1/auth")
    after_logout = await client.post("/api/v1/auth/refresh")
    assert after_logout.status_code == 401


async def test_register_default_org_name(client: AsyncClient) -> None:
    data = await register_user(client, email="solo@example.com", full_name="Solo Dev")
    assert data["organizations"][0]["name"] == "Solo Dev's Workspace"
    assert data["organizations"][0]["role"] == "owner"
