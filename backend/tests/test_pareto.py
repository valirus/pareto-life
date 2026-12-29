from app.optimizer.pareto import pareto_frontier, solve_epsilon_with_explanation
from app.optimizer.types import ActivitySpec
from app.services.seed_service import load_primo_seed


def primo_specs() -> list[ActivitySpec]:
    data = load_primo_seed()
    return [
        ActivitySpec(
            id=i + 1,
            name=a["name"],
            pillar=a["pillar"],
            min_min_week=a["min_min_week"],
            target_min_week=a["target_min_week"],
            max_min_week=a["max_min_week"],
            priority=a["priority"],
            kind=a["kind"],
            energy=a["energy"],
            chunk_min=a["chunk_min"],
            chunk_max=a["chunk_max"],
        )
        for i, a in enumerate(data["activities"])
    ]


def test_pareto_nondominance_and_invariants():
    specs = primo_specs()
    U = 9072
    for solver in ("milp", "cpsat"):
        result = pareto_frontier(specs, U, solver=solver)
        sols = result["solutions"]
        assert len(sols) >= 3
        for sol in sols:
            alloc = {int(k): v for k, v in sol["allocations"].items()}
            assert sum(alloc.values()) <= U
            for s in specs:
                assert 0 <= alloc[s.id] <= s.max_min_week
            assert sol["feasible"] is True
        # no pair dominates
        for a in sols:
            for b in sols:
                if a is b:
                    continue
                ge = all(b["axis_scores"][j] >= a["axis_scores"][j] - 1e-9 for j in range(3))
                gt = any(b["axis_scores"][j] > a["axis_scores"][j] + 1e-9 for j in range(3))
                assert not (ge and gt)


def test_pareto_api_ignores_foreign_user_id(client, auth_headers):
    ha = auth_headers("alice@example.com")
    hb = auth_headers("bob@example.com")
    client.post("/api/seed/primo", headers=ha)
    client.post("/api/seed/template", headers=hb)
    me_b = client.get("/api/auth/me", headers=hb).json()
    r = client.post(f"/api/optimize/pareto?user_id={me_b['id']}", headers=hb, json={"solver": "milp"})
    assert r.status_code == 200
    body = r.json()
    assert body["solutions"]
    # runs on B's data (template, 5 activities) not A's Primo (11)
    first_alloc = body["solutions"][0]["allocations"]
    assert len(first_alloc) == 5


def test_infeasibility_explained():
    specs = [
        ActivitySpec(1, "A", "Propósito", 0, 100, 100, 5, "flexible_bucket", "high", 10, 50),
        ActivitySpec(2, "B", "Salud", 0, 100, 100, 5, "flexible_bucket", "medium", 10, 50),
    ]
    # axis2 (index 1, Salud) requires utility 60 => x=60 > U=50 -> infeasible
    out = solve_epsilon_with_explanation(specs, 50, {1: 60.0, 2: 0.0}, solver="milp")
    assert out["feasible"] is False
    assert out["explanations"]
    assert out["explanations"][0]["axis"] == 2
    assert out["explanations"][0]["deficit_utility"] >= 9.9
