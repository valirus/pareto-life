from app.optimizer.benchmark import run_benchmark
from tests.test_pareto import primo_specs


def test_benchmark_deterministic_and_all_feasible():
    specs = primo_specs()
    first = run_benchmark(specs, 9072, seed=42)
    second = run_benchmark(specs, 9072, seed=42)
    assert [m["method"] for m in first["methods"]] == [
        "epsilon-constraint",
        "weighted-sum",
        "nsga2",
    ]
    assert first["seed"] == 42
    for a, b in zip(first["methods"], second["methods"]):
        assert a["feasible_pct"] == 1.0
        assert b["feasible_pct"] == 1.0
        assert a["nondominated"] >= 1
        assert a["nondominated"] == b["nondominated"]
        for key in ("hypervolume_2D", "hypervolume_3D", "spacing", "feasible_pct"):
            assert a[key] == b[key], (a["method"], key)
        assert a["runtime_ms"] >= 0


def test_benchmark_endpoint(client, auth_headers):
    h = auth_headers("bench@example.com")
    client.post("/api/seed/primo", headers=h)
    r = client.get("/api/optimize/benchmark", headers=h)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["seed"] == 42
    assert body["generated_at"]
    assert {row["method"] for row in body["methods"]} == {
        "epsilon-constraint",
        "weighted-sum",
        "nsga2",
    }
    for row in body["methods"]:
        assert row["feasible_pct"] == 1.0
        assert row["nondominated"] > 0
