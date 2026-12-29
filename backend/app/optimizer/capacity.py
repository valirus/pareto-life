import math
from dataclasses import dataclass

G_WEEK = 7 * 1440
G_DAY = 1440
HORIZON_MIN = 14 * 1440


@dataclass(frozen=True)
class Capacity:
    H: int
    buffer_pct: int
    U: int
    U_d: int


def useful_capacity(buffer_pct: int, fixed_overhead_min_week: int = 0) -> Capacity:
    """buffer_pct applies over (G - H) per decision §9.2."""
    h = max(0, min(int(fixed_overhead_min_week), G_WEEK))
    b = max(0.0, min(float(buffer_pct) / 100.0, 1.0))
    u = max(0, math.floor((G_WEEK - h) * (1.0 - b)))
    u_d = max(0, math.floor((G_DAY - h / 7.0) * (1.0 - b)))
    return Capacity(H=h, buffer_pct=int(buffer_pct), U=u, U_d=u_d)


def saturation(total_min_week: float, capacity: Capacity) -> dict:
    excess = max(0.0, total_min_week - capacity.U)
    ratio = total_min_week / capacity.U if capacity.U > 0 else float("inf")
    return {
        "total_min_week": total_min_week,
        "capacity_util": capacity.U,
        "excess_min": excess,
        "ratio": ratio,
        "saturated": total_min_week > capacity.U,
    }


def free_under_week(total_min_week: float) -> float:
    return G_WEEK - total_min_week
