from __future__ import annotations

from app.optimizer.types import ActivitySpec
from app.optimizer.utility import utility


def is_hard_min_anchor(spec: ActivitySpec) -> bool:
    """Fix §9.5: only anchor sleeps/meals keep min_i hard; rest are soft."""
    if spec.kind != "anchor_daily":
        return False
    name = spec.name.strip().lower()
    return (
        name.startswith("dormir")
        or name.startswith("comer")
        or spec.energy == "rest"
    )


def build_diff(
    specs: list[ActivitySpec],
    allocations_a: dict[int, int],
    allocations_b: dict[int, int],
) -> tuple[list[dict], float]:
    """Exact integer diff rows + total utility loss (3 decimals)."""
    rows: list[dict] = []
    total_loss = 0.0
    for spec in specs:
        a = int(allocations_a.get(spec.id, 0))
        b = int(allocations_b.get(spec.id, 0))
        u_a = utility(a, spec.min_min_week, spec.target_min_week, spec.max_min_week, spec.priority)
        u_b = utility(b, spec.min_min_week, spec.target_min_week, spec.max_min_week, spec.priority)
        loss = u_a - u_b
        total_loss += loss
        pct = round(100.0 * b / spec.target_min_week, 1) if spec.target_min_week > 0 else 0.0
        rows.append(
            {
                "activity": spec.name,
                "plan_a_min": a,
                "plan_b_min": b,
                "delta_min": b - a,
                "pct_target": pct,
                "utility_loss": round(loss, 3),
            }
        )
    return rows, round(total_loss, 3)
