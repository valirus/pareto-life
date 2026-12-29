import base64
import json
from datetime import datetime, timedelta, timezone

import jwt

from app.config import Settings, get_settings


def _b64(data: dict) -> str:
    raw = json.dumps(data, separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def test_register_login_me_logout(client):
    r = client.post("/api/auth/register", json={"email": "A@Example.com", "password": "password123"})
    assert r.status_code == 201
    body = r.json()
    assert body["email"] == "a@example.com"
    assert "password_hash" not in body
    assert "SECRET_KEY" not in json.dumps(body)

    r = client.post("/api/auth/register", json={"email": "a@example.com", "password": "password123"})
    assert r.status_code == 409

    r = client.post("/api/auth/login", json={"email": "a@example.com", "password": "wrongpass1"})
    assert r.status_code == 401
    r2 = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "wrongpass1"})
    assert r2.status_code == 401
    assert r.json()["detail"] == r2.json()["detail"]

    r = client.post("/api/auth/login", json={"email": "A@example.com", "password": "password123"})
    assert r.status_code == 200
    token = r.json()["access_token"]
    assert r.json()["token_type"] == "bearer"
    assert r.json()["expires_in"] == 24 * 3600

    h = {"Authorization": f"Bearer {token}"}
    r = client.get("/api/auth/me", headers=h)
    assert r.status_code == 200
    assert "password_hash" not in r.text
    assert client.post("/api/auth/logout", headers=h).status_code == 200


def test_negative_auth_protection(client):
    # 6: no Authorization -> 401
    assert client.get("/api/auth/me").status_code == 401
    # 7: expired JWT -> 401. Keys used where weak-key policy is NOT the point
    # must be at least 32 bytes (RFC 7518 §3.2 / Settings.validate_runtime).
    settings = get_settings()
    assert len(settings.secret_key.encode()) >= 32
    expired = jwt.encode(
        {"sub": "1", "exp": datetime.now(timezone.utc) - timedelta(hours=1)},
        settings.secret_key,
        algorithm="HS256",
    )
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {expired}"}).status_code == 401
    # 8: forged signature (wrong key, still >= 32 bytes)
    forged = jwt.encode(
        {"sub": "1", "exp": 9999999999},
        "a-different-secret-key-that-is-at-least-32-bytes",
        algorithm="HS256",
    )
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    # 9: alg none
    none_token = f"{_b64({'alg': 'none', 'typ': 'JWT'})}.{_b64({'sub': '1', 'exp': 9999999999})}."
    assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {none_token}"}).status_code == 401
    # 10: production weak/missing secret refused at startup
    for weak in ("", "short", "x" * 31):
        s = Settings(_env_file=None, APP_ENV="production", SECRET_KEY=weak)
        try:
            s.validate_runtime()
            raise AssertionError("expected RuntimeError")
        except RuntimeError:
            pass
    ok = Settings(_env_file=None, APP_ENV="production", SECRET_KEY="x" * 32)
    ok.validate_runtime()
    # 12: response never leaks password hash or secret
    r = client.post("/api/auth/register", json={"email": "b@example.com", "password": "password123"})
    assert "argon2" not in r.text and "password_hash" not in r.text
