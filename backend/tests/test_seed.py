from app.services.seed_service import load_primo_seed


def test_primo_seed_exact_sum_and_saturation(client, auth_headers):
    h = auth_headers("primo@example.com")
    r = client.post("/api/seed/primo", headers=h)
    assert r.status_code == 200
    assert r.json()["created"] == 11

    acts = client.get("/api/activities", headers=h).json()
    assert len(acts) == 11
    total_target = sum(a["target_min_week"] for a in acts)
    assert total_target == 10025
    assert 7 * 1440 - total_target == 55
    overhead = client.get("/api/overhead", headers=h).json()
    assert overhead["buffer_pct"] == 10
    useful = int((7 * 1440 - overhead["fixed_overhead_min_week"]) * (1 - overhead["buffer_pct"] / 100))
    assert useful == 9072
    assert total_target - useful == 953

    # idempotency / conflict without replace
    r2 = client.post("/api/seed/primo", headers=h)
    assert r2.status_code == 409
    r3 = client.post("/api/seed/primo", headers=h, params={"replace": "true"})
    assert r3.status_code == 200
    assert r3.json()["created"] == 11
    assert len(client.get("/api/activities", headers=h).json()) == 11


def test_primo_seed_source_file():
    data = load_primo_seed()
    assert sum(a["target_min_week"] for a in data["activities"]) == 10025
    assert sum(a["min_min_week"] for a in data["activities"]) == 6375


def test_template_seed(client, auth_headers):
    h = auth_headers("val@example.com")
    r = client.post("/api/seed/template", headers=h)
    assert r.status_code == 200
    assert r.json()["created"] == 5
    pillars = client.get("/api/pillars", headers=h).json()
    assert [p["name"] for p in pillars] == ["Investigación", "Código", "Salud", "Estudio", "Ocio"]
