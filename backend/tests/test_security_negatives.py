"""Negative security tests from the phase-10 audit (#21, #22)."""
from fastapi.testclient import TestClient


def test_foreign_user_id_ignored_in_optimize_endpoints(client, auth_headers):
    """#21: a client-supplied user_id must not override the authenticated user."""
    h_a = auth_headers("neg_a@example.com")
    h_b = auth_headers("neg_b@example.com")
    # A gets the full Primo profile; B starts with nothing.
    assert client.post("/api/seed/primo", headers=h_a).status_code == 200
    me_a = client.get("/api/auth/me", headers=h_a).json()
    me_b = client.get("/api/auth/me", headers=h_b).json()
    assert me_a["id"] != me_b["id"]

    # B claims A's user_id in both query and body: both must be ignored and
    # B's own (empty) context used -> 422 "no active activities", not A's plan.
    r = client.post(
        f"/api/optimize/pareto?user_id={me_a['id']}",
        headers=h_b,
        json={"solver": "milp", "user_id": me_a["id"]},
    )
    assert r.status_code == 422, r.text
    r = client.get(f"/api/optimize/benchmark?user_id={me_a['id']}", headers=h_b)
    assert r.status_code == 422, r.text

    # After seeding B's own template, the same payload runs on B's data only
    # (5 template activities, not A's 11 Primo ones).
    assert client.post("/api/seed/template", headers=h_b).status_code == 200
    r = client.post(
        "/api/optimize/pareto", headers=h_b, json={"solver": "milp", "user_id": me_a["id"]}
    )
    assert r.status_code == 200, r.text
    assert len(r.json()["solutions"][0]["allocations"]) == 5
    r = client.get("/api/optimize/benchmark", headers=h_b)
    assert r.status_code == 200, r.text


def test_cors_preflight_rejected_in_production(monkeypatch):
    """#22: preflight from an origin outside CORS_ORIGINS gets no allow header."""
    from app import config as config_mod
    from app.main import create_app

    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("SECRET_KEY", "prod-cors-test-secret-key-with-32-bytes!")
    monkeypatch.setenv("CORS_ORIGINS", "https://app.example.com")
    config_mod.get_settings.cache_clear()
    try:
        prod_app = create_app()
        tc = TestClient(prod_app)

        allowed = tc.options(
            "/api/auth/me",
            headers={
                "Origin": "https://app.example.com",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert allowed.headers.get("access-control-allow-origin") == "https://app.example.com"

        rejected = tc.options(
            "/api/auth/me",
            headers={
                "Origin": "https://evil.example",
                "Access-Control-Request-Method": "GET",
            },
        )
        assert rejected.status_code in (200, 400)
        acao = rejected.headers.get("access-control-allow-origin")
        assert acao is None or acao != "https://evil.example"
    finally:
        config_mod.get_settings.cache_clear()