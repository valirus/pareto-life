def test_activity_and_pillar_isolation(client, auth_headers):
    ha = auth_headers("alice@example.com")
    hb = auth_headers("bob@example.com")

    client.post("/api/seed/primo", headers=ha)
    acts_a = client.get("/api/activities", headers=ha).json()
    pillars_a = client.get("/api/pillars", headers=ha).json()
    aid = acts_a[0]["id"]
    pid = pillars_a[0]["id"]

    # 3: User B PUT/DELETE activity of A -> 404
    assert client.put(f"/api/activities/{aid}", headers=hb, json={"priority": 1}).status_code == 404
    assert client.delete(f"/api/activities/{aid}", headers=hb).status_code == 404
    assert client.put(f"/api/pillars/{pid}", headers=hb, json={"name": "x"}).status_code == 404
    assert client.delete(f"/api/pillars/{pid}", headers=hb).status_code == 404

    # 5: query user_id=A ignored; returns B's data only
    r = client.get(f"/api/activities?user_id={1}", headers=hb)
    assert r.status_code == 200
    assert r.json() == []

    # 13: SQLi payloads -> safe, no 500
    r = client.post(
        "/api/pillars",
        headers=hb,
        json={"name": "'; DROP TABLE users;--", "color": "#112233", "position": 0},
    )
    assert r.status_code in (201, 422)
    r = client.get("/api/auth/me?user_id=1; DROP TABLE users;--", headers=hb)
    assert r.status_code == 200
    assert r.json()["email"] == "bob@example.com"


def test_sql_injection_email_and_table_intact(client):
    r = client.post("/api/auth/register", json={"email": "'; DROP TABLE--@x.com", "password": "password123"})
    assert r.status_code == 422
    r = client.post("/api/auth/login", json={"email": "'; DROP TABLE users;--", "password": "x"})
    assert r.status_code == 401
    assert client.get("/health").status_code == 200


def test_mass_assignment_ignored(client, auth_headers):
    ha = auth_headers("alice@example.com")
    hb = auth_headers("bob@example.com")
    me_b = client.get("/api/auth/me", headers=hb).json()

    p = client.post(
        "/api/pillars", headers=ha, json={"name": "P", "color": "#112233", "position": 0, "user_id": 999}
    )
    assert p.status_code == 201
    pid = p.json()["id"]

    a = client.post(
        "/api/activities",
        headers=ha,
        json={
            "name": "Act",
            "pillar_id": pid,
            "min_min_week": 10,
            "target_min_week": 20,
            "max_min_week": 30,
            "priority": 3,
            "kind": "flexible_bucket",
            "energy": "medium",
            "chunk_min": 10,
            "chunk_max": 20,
            "user_id": 999,
        },
    )
    assert a.status_code == 201
    aid = a.json()["id"]
    # resource remains owned by A, invisible to B
    assert client.get("/api/activities", headers=ha).json()[0]["id"] == aid
    assert client.get("/api/activities", headers=hb).json() == []
    upd = client.put(f"/api/activities/{aid}", headers=ha, json={"priority": 4, "user_id": me_b["id"]})
    assert upd.status_code == 200
    assert upd.json()["priority"] == 4


def test_sprint_isolation(client, auth_headers):
    ha = auth_headers("alice@example.com")
    hb = auth_headers("bob@example.com")
    r = client.post("/api/sprints", headers=ha, json={"start_date": "2026-01-05"})
    assert r.status_code == 201
    sid = r.json()["id"]
    # 1: B GET sprint of A -> 404 (no ID oracle)
    assert client.get(f"/api/sprints/{sid}", headers=hb).status_code == 404
    assert client.post(f"/api/sprints/{sid}/choose", headers=hb, json={"pareto_solution": {"allocations": {}}}).status_code == 404
    assert client.post(f"/api/sprints/{sid}/deliverables/0/progress", headers=hb, json={"done_min": 1}).status_code == 404
    # 4: B reoptimize sprint of A -> 404
    assert client.post(f"/api/sprints/{sid}/reoptimize", headers=hb, json={"lost_minutes": 60}).status_code == 404
    # list only own
    assert client.get("/api/sprints", headers=hb).json() == []


def test_seed_never_overwrites_other_user(client, auth_headers):
    ha = auth_headers("alice@example.com")
    hb = auth_headers("bob@example.com")
    client.post("/api/seed/primo", headers=ha)
    a_before = client.get("/api/activities", headers=ha).json()
    client.post("/api/seed/primo", headers=hb)
    client.post("/api/seed/primo", headers=hb, params={"replace": "true"})
    a_after = client.get("/api/activities", headers=ha).json()
    assert len(a_after) == len(a_before) == 11
    assert client.post("/api/seed/primo", headers=ha).status_code == 409
