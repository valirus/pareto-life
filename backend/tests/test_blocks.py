from datetime import date

from app.optimizer.blocks import BlocksInfeasible, COMER_WINDOWS, generate_blocks
from app.optimizer.capacity import useful_capacity
from app.optimizer.types import ActivitySpec
from tests.test_pareto import primo_specs

ALLOC = {
    1: 3400,
    2: 650,
    3: 1500,
    4: 690,
    5: 300,
    6: 600,
    7: 180,
    8: 300,
    9: 300,
    10: 600,
    11: 240,
}


def _by_activity(blocks, specs):
    by_name = {b["name"]: [] for b in blocks}
    for b in blocks:
        by_name[b["name"]].append(b)
    return by_name


def test_blocks_constraints_windows_energy_and_deliverables():
    specs = primo_specs()
    cap = useful_capacity(10, 0)
    result = generate_blocks(specs, ALLOC, cap, date(2026, 1, 5), time_limit=15)
    blocks = result["blocks"]
    by_name = _by_activity(blocks, specs)
    spec_by_name = {s.name: s for s in specs}

    # 1) Duración total y chunk sizes
    for s in specs:
        b_list = by_name[s.name]
        total = sum(b["end_min"] - b["start_min"] for b in b_list)
        T = 2 * ALLOC[s.id]
        # Calendar total matches the weekly allocation exactly, anchors included
        # (fix §9.x: no silent clamping between weekly allocation and calendar).
        assert total == T
        for b in b_list:
            dur = b["end_min"] - b["start_min"]
            assert s.chunk_min <= dur <= s.chunk_max

    # 2) Dormir: exactly 1 per day, 14 blocks; every night ends by 07:30 the
    # next morning (day_base + 1440 + 450), including day 13 (fix §9.x).
    dormir = by_name["Dormir"]
    assert len(dormir) == 14
    assert sorted(b["day"] for b in dormir) == list(range(14))
    for b in dormir:
        tod = b["start_min"] - b["day"] * 1440
        assert 1260 <= tod <= 1380  # 21:00-23:00
        assert b["end_min"] <= (b["day"] + 1) * 1440 + 450

    # 3) Comer: exactly 3 per day, one per window
    comer = by_name["Comer"]
    assert len(comer) == 42
    seen = set()
    for b in comer:
        base = b["day"] * 1440
        tod_s = b["start_min"] - base
        tod_e = b["end_min"] - base
        matched = [i for i, (ws, we) in enumerate(COMER_WINDOWS) if ws <= tod_s and tod_e <= we]
        assert len(matched) == 1
        seen.add((b["day"], matched[0]))
    assert len(seen) == 42

    # 4) No overlaps
    ordered = sorted(blocks, key=lambda b: b["start_min"])
    for a, b in zip(ordered, ordered[1:]):
        if a["name"] == "Dormir" and a["day"] == 13:
            continue
        assert a["end_min"] <= b["start_min"]

    # 5) Daily saturation (blocks count in their start day)
    for d in range(14):
        total = sum(
            b["end_min"] - b["start_min"]
            for b in blocks
            if b["start_min"] // 1440 == d and b["day"] == d
        )
        assert total <= cap.U_d

    # 6) Energy hard windows
    for b in blocks:
        s = spec_by_name[b["name"]]
        if s.energy == "high" and s.name != "Dormir":
            base = (b["start_min"] // 1440) * 1440
            assert b["start_min"] - base >= 360
            assert b["end_min"] - base <= 1200
        if s.energy == "low" and s.name != "Comer":
            base = (b["start_min"] // 1440) * 1440
            assert b["start_min"] - base >= 720
            assert b["end_min"] - base <= 1440

    # 7) Deliverables: min(n_blocks_semana, 5) distinct days per week
    deliverables = result["deliverables"]
    for d in deliverables:
        week = d["week"]
        start_d = (week - 1) * 7
        end_d = start_d + 7
        days = {b["day"] for b in by_name[d["activity"]] if start_d <= b["day"] < end_d}
        assert len(days) >= d["target_days"]
        assert d["target_days"] <= 5
    # Estudio P (n=4 -> 2 days/week), Hobby Basket (n=5 -> 2 days/week), Voluntariado (5)
    td = {d["activity"]: d["target_days"] for d in deliverables}
    assert td["Estudio P."] == 2
    assert td["Hobby Basket"] == 2
    assert td["Voluntariado"] == 5

    # 4) Reunión semanal fixed_preferred is preferred, not forced into Sunday 09-12
    cong = by_name["Reunión semanal"]
    total_cong = sum(b["end_min"] - b["start_min"] for b in cong)
    assert total_cong == 2 * ALLOC[4]
    outside = [
        b
        for b in cong
        if not (
            ((date(2026, 1, 5).weekday() + b["day"]) % 7 == 6)
            and (b["start_min"] - b["day"] * 1440 >= 540)
            and (b["end_min"] - b["day"] * 1440 <= 720)
        )
    ]
    assert len(outside) > 0
    assert result["energy_relaxed"] is False


def test_blocks_energy_soft_fallback():
    spec = ActivitySpec(
        id=1,
        name="Bloque imposible",
        pillar="Propósito",
        min_min_week=600,
        target_min_week=600,
        max_min_week=600,
        priority=5,
        kind="flexible_bucket",
        energy="high",
        chunk_min=1200,
        chunk_max=1200,
    )
    cap = useful_capacity(10, 0)
    result = generate_blocks([spec], {1: 600}, cap, date(2026, 1, 5), time_limit=10)
    assert result["energy_relaxed"] is True
    assert len(result["blocks"]) == 1
    b = result["blocks"][0]
    assert b["end_min"] - b["start_min"] == 1200


def test_blocks_infeasible_explained():
    spec = ActivitySpec(
        id=1,
        name="Micro",
        pillar="Propósito",
        min_min_week=1,
        target_min_week=1,
        max_min_week=1,
        priority=3,
        kind="flexible_bucket",
        energy="medium",
        chunk_min=10,
        chunk_max=20,
    )
    cap = useful_capacity(10, 0)
    try:
        generate_blocks([spec], {1: 1}, cap, date(2026, 1, 5))
        raise AssertionError("expected BlocksInfeasible")
    except BlocksInfeasible as exc:
        assert "no admite" in exc.message


def test_sprint_api_draft_choose_progress(client, auth_headers):
    h = auth_headers("primo@example.com")
    client.post("/api/seed/primo", headers=h)
    acts = client.get("/api/activities", headers=h).json()
    allocs = {str(a["id"]): ALLOC[i + 1] for i, a in enumerate(acts)}

    # draft creation (fix 7)
    r = client.post("/api/sprints", headers=h, json={"start_date": "2026-01-05"})
    assert r.status_code == 201
    sprint = r.json()
    assert sprint["blocks_json"] is None
    assert sprint["pareto_choice_json"] is None

    # choose
    r = client.post(
        f"/api/sprints/{sprint['id']}/choose",
        headers=h,
        json={"pareto_solution": {"allocations": allocs, "axis_scores": [1, 2, 3], "solver": "milp"}},
    )
    assert r.status_code == 200, r.text
    detail = r.json()
    assert len(detail["blocks_json"]) > 100
    assert len(detail["deliverables_json"]) >= 8

    # progress
    r = client.post(
        f"/api/sprints/{sprint['id']}/deliverables/0/progress",
        headers=h,
        json={"done_min": 120},
    )
    assert r.status_code == 200
    assert r.json()["done_min"] == 120
    assert client.get(f"/api/sprints/{sprint['id']}", headers=h).json()["deliverables_json"][0]["done_min"] == 120


def test_sprint_invalid_timezone_rejected(client, auth_headers):
    # fix §9.x: SprintIn validates timezone against IANA -> HTTP 422 si inválida
    h = auth_headers("tz@example.com")
    ok = client.post(
        "/api/sprints", headers=h, json={"start_date": "2026-01-05", "timezone": "America/Lima"}
    )
    assert ok.status_code == 201
    for bad in ("Mars/Olympus_Mons", "Not/AZone", ""):
        r = client.post(
            "/api/sprints", headers=h, json={"start_date": "2026-01-05", "timezone": bad}
        )
        assert r.status_code == 422, bad
