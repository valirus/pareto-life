from datetime import date

from app.optimizer.blocks import generate_blocks
from app.optimizer.capacity import useful_capacity
from app.optimizer.types import ActivitySpec


def test_blank_account_50h_without_sleep_schedules_cleanly():
    spec = ActivitySpec(
        id=1,
        name="Estudio",
        pillar="Estudio / Trabajo",
        min_min_week=2550,
        target_min_week=3000,
        max_min_week=3450,
        priority=5,
        kind="flexible_deliverable",
        energy="high",
        chunk_min=60,
        chunk_max=180,
        fixed_slots=None,
    )
    cap = useful_capacity(buffer_pct=10, fixed_overhead_min_week=0)
    res = generate_blocks([spec], {1: 3000}, cap, date(2026, 12, 29))
    assert res["energy_relaxed"] is False
    assert sum(b["end_min"] - b["start_min"] for b in res["blocks"]) == 6000


def test_auto_classify_and_auto_organize_blank_account(client, auth_headers):
    h = auth_headers("clean@example.com")
    # Crear 4 actividades sin elegir área, con auto_classify=True
    for payload in [
        {"name": "Dormir", "min_min_week": 2500, "target_min_week": 2940, "max_min_week": 4100, "priority": 5, "kind": "anchor_daily", "energy": "medium", "chunk_min": 60, "chunk_max": 180, "auto_classify": True},
        {"name": "Estudio", "min_min_week": 2000, "target_min_week": 2940, "max_min_week": 4100, "priority": 5, "kind": "flexible_deliverable", "energy": "medium", "chunk_min": 30, "chunk_max": 180, "auto_classify": True},
        {"name": "Ejercicio", "min_min_week": 210, "target_min_week": 420, "max_min_week": 600, "priority": 4, "kind": "flexible_deliverable", "energy": "medium", "chunk_min": 30, "chunk_max": 120, "auto_classify": True},
        {"name": "Ocio", "min_min_week": 120, "target_min_week": 240, "max_min_week": 360, "priority": 2, "kind": "flexible_bucket", "energy": "medium", "chunk_min": 30, "chunk_max": 120, "auto_classify": True},
    ]:
        r = client.post("/api/activities", headers=h, json=payload)
        assert r.status_code == 201, r.text

    acts = {a["name"]: a for a in client.get("/api/activities", headers=h).json()}
    assert acts["Dormir"]["pillar_name"] == "Descanso"
    assert acts["Dormir"]["energy"] == "rest"
    assert acts["Dormir"]["max_min_week"] == 2940  # no infla sueño a 66h
    assert acts["Estudio"]["pillar_name"] == "Estudio / Trabajo"
    assert acts["Estudio"]["energy"] == "high"
    assert acts["Ejercicio"]["pillar_name"] == "Salud"
    assert acts["Ocio"]["pillar_name"] == "Ocio / Personal"

    # Overhead estimado por transiciones > 0
    ov = client.get("/api/overhead", headers=h).json()
    assert ov["fixed_overhead_min_week"] > 0

    # Pareto + generar sprint de 14 días debe funcionar sin error
    pareto = client.post("/api/optimize/pareto", headers=h, json={"solver": "milp"})
    assert pareto.status_code == 200, pareto.text
    sol = pareto.json()["solutions"][0]
    sp = client.post(
        "/api/sprints",
        headers=h,
        json={"start_date": "2026-12-29", "timezone": "America/Lima", "pareto_solution": sol},
    )
    assert sp.status_code == 201, sp.text
    assert len(sp.json()["blocks_json"]) > 20


def test_ai_assistant_modifies_commute_overhead(client, auth_headers):
    h = auth_headers("commute@example.com")
    client.post("/api/seed/template", headers=h)
    r = client.post(
        "/api/ai/chat",
        headers=h,
        json={"message": "Tardo en ir al trabajo 30 min normalmente"},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["patch"] is not None
    op = body["patch"]["ops"][0]
    assert op["op"] == "set_buffer"
    assert op["value"]["fixed_overhead_min_week"] == 300  # 30m ida+vuelta x 5 días

    pid = body["patch_id"]
    sim = client.post(f"/api/ai/patches/{pid}/simulate", headers=h, json={})
    assert sim.status_code == 200, sim.text
    app = client.post(f"/api/ai/patches/{pid}/apply", headers=h, json={"confirm": True})
    assert app.status_code == 200, app.text
    ov = client.get("/api/overhead", headers=h).json()
    assert ov["fixed_overhead_min_week"] == 300
