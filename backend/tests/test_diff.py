from datetime import date

from app.schemas.sprint import CrisisIn, CrisisWindow, UrgentEventIn
from app.services.diff_service import build_diff
from app.services.reoptimize_service import parse_crisis
from tests.test_pareto import primo_specs

PLAN_A = {
    1: 3470,
    2: 665,
    3: 1800,
    4: 690,
    5: 330,
    6: 700,
    7: 115,
    8: 300,
    9: 210,
    10: 360,
    11: 120,
}

# Plan B for lost_minutes=600 (U'=8472): cut lowest marginal utility segments.
PLAN_B = {
    1: 3470,
    2: 665,
    3: 1800,
    4: 690,
    5: 330,
    6: 647,
    7: 90,
    8: 180,
    9: 120,
    10: 360,
    11: 120,
}


def test_build_diff_hand_calculated_primo():
    specs = primo_specs()
    rows, total = build_diff(specs, PLAN_A, PLAN_B)
    by_name = {r["activity"]: r for r in rows}

    # 11 rows, all integer deltas and exact hand-calculated utility losses
    assert len(rows) == 11
    expected_loss = {
        "Estudio B.": 16.96,  # 0.32 * 53
        "Estudio P.": 6.0,  # 0.24 * 25
        "Hobby Guitarra": 28.8,  # 0.24 * 120
        "Hobby Basket": 21.6,  # 0.24 * 90
    }
    for name, row in by_name.items():
        assert isinstance(row["plan_a_min"], int)
        assert isinstance(row["plan_b_min"], int)
        assert row["delta_min"] == row["plan_b_min"] - row["plan_a_min"]
        assert row["utility_loss"] == expected_loss.get(name, 0.0)
    assert by_name["Estudio B."]["delta_min"] == -53
    assert by_name["Hobby Guitarra"]["delta_min"] == -120
    assert by_name["Hobby Basket"]["delta_min"] == -90
    assert by_name["Estudio P."]["delta_min"] == -25
    assert by_name["Estudio P."]["pct_target"] == 50.0
    assert by_name["Hobby Guitarra"]["pct_target"] == 42.9
    assert by_name["Hobby Basket"]["pct_target"] == 40.0
    assert by_name["Estudio P."]["pct_target"] == 50.0
    assert by_name["Dormir"]["pct_target"] == 100.0
    assert abs(total - 73.36) < 1e-9


def test_parse_crisis_wake_window_and_no_double_count():
    # 2026-01-05 is the sprint start (Monday). Window 07:00-09:00 on day 2
    # overlaps wake [06:00,22:00] fully -> 120 min over horizon -> 60 min/week.
    payload = CrisisIn(
        lost_windows=[
            CrisisWindow(start="2026-01-07T07:00:00", end="2026-01-07T09:00:00"),
            # overlapping duplicate window must not be counted twice
            CrisisWindow(start="2026-01-07T08:00:00", end="2026-01-07T09:00:00"),
            # night hours outside wake [06:00,22:00] ignored for capacity delta
            CrisisWindow(start="2026-01-07T23:00:00", end="2026-01-08T05:00:00"),
        ]
    )
    blocked, lost_waking = parse_crisis(date(2026, 1, 5), "America/Lima", payload)
    assert lost_waking == 120
    # blocked intervals include merged window + night window
    assert (2 * 1440 + 420, 2 * 1440 + 540) in blocked
    assert (2 * 1440 + 1380, 3 * 1440 + 300) in blocked

    # Urgent event is blocked but does not alter lost_waking delta
    payload2 = CrisisIn(
        urgent_event=UrgentEventIn(
            title="Trámite urgente",
            start="2026-01-07T10:00:00-05:00",
            end="2026-01-07T12:00:00-05:00",
        )
    )
    blocked2, waking2 = parse_crisis(date(2026, 1, 5), "America/Lima", payload2)
    assert waking2 == 0
    assert (2 * 1440 + 600, 2 * 1440 + 720) in blocked2


def test_reoptimize_endpoint_plan_b_diff_and_isolation(client, auth_headers):
    h_a = auth_headers("alice@example.com")
    h_b = auth_headers("bob@example.com")
    client.post("/api/seed/primo", headers=h_a)
    acts = client.get("/api/activities", headers=h_a).json()
    # DB order matches seed order, ids 1..11
    seed_by_name = {
        "Dormir": 3470,
        "Comer": 665,
        "Voluntariado": 1800,
        "Reunión semanal": 690,
        "Estudio en grupo": 330,
        "Estudio B.": 700,
        "Estudio P.": 115,
        "Hobby Guitarra": 300,
        "Hobby Basket": 210,
        "Ocio": 360,
        "Salidas Espontáneas": 120,
    }
    alloc_a = {str(a["id"]): seed_by_name[a["name"]] for a in acts}

    r = client.post("/api/sprints", headers=h_a, json={"start_date": "2026-01-05"})
    assert r.status_code == 201
    sprint_a_id = r.json()["id"]
    r = client.post(
        f"/api/sprints/{sprint_a_id}/choose",
        headers=h_a,
        json={"pareto_solution": {"allocations": alloc_a, "axis_scores": [1, 2, 3], "solver": "milp"}},
    )
    assert r.status_code == 200, r.text
    plan_a_before = r.json()

    # Crisis: 600 min/week lost (exact override)
    r = client.post(
        f"/api/sprints/{sprint_a_id}/reoptimize",
        headers=h_a,
        json={"lost_minutes": 600},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    plan_b = body["plan_b"]
    assert plan_b["parent_sprint_id"] == sprint_a_id
    assert plan_b["label"] == "B"
    assert plan_b["id"] != sprint_a_id
    assert len(plan_b["blocks_json"]) > 100
    assert body["new_capacity_min"] == 8472
    assert body["delta_weekly_min"] == 600
    assert body["warnings"] == []

    by_name = {row["activity"]: row for row in body["diff"]}
    assert len(body["diff"]) == 11
    assert by_name["Estudio B."]["plan_b_min"] == 647
    assert by_name["Hobby Guitarra"]["plan_b_min"] == 180
    assert by_name["Hobby Basket"]["plan_b_min"] == 120
    assert by_name["Ocio"]["plan_b_min"] == 360
    assert by_name["Estudio P."]["plan_b_min"] == 90
    assert by_name["Dormir"]["plan_a_min"] == 3470
    assert by_name["Reunión semanal"]["plan_a_min"] == 690
    assert by_name["Dormir"]["delta_min"] == 0
    assert abs(body["utility_loss_total"] - 73.36) < 1e-9

    # Plan A intact
    a_after = client.get(f"/api/sprints/{sprint_a_id}", headers=h_a).json()
    assert a_after["blocks_json"] == plan_a_before["blocks_json"]
    assert a_after["deliverables_json"] == plan_a_before["deliverables_json"]
    assert a_after["pareto_choice_json"] == plan_a_before["pareto_choice_json"]
    assert a_after["parent_sprint_id"] is None
    assert a_after["label"] is None

    # User B cannot reoptimize or read A's new Plan B (test #4 + isolation)
    r = client.post(
        f"/api/sprints/{sprint_a_id}/reoptimize",
        headers=h_b,
        json={"lost_minutes": 100},
    )
    assert r.status_code == 404
    assert plan_b["id"] not in [s["id"] for s in client.get("/api/sprints", headers=h_b).json()]
    assert client.get(f"/api/sprints/{plan_b['id']}", headers=h_b).status_code == 404

    # Draft sprint cannot be reoptimized; malformed crisis rejected
    draft = client.post("/api/sprints", headers=h_a, json={"start_date": "2026-01-05"}).json()
    r = client.post(f"/api/sprints/{draft['id']}/reoptimize", headers=h_a, json={"lost_minutes": 60})
    assert r.status_code == 422
    r = client.post(
        f"/api/sprints/{sprint_a_id}/reoptimize",
        headers=h_a,
        json={"lost_windows": [{"start": "2026-01-07T10:00:00", "end": "2026-01-07T09:00:00"}]},
    )
    assert r.status_code == 422


def test_reoptimize_severe_crisis_keeps_anchor_mins_and_reports_soft_deficits(
    client, auth_headers
):
    h = auth_headers("crisis@example.com")
    client.post("/api/seed/primo", headers=h)
    acts = client.get("/api/activities", headers=h).json()
    alloc_a = {str(a["id"]): a["target_min_week"] for a in acts}
    r = client.post("/api/sprints", headers=h, json={"start_date": "2026-01-05"})
    assert r.status_code == 201
    sid = r.json()["id"]
    r = client.post(
        f"/api/sprints/{sid}/choose",
        headers=h,
        json={"pareto_solution": {"allocations": alloc_a, "axis_scores": [1, 2, 3]}},
    )
    # target sum 10025 > U=9072 -> choose rejects; adapt to capacity U
    assert r.status_code == 422
    # Use a feasible schedulable Plan A (8760 min)
    alloc_a = {
        "1": 3470,
        "2": 665,
        "3": 1800,
        "4": 690,
        "5": 330,
        "6": 700,
        "7": 115,
        "8": 300,
        "9": 210,
        "10": 360,
        "11": 120,
    }
    r = client.post(
        f"/api/sprints/{sid}/choose",
        headers=h,
        json={"pareto_solution": {"allocations": alloc_a, "axis_scores": [1, 2, 3]}},
    )
    assert r.status_code == 200, r.text
    r = client.post(
        f"/api/sprints/{sid}/reoptimize", headers=h, json={"lost_minutes": 1500}
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["new_capacity_min"] == 7572
    by_name = {row["activity"]: row for row in body["diff"]}
    # Hard anchors keep min_i
    assert by_name["Dormir"]["plan_b_min"] >= 2940
    assert by_name["Comer"]["plan_b_min"] >= 525
    assert sum(row["plan_b_min"] for row in body["diff"]) <= 7572
    # Non-anchor soft min yields deficit warnings for any activity below min
    anchor_names = {"Dormir", "Comer"}
    for w in body["warnings"]:
        assert w["activity"] not in anchor_names
        assert w["plan_b_min"] < w["min_min_week"]
        assert w["deficit_min"] == w["min_min_week"] - w["plan_b_min"]
    assert body["warnings"]
