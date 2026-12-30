from app.optimizer.fallback import fill_gaps
from app.optimizer.types import ActivitySpec


def test_fills_free_gaps_without_overlap():
    spec = ActivitySpec(1, "Estudio", "p", 0, 0, 0, 3, "flexible", "high", 120, 180)
    busy = [(d * 1440 + 420, d * 1440 + 1200) for d in range(14)]
    rows, missing = fill_gaps([spec], {1: 600}, busy, [])
    spans = sorted(busy + [(r["start_min"], r["end_min"]) for r in rows])
    assert missing == 0
    assert sum(r["end_min"] - r["start_min"] for r in rows) == 1200
    assert all(a[1] <= b[0] for a, b in zip(spans, spans[1:]))
